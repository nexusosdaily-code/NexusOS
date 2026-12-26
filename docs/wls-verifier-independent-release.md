# Independent WLS Verifier delivery and release checks

**Status: not published.** For the founder-approved public-mirror model and the disclosed same-account wls-verify.live mirror, see `docs/wls-verifier-mirrors.md`. A same-account mirror does not meet the independent-operator requirements below. The package is a synthetic-only release candidate. Workspace Preview remains at `/wls-verifier/` for the disposable pilot. The managed production build on the shared NexusOS origin produces a static notice only: no verifier JavaScript, proof input, trust pins, or service worker. A path on that origin is not an independent verifier. Old workspace tabs or installed workers are not upgraded or moved to a new origin by this change.

## Origin and authority

Use the root of a **dedicated HTTPS origin on a separately registered domain**. `https://wls-verifier.example.org/` is a placeholder for this design, not a live or approved address. The appointed independent operator supplies the actual name and controls its registrar, DNS, TLS, static host/CDN, and release and rollback permissions. Do not use a NexusOS subdomain, a shared Replit deployment, a reverse proxy through NexusOS, or a host that serves any other app. NexusOS's deployment identity, administrators acting in that role, CI tokens, and automation must lack write access to the verifier's DNS, TLS, server/CDN, build runner, artifact store and approval records. A NexusOS link may help people find an approved verifier later; the independent operator must communicate the canonical address through a channel NexusOS cannot edit. Users should bookmark that address, not trust a link on an unverified page.

Use an independent release runner and a read-only web root containing **only** `site/` from the approved archive. The example `Caddyfile` is packaged beside `site/`, not served from it. It describes static routes, a document CSP (including frame blocking), and revalidation for updates. Do not add login, API routes, analytics, HTML/JS injection, redirects, fallback rewrites, or shared cookies. A static host must serve the exact reviewed bytes with correct MIME types; change releases as a complete directory, not by copying files over a live build one by one. Keep prior approved artifacts outside the web root. If a material pin or trust issue was corrected, a prior artifact is not automatically a safe rollback.

## Rebuild and inspect before approval

Use a checkout of the reviewed revision on **Linux x86-64**, Node **22.23.4**, pnpm **10.26.1**, and GNU tar. Run from the repository root, as an unprivileged user without NexusOS secrets or deployment access. Review the verifier, its allowlisted shared WLS code, the build tooling and its dedicated dependency lock before executing them. Approval of a website change is not approval of those inputs. The runner stages only the named committed inputs, uses a frozen lock and no dependency lifecycle scripts, builds for `/` with no Preview pin, inventories every static file, and emits a normalized archive. There is no NexusOS asset, database, API, or workspace build in that pipeline.

```sh
revision=$(git rev-parse HEAD)   # Use the exact revision approved for review.
out=generated-artifacts/wls-verifier-review
node scripts/wls-verifier-release/build.mjs "$revision" "$out/reviewer.tar"
# Repeat on the independent review runner; compare both archives, not just file names.
sha256sum "$out/reviewer.tar"
cmp /path/to/candidate.tar "$out/reviewer.tar"

mkdir "$out/unpacked"
tar -xf "$out/reviewer.tar" -C "$out/unpacked"
node scripts/wls-verifier-release/check.mjs "$out/unpacked"
bash scripts/wls-verifier-release/check-isolation.sh "$revision" --offline
node_modules/.bin/tsx scripts/check-wls-verifier-browser.ts all "$out/unpacked"
```

The first build can fetch locked dependencies from the npm registry. Subsequent builds can pass `--offline` with that populated store. `WLS_RELEASE_PNPM_STORE` can point to a reviewer-managed pnpm store. The browser check uses the repository's Playwright/browser tools; it is separate from the isolated release build.

