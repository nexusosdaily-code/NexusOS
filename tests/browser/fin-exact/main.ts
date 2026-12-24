import "./parser-policy";
import { runExactConformance, benchmarkExactConformance } from "../../../scripts/wls-fin-exact-browser-fixtures";

const state = globalThis as typeof globalThis & {
  finExactReport?: ReturnType<typeof runExactConformance>;
  finExactResources?: ReturnType<typeof benchmarkExactConformance>;
  finExactViolations: string[];
  finExactProbe?: string;
};
state.finExactViolations = [];
addEventListener("securitypolicyviolation", event => {
  state.finExactViolations.push(`${event.violatedDirective}: ${event.blockedURI}`);
});
const status = document.querySelector("#status")!;
document.querySelector("#run")!.addEventListener("click", () => {
  try {
    state.finExactReport = runExactConformance();
    status.textContent = "complete";
  } catch (error) { status.textContent = `error: ${String(error)}`; }
});
document.querySelector("#benchmark")!.addEventListener("click", () => {
  try {
    state.finExactResources = benchmarkExactConformance();
    status.textContent = "measured";
  } catch (error) { status.textContent = `error: ${String(error)}`; }
});
// Runs as an ordinary native event task, not debugger evaluation (which may
// bypass CSP). Only the explicit disposable control clicks this button.
document.querySelector("#probe")!.addEventListener("click", () => {
  fetch("/fin-exact-synthetic-probe")
    .then(() => { state.finExactProbe = "unexpected success"; })
    .catch(() => { state.finExactProbe = "rejected"; });
});
status.textContent = "ready";
