#!/bin/sh
# Re-runs every round and rewrites results/. Uses 8 processes; takes several minutes.
cd "$(dirname "$0")" && mkdir -p results && t=$(mktemp -d) || exit 1
fail=0
seq 0 4 | xargs -P8 -I{} sh -c "node round1.cjs {} > $t/a{}" || fail=1
cat $t/a? > results/round1-decoys-traps.txt
seq 0 7 | xargs -P8 -I{} sh -c "node round2a.cjs {} > $t/b{}" || fail=1
cat $t/b? > results/round2-new-tactics-5pct.txt
seq 0 7 | xargs -P8 -I{} sh -c "node round2b.cjs {} > $t/c{}" || fail=1
cat $t/c? > results/round2-new-tactics-15-30pct.txt
for c in 0 1 2 3 4; do for s in 250 750 1500; do for b in 200 1000; do echo "$c $s $b"; done; done; done | xargs -n3 -P8 sh -c 'node round3.cjs $0 $1 $2 > '"$t"'/d_$0_$1_$2' || fail=1
cat $(ls $t/d_* | sort -V) > results/round3-memory-spy.txt
for c in 0 1 2 3 4 5 6 7 8 9; do for s in 250 750 1500; do echo "$c $s 1000"; done; done | xargs -n3 -P8 sh -c 'node round4.cjs $0 $1 $2 > '"$t"'/e_$0_$1' || fail=1
cat $(ls $t/e_* | sort -V) > results/round4-junk-and-notices.txt
python3 round5-flood.py > results/round5-flood.txt || fail=1
rm -rf "$t"; echo "finished, failures=$fail"; wc -l results/*.txt; exit $fail