- `release.json` lists source digests, tool versions, issuer key IDs/SPKIs and trust windows, and SHA-256 for every web file, including `offline-sw.js`. Compare the reviewed key IDs and windows against the approved public pin policy. The candidate trusts **only synthetic proofs**. It does not ship a disposable pilot or production pin.
- The isolation check changes a NexusOS page, site worker and pin-like asset in a disposable checkout, adds local Preview material, and tries Preview build variables. It requires the **entire archive** to remain byte-identical. Changing a real synthetic pin must alter the bundled JS and service worker. Editing an unpacked worker must fail the package check.
- In the browser check, a second origin installs its own root service worker; it never controls the verifier. The verifier installs its own worker, verifies both sample types while offline with its host stopped, and replays the build. The test also checks rejected changed evidence, the absence of proof-operation network requests, and the local replay timeout.
- The archive and manifest are **not self-authenticating**. Hashes from inside an untrusted archive are not proof of authenticity. Use the detached operator approval below to authenticate the exact archive, reviewed revision, canonical origin and pin policy. Preserve the rebuild, test and host-ownership evidence alongside it. Only accept a candidate that matches the independently authenticated current approval and an independent rebuild. Compare archives before unpacking a candidate supplied by another party.

**Local evidence:** The whole-archive comparison, pin-change control and worker-tamper check passed. Chromium 155.0.8059.79 and Linux WebKit 27.2 passed the two-origin offline check. HTTPS readback passed on a disposable loopback server and rejected changed worker bytes. These are local checks, not evidence of an independent operator, a commissioned review, or physical devices.

## Detached operator approval (no production credentials provisioned)

`scripts/wls-verifier-release/approval.mjs` is a standalone Node/GNU-tar tool:
no project dependencies, NexusOS APIs, deployment credentials or network requests.
Review and obtain this tool independently, **not from the archive it is about to
authenticate**. It is not bundled into the verifier or its web root; this adds no
website, proof-issuer pin or service-worker trust. The implementation and automated
rehearsal do not appoint an operator, establish independence, provision production
keys, authenticate the current public mirror or authorise publication.

The operator keeps these files in an independently controlled, access-restricted
release repository/store, outside NexusOS accounts, CI and hosting:

1. An Ed25519 approval private key (separate from every WLS proof-issuer and
   checkpoint key), supplied by the operator's own approved key-management process.
   The CLI accepts an operator-local PEM file and never outputs it. Do not place
   that file in this repository, an archive, a browser, a chat or a web root.
   This task does not create such a production key.
2. `operator-trust.json`, containing the independently authenticated public key,
   canonical origin, exact pin decision and **current** approved record head.
   Distribute its public contents through an operator-controlled authenticated
   channel that NexusOS cannot edit. A file merely shipped next to a download is
   not a trust anchor. Readers must authenticate it before using the CLI.
3. Detached `approval.json` records, retained archives, rebuild comparisons and
   review evidence. Keep prior approvals for audit, not as accepted fallback heads.
   The signed full Git revision identifies what was reviewed; it does not itself
   prove that the archive was built from that revision. The independent rebuild
   comparison remains mandatory.

The trust-file shape is below. Angle-bracket strings are descriptions to replace,
not usable credentials or a pre-approved policy:

```json
{
  "schema": "wls-verifier-release-operator-trust/1",
  "canonicalOrigin": "https://verifier.example.org",
  "approvalKeySpki": "<base64 DER SPKI of independently authenticated Ed25519 public key>",
  "pinPolicy": {
    "id": "<operator's reviewed policy identifier>",
    "issuerPins": { "<copy every reviewed synthetic key ID>": "<complete pin object>" },
    "liveIssuerPins": {}
  },
  "currentApproval": null
}
```

Use a bare canonical HTTPS origin: no path, credentials, query, fragment or
trailing slash. The policy must contain **all complete** `issuerPins` and
`liveIssuerPins` objects from the independently rebuilt `release.json`, including
key material, kinds, scopes and windows present there. `{}` for live pins means
none are approved; do not use it for an archive containing live pins. A label
alone is not a pin policy. Review the snapshot and its identifier as an explicit
decision, not by copying a candidate's claims without checking them.

### Sign after review; authenticate the head separately

Run only on the operator's own runner after review, rebuild, comparison and tests.
The following paths are examples on that runner, not files provisioned here:

