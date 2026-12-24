import inventory from "@shared/wls-capability-inventory.json";
import metadata from "@shared/wls-capability-inventory-meta.json";
import transactions from "@shared/transaction-coverage.json";
import readiness from "@shared/wls-stage01-readiness.json";

/** Public-safe review data only; the full route census stays out of the boot bundle. */
export function WlsCapabilityInventory() {
  const pendingSources: ReadonlyArray<{source:string;count:number}> = metadata.pendingBySource;
  const blockers: ReadonlyArray<{id:string;detail:string}> = readiness.blockers;
  return <section id="wls-capability-inventory" aria-labelledby="wls-capability-inventory-title"
    className="mt-5 min-w-0 space-y-4 rounded-lg border border-cyan-800/60 p-4 [overflow-wrap:anywhere]">
    <h4 id="wls-capability-inventory-title" className="text-lg font-semibold text-cyan-100">{inventory.title}</h4>
    <p className="text-sm font-medium text-amber-200">Revision {inventory.version} · {inventory.reviewDate} · {inventory.status}</p>
    <p className="text-sm leading-7 text-slate-300">{inventory.scope}</p>
    <div className="rounded border border-amber-700/60 p-3" aria-label="Stage 0 and Stage 1 acceptance">
      <h5 className="font-semibold text-amber-200">Stage 0–1 acceptance · Stage 2 {readiness.stage2MayBegin ? "ready for review" : "blocked"}</h5>
      <p className="mt-2 text-sm leading-7 text-cyan-200">
        Stage 1: {readiness.stage1Acceptance?.state === "accepted"
          ? "complete and founder accepted. Stage 2 prerequisites are met; its implementation has not begun."
          : "the separately approved, source-matched completion record is not established."}
      </p>
      <p className="mt-2 text-sm leading-7 text-cyan-200">
        Device/resource baseline: {readiness.deviceResourceBaseline?.approvalStatus === "founder-approved"
          ? `founder approved, revision ${readiness.deviceResourceBaseline.revision}`
          : "approval not established"}. This does not extend tested physical-device support or change runtime authority.
      </p>
      <p className="mt-2 text-sm leading-7 text-slate-300">
        The common workflow is required for financial and non-financial transactions.
        Reference semantics {readiness.conformance.revision} contains {readiness.conformance.positive} positive and{" "}
        {readiness.conformance.negative} rejection cases. There are {readiness.inventory.pendingSemanticReviews} registration
        reviews still pending. Passing conformance is not completed inventory, universal integration or independent verification.
      </p>
      <ul className="mt-2 list-disc space-y-2 pl-5 text-sm text-slate-300">
        {blockers.map(blocker => <li key={blocker.id}>{blocker.detail}</li>)}
      </ul>
      <div className="mt-3 flex flex-col items-start gap-3 text-sm text-cyan-300">
        <a href="/wls-stage01-acceptance.md" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download Stage 0–1 acceptance record</a>
        <a href="/wls-device-resource-baseline.md" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download the approved device/resource baseline</a>
        <a href="/wls-stage01-readiness.json" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download Stage 0–1 readiness record</a>
        {readiness.stage1Acceptance?.state === "accepted" &&
          <a href="/wls-stage1-acceptance.json" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download the accepted Stage 1 evidence record</a>}
        <a href="/wls-registration-evidence.json" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download source-derived registration evidence</a>
        <a href="/wls-stage0-registration-reviews.json" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download Stage 0 registration reviews</a>
        <a href="/wls-stage0-assessments.json" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download the 12 capability assessments</a>
        <a href="/wls-stage0-source-catalog.json" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download source and host provenance</a>
        <a href="/wls-strict-core-import.md" download className="inline-flex min-h-11 items-center underline underline-offset-4">Download the prospective strict import contract</a>
      </div>
    </div>
    <details className="rounded border border-slate-700 p-3" id="transaction-coverage">
      <summary className="cursor-pointer font-medium text-cyan-200">Unified financial transparency and WLS integration</summary>
      <p className="mt-3 text-sm leading-7 text-amber-200">{transactions.status}</p>
      <p className="mt-3 text-sm leading-7 text-slate-300">{transactions.summary}</p>
      <p className="mt-3 text-sm leading-7 text-slate-300">Mandatory execution-time verification and address-only financial recording are the target for every economic origin. Optional downloads are not a substitute. The comparison harness is read-only, not WLS-authored financial execution or independent authentication.</p>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-slate-300">
        {transactions.families.map(row => <li key={row.id}>{row.name}: <strong>{row.status}</strong>
          <p>{transactions.familyMigrationGates[row.id as keyof typeof transactions.familyMigrationGates]}</p></li>)}
      </ul>
      <p className="mt-3 text-sm leading-7 text-slate-400">Family assessments are bounded source reviews, not certification of every caller. All unresolved census candidates remain unreviewed. Old private financial records and private non-financial builds are not published by this work.</p>
      <div className="mt-3 flex flex-col items-start gap-3 text-sm text-cyan-300">
        <a href="/nexus-explorer#transaction-reconciliation" className="inline-flex min-h-11 items-center underline">Compare and resolve public financial evidence</a>
        <a href="/transaction-coverage-register.md" download className="underline underline-offset-4">Download transaction coverage and restrictions</a>
        <a href="/transaction-integration-contract.md" download className="underline underline-offset-4">Download integration contract and migration gates</a>
        <a href="/transaction-coverage-census.json" download className="underline underline-offset-4">Download source pins and unresolved entry-point traces</a>
      </div>
    </details>
    <p className="text-sm leading-7 text-slate-300">{inventory.revisionPolicy}</p>
    <p className="break-all text-xs leading-6 text-slate-400">Workspace source base: <code>{metadata.baseCommit}</code><br />
      Census SHA-256: <code>{metadata.censusSha256}</code></p>
    <p className="text-sm leading-7 text-slate-300">{metadata.discoveredRegistrations} discovered registrations in {metadata.registrationSourceFiles} source files;
      {" "}{metadata.reviewedSourceFiles} fingerprinted component and service source references. These are discovery counts, not counts of verified workflows.</p>
    <a href="/wls-capability-trust-inventory.md" download className="inline-block text-sm text-cyan-300 underline underline-offset-4">
      Download the full inventory and route census
    </a>
    <a href="/wls-capability-census.json" download className="ml-0 block text-sm text-cyan-300 underline underline-offset-4">
      Download source fingerprints and machine-readable census
    </a>
    <h5 className="font-semibold text-cyan-100">Scope and authority boundaries</h5>
    <ul className="list-disc space-y-2 pl-5 text-sm leading-7 text-slate-300">
      {inventory.boundaries.map(text => <li key={text}>{text}</li>)}
    </ul>
    <h5 className="font-semibold text-cyan-100">Initial component review</h5>
    {inventory.components.map(row => <details key={row.id} className="rounded border border-slate-700 p-3">
      <summary className="cursor-pointer break-words font-medium text-cyan-200">{row.name}</summary>
      <p className="mt-3 break-words text-sm text-slate-300">Entry points: {row.entryPoints.join(", ")}</p>
      <dl className="mt-3 space-y-3 text-sm leading-7 text-slate-300">
        {(["implementation", "demonstrated", "profiles", "host", "authority", "distribution", "privacy", "gaps"] as const)
          .map(field => <div key={field}><dt className="font-semibold capitalize text-slate-100">{field}</dt><dd className="break-words">{row[field]}</dd></div>)}
        <div><dt className="font-semibold text-slate-100">Capability classes</dt><dd className="break-words">{row.capabilities.join(", ")}</dd></div>
        <div><dt className="font-semibold text-slate-100">Source evidence references</dt>
          <dd className="break-all">{row.sources.join(" · ")}</dd></div>
        <div><dt className="font-semibold text-slate-100">Disclosure evidence references</dt>
          <dd className="break-all">{row.evidence.join(" · ")}</dd></div>
      </dl>
    </details>)}
    <h5 className="font-semibold text-cyan-100">Bounded service authority reviews</h5>
    <p className="text-sm leading-7 text-slate-300">{metadata.reviewedServiceRegistrations} source-reviewed service registrations;
      {" "}{metadata.initialComponentRegistrations} initial component-associated registrations;
      {" "}{metadata.pendingRegistrations} registrations remain pending. These counts are not runtime verification.</p>
    {inventory.serviceReviews.map(row => <details key={row.id} className="rounded border border-slate-700 p-3">
      <summary className="cursor-pointer break-words font-medium text-cyan-200">{row.name}</summary>
      <ul className="mt-3 space-y-3 text-sm leading-7 text-slate-300">
        {row.registrations.map(route => <li key={`${route.method}:${route.effectivePath}`}>
          <code className="break-all">{route.method} {route.effectivePath}</code> — {route.action}
        </li>)}
      </ul>
      <dl className="mt-3 space-y-3 text-sm leading-7 text-slate-300">
        {(["mounts","background","providers","identity","storage","financial","privacy","evidence","gaps"] as const)
          .map(field => <div key={field}><dt className="font-semibold capitalize text-slate-100">{field}</dt>
            <dd className="break-words">{row[field]}</dd></div>)}
        <div><dt className="font-semibold text-slate-100">Capability classes</dt><dd>{row.capabilities.join(", ")}</dd></div>
        <div><dt className="font-semibold text-slate-100">Fingerprinted source references</dt>
          <dd className="break-all">{row.sources.join(" · ")}</dd></div>
      </dl>
    </details>)}
    <details className="rounded border border-slate-700 p-3">
      <summary className="cursor-pointer font-medium text-amber-200">Source review coverage and deferred evidence</summary>
      <p className="mt-3 text-sm leading-7 text-slate-300">
        {metadata.registrationBoundaryReviews ?? 0}/{metadata.discoveredRegistrations} registration boundaries have
        source-level semantic mappings. All 12 capability classes have inventory assessments in the download.
        Their future-stage assurance gaps remain explicit: source review is not runtime certification or independent validation.
        {readiness.inventory.stage0ScopeAcceptance === "founder-approved"
          ? "Founder accepted the scope and exclusions; Stage 0 is complete."
          : "Founder review of scope and exclusions is pending."} Stage 1 acceptance is recorded separately above.
      </p>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-slate-300">
        {pendingSources.map(row => <li key={row.source}><code className="break-all">{row.source}</code>: {row.count} pending</li>)}
      </ul>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-slate-300">
        {inventory.unreviewedCapabilities.map(id => <li key={id}>{id}: {inventory.capabilities.find(c => c.id === id)?.gap}</li>)}
      </ul>
    </details>
    <details className="rounded border border-slate-700 p-3">
      <summary className="cursor-pointer font-medium text-cyan-200">External and host capability register</summary>
      {inventory.capabilities.map(row => <div key={row.id} className="mt-4 space-y-2 text-sm leading-7 text-slate-300">
        <h5 className="font-semibold text-slate-100">{row.name}</h5>
        <p><strong>Host:</strong> {row.host}</p>
        <p><strong>Authority:</strong> {row.authority}</p>
        <p><strong>Privacy:</strong> {row.privacy}</p>
        <p><strong>Evidence gap:</strong> {row.gap}</p>
      </div>)}
    </details>
    <h5 className="font-semibold text-amber-200">Coverage gaps and completion gate</h5>
    <ul className="list-disc space-y-2 pl-5 text-sm leading-7 text-slate-300">
      {inventory.coverageGaps.map(text => <li key={text}>{text}</li>)}
    </ul>
    <p className="text-sm leading-7 text-slate-400">Full source-pinned census and maintenance commands: <code className="break-all">docs/wls-capability-trust-inventory.md</code>.
      {" "}Source references are not a claim of GitHub publication or deployment. No raw private evidence is included.</p>
  </section>;
}
