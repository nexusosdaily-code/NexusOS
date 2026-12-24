import { LIVE_DEVICE_FIELD_TESTS as fieldTests } from "@shared/live-device-field-tests";

export function LiveDeviceTestDisclosure() {
  return (
    <section className="mt-7 rounded-2xl border border-[#aac7b2] bg-[#e4efe4] p-5 text-[#405b4b] [overflow-wrap:anywhere] sm:p-6" aria-labelledby="passed-private-tests-title" data-testid="passed-private-device-tests">
      <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#527767]">Physical-device field results · <time dateTime={fieldTests.date}>{fieldTests.displayDate}</time></p>
      <h2 id="passed-private-tests-title" className="mt-2 font-[var(--font-display)] text-2xl font-semibold tracking-tight text-[#2d4038]">{fieldTests.title}</h2>
      <p className="mt-3 text-sm leading-relaxed">
        {fieldTests.result.summary}
      </p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {fieldTests.tests.map(test => (
          <li key={test.setup} className="min-w-0 rounded-xl border border-[#b9cbbb] bg-[#f8f7f1] p-4">
            <span className="text-[10px] font-bold uppercase tracking-[.15em] text-[#327057]">{fieldTests.result.label}</span>
            <h3 className="mt-2 text-sm font-semibold">{test.setup}</h3>
            <p className="mt-2 text-sm leading-relaxed">{test.network}</p>
            <p className="mt-2 text-xs leading-relaxed text-[#68756b]">{test.evidence}</p>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs leading-relaxed">
        {fieldTests.limitations}
      </p>
      <p className="mt-3 text-xs leading-relaxed">
        {fieldTests.history} {fieldTests.privacy} See the privacy notice below.
      </p>
    </section>
  );
}