```sh
node /reviewed-tools/approval.mjs sign \
  /operator/releases/reviewer.tar \
  "$reviewed_full_git_revision" \
  /operator/approval/operator-trust.json \
  /operator/private/approval-key.pem \
  /operator/releases/approval.json
```

Signing refuses to overwrite an existing output. The first approval has sequence
1 and a null previous digest; subsequent approvals advance the head sequence by
one and sign the previous approval's exact file SHA-256. Each signed record binds:

- schema/version and a domain-separated Ed25519 signature;
- canonical HTTPS origin;
- SHA-256 of **all archive bytes**, not only the unpacked manifest;
- full reviewed Git revision (40- or 64-character lowercase hex);
- SHA-256 of the complete canonical pin-policy object;
- sequence and previous approval digest, making the review history explicit.

Before signing, the tool compares the archive manifest's synthetic and live pin
sets with the declared policy. It reads `release.json` to stdout through GNU tar,
never extracts paths, and uses the same archive bytes for hashing and inspection.
This pin comparison does not replace `check.mjs`, the independent rebuild, or a
review of whether the compiled verifier actually enforces that policy.

The command prints the new record and `approvalSha256`. An authorised operator
must then authenticate the new head through their independent approval process,
retaining the prior head and evidence. Update `currentApproval` in the
operator-controlled trust file to:

```json
{
  "sequence": 1,
  "approvalSha256": "<SHA-256 of the exact detached approval.json file bytes>",
  "reviewedRevision": "<full reviewed revision from that approval>"
}
```

Use the actual sequence for later approvals. **Do not let a downloaded approval
update this trust file automatically**, and never accept a public key from the
approval itself. Signing is not activation: an unbootstrapped trust file with a
null head, and an otherwise valid future approval not yet pinned as current, both
fail verification. The CLI deliberately does not update trusted state.

### Verify before unpacking or staging

Obtain a current trust file through the independently authenticated operator
channel; use the intended staging/canonical origin, not a value copied out of an
untrusted approval:

```sh
node /reviewed-tools/approval.mjs verify \
  /downloads/approval.json \
  /downloads/candidate.tar \
  /operator/approval/operator-trust.json \
  "$VERIFIER_ORIGIN"
# Only on success: compare against the independent rebuild, then unpack and
# perform check.mjs, browser and HTTPS readback checks described above/below.
```

Verification fails closed (nonzero exit) on an untrusted signature, wrong origin,
substituted archive bytes, changed pin policy or revision, missing head, older
sequence, unapproved newer sequence, or different approval at the same sequence.
It requires the exact current approval file digest as well as a valid signature.
JSON reformatting of the approval changes that digest; retain the original file.
Records use UTF-8 with a schema-plus-NUL signature prefix, recursively sorted
UTF-16 object keys, JSON string escaping, preserved array order, no whitespace and
safe integer numbers. Unknown envelope, record and trust-file fields are refused.
The CLI limits archives to 64 MiB, trust files to 1 MiB and approvals to 64 KiB.

**Supersession and recovery:** advancing the independently authenticated head
invalidates all older approvals for new acceptance, even if correctly signed.
To roll back bytes deliberately, issue a **new** approval at a higher sequence
after re-reviewing the old artifact and its pin policy; never lower the trusted
head. The predecessor link is audit evidence, not an automatic authority to
activate a successor. Key replacement or compromise recovery requires a fresh
out-of-band authenticated trust decision; an in-band record cannot replace its
own trusted key. This local tool cannot detect that an attacker rolled back the
entire externally supplied trust file. Keep a current authenticated head and
retain its high-water mark independently. An offline reader with an old trust
file cannot learn later supersession, revocation or a domain ownership change.

### Compromised approval-key recovery (out-of-band)

Recovery from a suspected or confirmed compromise of the operator's Ed25519
approval key is deliberately an **external out-of-band trust decision**.
`approval.mjs` has no in-band key-rotation field, no key-chaining record and no
automatic trust-file updater:

