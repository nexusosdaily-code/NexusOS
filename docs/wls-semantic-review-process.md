# Source-semantic review process

28 November 2026. This describes review preparation, not completed Stage 0–1
acceptance. Stage 2 remains blocked.

`node scripts/wls-semantic-review-work.mjs` prepares the currently pending
registrations in the ignored `generated-artifacts/` directory. It does not load
application handlers, connect to a database, invoke a provider or advance a
review status. Generated packets and assisted-analysis drafts are not public
downloads and must not be deployed as evidence.

Each packet binds declaration identity, occurrence, source coordinates and
source hash to the corresponding handler and local dependency fragments.
Lexically shadowed bindings remain distinct. Local method bodies matched by
name are explicitly candidates: a name match does not establish receiver type
or authority. Depth, size, ambiguity and dependency limits remain visible.
Imported implementations and upstream middleware still require corroboration.

The draft checker re-derives packet context from the current declaration census,
checks exact registration coverage and source/packet bindings, and rejects
citations outside the supplied context or absent from the original source.
Matching these structural checks does not validate prose or complete a review.
Its semantic-acceptance, independent-verification and stage-acceptance results
are always false.

A review can advance only after the reviewer has corroborated effective mounts,
authority, effects, storage/provider dependencies, privacy, evidence and place
in the shared workflow. A page component, an imported helper, a successful HTTP
response or a source summary does not establish those facts on its own.

No policy approval, runtime permission, financial release or device certification
is inferred from preparing or checking these packets.
