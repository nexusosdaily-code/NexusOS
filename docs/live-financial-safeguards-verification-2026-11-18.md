# Live financial safeguards: verification blocked

Observation date: 18 November 2026 (UTC).

This is the pre-publication record. See the
[19 November post-publication verification](live-financial-safeguards-verification-2026-11-19.md)
for the later serving revision.

## Result

**Not verified. The publication prerequisite is not established.**

This record is not approval to publish and does not certify live financial
safeguards. No separate owner approval or completed publication of the prepared
safeguards was supplied for this check. Verification stopped at that prerequisite.

## Deployment evidence

- Current deployment metadata reported a public VM, a successful build, and
  primary URL `https://spectralmirror.io`; `https://wnsp.io` was also listed.
- The read-only deployment investigation identified the latest listed successful
  revision as `7b597b55-439b-43e9-ad53-12d10e8639c8`, created
  `2026-11-02T11:13:43.323Z`, updated `2026-11-02T11:32:04.218Z`.
  Revision-filtered runtime entries on November 18 corroborated continued activity
  from that revision.
- This predates the prepared explorer enhancement dated November 18. The
  available metadata did not expose a source/commit digest tying the serving
  revision to the prepared safeguards. Build success is not proof of their release.

## Runtime evidence and limits

The investigation used revision-filtered windows
`2026-11-02T11:00Z–12:00Z` and `2026-11-18T00:00Z–05:15Z`.
It reported:

- Positive BTC Bridge AutoProcessor startup evidence at
  `2026-11-02T11:31:59.430Z`.
- Repeated bridge activity and 15 processor/fulfil-related entries in the
  inspected recent page, spanning `2026-11-18T04:58:29Z–05:12:29Z`.
- No matches for the prepared `Monetary verification` startup marker in the
  queried windows. **That absence is not proof of worker state.** The positive
  legacy-worker observations conflict with a claim that those workers are paused.
- The startup bridge query returned 59 entries without truncation. The broad
  recent page contained 100 entries and a continuation cursor; it was not an
  exhaustive review.

These are worker-lifecycle/activity observations, not evidence that transfers
completed or historical balances are correct. Logs from different revisions
were not combined into a release-success claim. Raw runtime records are not
included in this public-safe report.

## Checks deliberately not performed

Until the separately approved publication has occurred and its serving revision
can be identified, the following remain **unverified**, not passing:

- Public explorer JSON projections and `no-store` responses documented in
  [the explorer guide](blockchain-explorer.md).
- Anonymous rejection of owned reads.
- Legacy mempool returning unavailable rather than an empty queue.
- Positive financial-hold startup evidence from the approved serving revision.

No public explorer requests, authenticated/private-wallet probes, provider calls,
payments, funded tests, restarts, job replays, submissions, balance repairs,
production schema changes, or historical confirmations were performed.
No deployment or infrastructure settings were changed.

## Prerequisite to resume

The owner must separately have approved and performed publication. A subsequent
verification needs that confirmation and the resulting serving revision/time;
it must not infer approval from a successful build. Scope all runtime evidence
to that revision, require positive hold evidence, and use only the documented
public read-only requests. If legacy workers remain active, report the blocker
without attempting production remediation. Historical reconciliation remains
separate.