1. **A compromised old key cannot authorise its own replacement.** Extra fields
   attempting to nominate a replacement key in either `record` or the approval
   envelope fail closed. Competing same-sequence approvals and unapproved
   higher-sequence approvals signed by the compromised key also fail closed
   against the reader's pinned `operator-trust.json`, and the compromised key
   cannot sign against a new trust file pinning the replacement key.
2. **Operator recovery starts a fresh lineage out of band.** Preserve the old
   `operator-trust.json`, prior approvals and incident evidence separately for
   audit. On a clean, operator-controlled runner outside NexusOS, generate a
   fresh Ed25519 approval key, independently rebuild and review the recovery
   archive and `pinPolicy`, create a new `operator-trust.json` draft with the
   new `approvalKeySpki` and `"currentApproval": null`, and sign a fresh
   sequence-1 recovery `approval.json` (`previousApprovalSha256: null`) rather
   than chaining onto a compromised key's history. Signing alone does not
   activate the recovery record; verification against a null head still fails
   closed.
3. **Readers authenticate the new key and head through a separately controlled
   channel.** The operator publishes the updated `operator-trust.json` (pinning
   the new `approvalKeySpki` and exact recovery `currentApproval` digest and
   revision) through an authenticated channel that neither NexusOS nor the
   download mirror can edit. Readers obtain that file there and run
   `approval.mjs verify`: the recovery approval succeeds, while pre-compromise
   and attacker-forged approvals signed by the old key fail closed.
4. **Old trust snapshots remain explicitly stale rather than silently upgraded.**
   Verifying the recovery approval against an old `operator-trust.json` fails
   closed (invalid signature) and leaves the old trust file byte-for-byte
   unchanged. An offline reader holding only the old snapshot cannot discover
   the compromise and will still see pre-compromise approvals verify locally
   against that stale snapshot until they replace it through the separately
   controlled channel.

### Disposable rehearsal

```sh
node scripts/wls-verifier-release/approval.mjs rehearse-recovery
node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  --project server scripts/wls-verifier-release/approval.test.ts
```

Both commands generate fresh disposable Ed25519 keys locally, use synthetic-only
fixture archives, remove temporary files on exit, and never read production
credentials or contact the network. `rehearse-recovery` exercises the complete
out-of-band compromised-key recovery flow (refused in-band replacement and
forgeries from the compromised key, separately authenticated recovery key and
head, and explicitly stale, unmodified old trust snapshots). The Vitest suite
additionally checks valid approvals, substituted archive bytes, mismatched
origins, altered signed fields, exact pin decisions, wrong keys/revisions,
superseded and competing approvals, unapproved future heads, and standalone CLI
success/failure and overwrite refusal. Neither command provisions production
credentials, appoints an operator, enacts governance, certifies a hosted
release or authorises publication.

## Read back an approved staging origin

This is a gate for a later authorised rollout, not a request to publish. After separate approval to provision the host, verify an independently controlled staging origin over HTTPS, passing both actual origins:

```sh
node scripts/wls-verifier-release/check.mjs "$out/unpacked" "$VERIFIER_ORIGIN" "$NEXUSOS_ORIGIN"
```

The check refuses redirects and compares delivered HTML, JS, CSS, service worker and other static bytes to the reviewed manifest; it also checks response policy, MIME types for executable assets, revalidation, no cookies, and that unrelated routes are absent. It cannot verify registrable-domain separation or account ownership. Independently inspect registrar/DNS, host/CDN and release permissions, and confirm the NexusOS pipeline cannot deploy there. With a clean browser profile, confirm the actual HTTPS origin and scope `/`, install the worker, disconnect and reopen, verify both kinds of synthetic proof, and replay the build. Confirm that a NexusOS-only rollout (or a private staged simulation) leaves the hosted verifier digests unchanged. Preserve this evidence with the review record.

The architecture prevents **website-only** changes from altering the independent distribution. It does not protect a compromised verifier operator or an explicitly approved change to a shared runtime, pin or lockfile. Offline clients cannot learn current revocations or checkpoints. Separate approval, a reviewed production issuer lifecycle, and physical-device evidence are still required before any production trust claim.
