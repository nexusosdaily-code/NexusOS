#!/usr/bin/env bash
# Disposable assessment only. No app startup, external ICE, or provider secrets.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "${NODE_ENV:-}" == production || "${WNSP_PUBLISH_BUILD:-}" == 1 ]]; then
  echo "The WLS relay audit cannot run during production or publishing." >&2
  exit 1
fi

if [[ "${1:-}" == --isolated ]]; then
  [[ $# == 1 && "${WLS_RELAY_TMP:-}" == /tmp/wls-relay.* ]]
  [[ "$(readlink /proc/self/ns/net)" != "${WLS_OUTER_NET:-}" && -n "${WLS_OUTER_NET:-}" ]]
  umask 077
  ip_path=$(command -v ip)
  nsenter_path=$(command -v nsenter)
  phase="fresh network namespace"
  trap 'echo "WLS relay network setup failed: $phase" >&2' ERR
  [[ -z "$("$ip_path" -4 route show)" && -z "$("$ip_path" -6 route show)" ]]
  router=10.77.0.1
  "$ip_path" link set lo up
  "$ip_path" addr add "$router/32" dev lo
  holders=()
  turn_pids=()
  cleanup_network() {
    for pid in "${turn_pids[@]}" "${holders[@]}"; do kill "$pid" 2>/dev/null || true; done
    wait || true
  }
  trap cleanup_network EXIT
  trap 'exit 143' TERM
  phase="isolated peer links"
  for n in 1 2; do
    unshare -n sleep 330 &
    pid=$!
    holders+=("$pid")
    for _ in {1..100}; do
      peer_net=$(readlink "/proc/$pid/ns/net" 2>/dev/null || true)
      if [[ -n "$peer_net" && "$peer_net" != "$(readlink /proc/self/ns/net)" ]]; then break; fi
      sleep .03
    done
    [[ -n "$peer_net" && "$peer_net" != "$(readlink /proc/self/ns/net)" && "$peer_net" != "$WLS_OUTER_NET" ]]
    "$ip_path" link add "peer$n" type veth peer name eth0 netns "$pid"
    "$ip_path" addr add "10.78.$n.1/30" dev "peer$n"
    "$ip_path" link set "peer$n" up
    peer() { "$nsenter_path" -t "$pid" -n -- "$ip_path" "$@"; }
    peer link set lo up
    peer addr add "10.78.$n.2/30" dev eth0
    peer link set eth0 up
    peer route add "$router/32" via "10.78.$n.1"
    peer route add "10.78.$((3 - n)).0/30" via "10.78.$n.1"
    [[ -z "$(peer -4 route show default)" && -z "$(peer -6 route show default)" ]]
  done
  [[ "$(readlink "/proc/${holders[0]}/ns/net")" != "$(readlink "/proc/${holders[1]}/ns/net")" ]]
  phase="disposable TURN certificate and Chromium trust store"
  # Trust this CA only in the browser's disposable HOME. Do not weaken browser
  # certificate checks or change the host trust store.
  cert_dir="$WLS_RELAY_TMP"
  # The CA spans both the present and the expired leaf's original validity
  # window so both checks can verify the complete chain without ignoring dates.
  now=$(date +%s)
  expired_check_time=$((now - 129600))
  cert_date() { date -u -d "@$1" +%Y%m%d%H%M%SZ; }
  mkdir "$cert_dir/issued"
  touch "$cert_dir/ca.index"
  cat >"$cert_dir/ca.cnf" <<EOF
[fixture]
database = $cert_dir/ca.index
new_certs_dir = $cert_dir/issued
serial = $cert_dir/ca.serial
certificate = $cert_dir/ca.pem
private_key = $cert_dir/ca.key
default_md = sha256
policy = fixture_subject
unique_subject = no

[fixture_subject]
commonName = supplied

[fixture_ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
EOF
  sign_certificate() {
    local start=$1 end=$2
    shift 2
    openssl ca -config "$cert_dir/ca.cnf" -name fixture -batch -notext -rand_serial \
      -startdate "$(cert_date "$start")" -enddate "$(cert_date "$end")" "$@" >/dev/null 2>&1
  }
  openssl req -new -newkey rsa:2048 -nodes -subj '/CN=WLS local TURN fixture CA' \
    -keyout "$cert_dir/ca.key" -out "$cert_dir/ca.csr" >/dev/null 2>&1
  sign_certificate "$((now - 259200))" "$((now + 172800))" -selfsign -extensions fixture_ca \
    -in "$cert_dir/ca.csr" -out "$cert_dir/ca.pem"
  openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$router" \
    -keyout "$cert_dir/turn.key" -out "$cert_dir/turn.csr" >/dev/null 2>&1
  wrong_ip=10.77.0.2 # Certificate identity only; never assigned or contacted.
  issue_turn_leaf() {
    local leaf=$1 ip_san=$2 start=$3 end=$4
    printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:%s\n' \
      "$ip_san" >"$cert_dir/$leaf.ext"
    sign_certificate "$start" "$end" -in "$cert_dir/turn.csr" \
      -extfile "$cert_dir/$leaf.ext" -out "$cert_dir/$leaf.pem"
  }
  # Same issuer, subject, key and usages. Change only the IP SAN for the
  # identity control, or the validity window for the expiration control.
  issue_turn_leaf turn "$router" "$now" "$((now + 86400))"
  issue_turn_leaf turn-wrong-ip "$wrong_ip" "$now" "$((now + 86400))"
  issue_turn_leaf turn-expired "$router" "$((now - 172800))" "$((now - 86400))"
  issue_turn_leaf turn-recovered "$router" "$now" "$((now + 86400))"
  nss_db="sql:$WLS_RELAY_TMP/.pki/nssdb"
  mkdir -p "$WLS_RELAY_TMP/.pki/nssdb"
  certutil -N --empty-password -d "$nss_db"
  certutil -A -d "$nss_db" -n "WLS local TURN fixture CA" -t "C,," -i "$cert_dir/ca.pem"

  phase="disposable local coturn"
  # STUN and TURN share one private address. TCP and TLS are client-to-relay
  # transports; the relay candidates still carry peer DTLS over UDP.
  password=$(node_modules/.bin/node -p 'require("node:crypto").randomBytes(24).toString("hex")')
  start_turn() {
    local leaf=$1 port=$2 tls_port=$3 min_port=$4
    shift 4
    turnserver -n --listening-ip="$router" --relay-ip="$router" --listening-port="$port" \
      --tls-listening-port="$tls_port" --cert="$cert_dir/$leaf.pem" --pkey="$cert_dir/turn.key" \
      --min-port="$min_port" --max-port="$((min_port + 31))" --realm=wls-fixture.invalid --lt-cred-mech \
      --user="fixture:$password" --userdb="$WLS_RELAY_TMP/$leaf.sqlite" --fingerprint \
      --no-dtls --no-tcp-relay --no-cli --relay-threads=1 "$@" \
      --simple-log --log-file=/dev/null --no-stdout-log --pidfile="$WLS_RELAY_TMP/$leaf.pid" \
      </dev/null >/dev/null 2>&1 &
    turn_pids+=("$!")
  }
  start_turn turn 3478 5349 49000
  start_turn turn-wrong-ip 3482 5350 49032 --no-udp --no-tcp
  start_turn turn-expired 3483 5351 49064 --no-udp --no-tcp
  start_turn turn-recovered 3484 5352 49096 --no-udp --no-tcp
  phase="local coturn STUN listener"
  for _ in {1..50}; do
    if grep -q ':0D96 ' /proc/net/udp; then break; fi # UDP port 3478 in hex
    kill -0 "${turn_pids[0]}"
    sleep .05
  done
  timeout 6s turnutils_stunclient -p 3478 "$router" >/dev/null 2>&1
  phase="local coturn TLS certificate verification"
  timeout 6s openssl s_client -connect "$router:5349" -verify_ip "$router" \
    -verify_return_error -CAfile "$cert_dir/ca.pem" -brief </dev/null >/dev/null 2>&1
  phase="local coturn wrong-IP certificate verification"
  for _ in {1..50}; do
    if grep -qE ':14E6 [[:xdigit:]:]+ 0A ' /proc/net/tcp; then break; fi # TLS port 5350
    kill -0 "${turn_pids[1]}"
    sleep .05
  done
  # Verify the actual TLS listener, not just the issued file. The same peer
  # must validate for its SAN and fail specifically for the dialled address.
  timeout 6s openssl s_client -connect "$router:5350" -verify_ip "$wrong_ip" \
    -verify_return_error -CAfile "$cert_dir/ca.pem" -brief </dev/null >/dev/null 2>&1
  if verification=$(timeout 6s openssl s_client -connect "$router:5350" -verify_ip "$router" \
    -verify_return_error -CAfile "$cert_dir/ca.pem" -brief </dev/null 2>&1); then
    echo "Wrong-IP coturn certificate unexpectedly verified for the fixture address." >&2
    exit 1
  else
    [[ $? == 1 && "$verification" == *"verify error:num=64:IP address mismatch"* ]]
  fi
  phase="local coturn expired certificate verification"
  for _ in {1..50}; do
    if grep -qE ':14E7 [[:xdigit:]:]+ 0A ' /proc/net/tcp; then break; fi # TLS port 5351
    kill -0 "${turn_pids[2]}"
    sleep .05
  done
  # Verify the certificate served by the expired listener for the dialled IP
  # and same CA at a time inside its old validity window. Then require a
  # leaf-expired error at real time without changing Chromium's clock.
  timeout 6s openssl s_client -connect "$router:5351" -verify_ip "$router" \
    -verify_return_error -CAfile "$cert_dir/ca.pem" -attime "$expired_check_time" -brief </dev/null >/dev/null 2>&1
  if verification=$(timeout 6s openssl s_client -connect "$router:5351" -verify_ip "$router" \
    -verify_return_error -CAfile "$cert_dir/ca.pem" -brief </dev/null 2>&1); then
    echo "Expired coturn certificate unexpectedly verified at the current time." >&2
    exit 1
  else
    [[ $? == 1 && "$verification" == *"depth=0 "* && "$verification" == *"verify error:num=10:certificate has expired"* ]]
  fi
  phase="local coturn replacement certificate verification"
  for _ in {1..50}; do
    if grep -qE ':14E8 [[:xdigit:]:]+ 0A ' /proc/net/tcp; then break; fi # TLS port 5352
    kill -0 "${turn_pids[3]}"
    sleep .05
  done
  # Check the actual replacement listener presents the newly issued valid
  # leaf, not the initial baseline leaf or the wrong-address leaf.
  replacement_fingerprint=$(timeout 6s openssl s_client -connect "$router:5352" -verify_ip "$router" \
    -verify_return_error -CAfile "$cert_dir/ca.pem" </dev/null 2>/dev/null | openssl x509 -noout -sha256 -fingerprint)
  expected_fingerprint=$(openssl x509 -noout -sha256 -fingerprint -in "$cert_dir/turn-recovered.pem")
  [[ "$replacement_fingerprint" == "$expected_fingerprint" ]]
  kill -0 "${turn_pids[@]}"
  phase="native WLS cases (see the redacted result above)"
  # Each cutoff transport uses a separate, fixture-only entry point. TLS
  # passes through unchanged to coturn; Chromium still verifies its cert.
  WLS_RELAY_PEER_1="${holders[0]}" WLS_RELAY_PEER_2="${holders[1]}" WLS_RELAY_HOST="$router" \
    WLS_RELAY_UDP_GATE_PORT=3480 WLS_RELAY_TCP_GATE_PORT=3481 WLS_RELAY_TLS_GATE_PORT=5348 \
    WLS_RELAY_PASSWORD="$password" TMPDIR="$WLS_RELAY_TMP" \
    node_modules/.bin/node --import tsx scripts/audit-wls-relay.ts
  exit
fi

[[ $# == 0 ]] || { echo "Run this audit without arguments." >&2; exit 1; }
host=()
for key in PATH HOME TMPDIR LANG LC_ALL XDG_CACHE_HOME NIX_PATH NIX_CONFIG PLAYWRIGHT_BROWSERS_PATH WLS_TEST_CHROMIUM; do
  if [[ -v "$key" ]]; then host+=("$key=${!key}"); fi
done
for command in ip iptables nsenter unshare timeout initdb pg_ctl turnserver turnutils_stunclient openssl certutil; do
  command -v "$command" >/dev/null || { echo "Missing fixture tool: $command" >&2; exit 1; }
done
directory=$(mktemp -d /tmp/wls-relay.XXXXXX)
started=0
cleanup_db() {
  result=$?; trap - EXIT
  if [[ "$started" == 1 ]]; then
    env -i "${host[@]}" pg_ctl -D "$directory/data" -m immediate -w stop >/dev/null 2>&1 || {
      echo "Could not confirm disposable database shutdown." >&2; exit 1;
    }
  fi
  rm -rf -- "$directory"
  exit "$result"
}
trap cleanup_db EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
[[ "$(id -u)" != 0 ]] || { echo "Run the PostgreSQL fixture as an unprivileged user." >&2; exit 1; }
env -i "${host[@]}" initdb -D "$directory/data" -A trust --no-locale --encoding=UTF8 -U fixture >/dev/null 2>&1
started=1
env -i "${host[@]}" pg_ctl -D "$directory/data" -l /dev/null \
  -o "-h '' -k $directory -p 55432 -c log_min_messages=panic" -w start >/dev/null 2>&1
env -i "${host[@]}" NODE_ENV=test WLS_RELAY_TMP="$directory" WLS_OUTER_NET="$(readlink /proc/self/ns/net)" \
  timeout --kill-after=12s 275s unshare -Urn bash scripts/run-wls-relay-audit.sh --isolated
