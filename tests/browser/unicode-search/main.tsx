import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import * as names from "../../../shared/unicode-character-names";
import { UnicodeNameSearch } from "../../../client/src/components/unicode-name-search";
import { createUnicodeNameSearchClient } from "../../../client/src/lib/unicode-name-search-client";
import "./style.css";

// Synthetic public catalogue only; deliberately no application shell or APIs.
Object.assign(window, { fixtureNames: names });
Object.assign(window, { fixtureCreateSearchClient: () => createUnicodeNameSearchClient(names.UNICODE_NAMES_VERSION) });
Object.assign(window, { fixtureSubmitAndCancel: () => {
  // Same real handlers, one browser task: a response cannot win this race.
  flushSync(() => document.querySelector("form")!.requestSubmit());
  const cancel = [...document.querySelectorAll("button")].find(button => button.textContent === "Cancel name search");
  if (!cancel) throw new Error("Expected a pending worker search");
  flushSync(() => cancel.click());
} });
// tsx preserves runner function names when serializing Playwright callbacks.
// This helper is loaded as an ordinary external module under the real CSP.
Object.assign(window, { __name: (fn: unknown) => fn });
// Run in an ordinary page task, not debugger evaluation (which can bypass CSP).
setTimeout(() => {
  let evalBlocked = false;
  try { new Function("return 1")(); } catch { evalBlocked = true; }
  Object.assign(window, { fixtureEvalBlocked: evalBlocked });
  const probe = new Worker(new URL("./csp-probe.worker.ts", import.meta.url), { type: "module" });
  probe.onmessage = event => {
    Object.assign(window, { fixtureWorkerEvalBlocked: event.data.blocked });
    probe.terminate();
  };
}, 0);
createRoot(document.getElementById("root")!).render(
  <main className="mx-auto max-w-2xl p-4">
    <h1>Unicode name search — synthetic fixture</h1>
    <UnicodeNameSearch names={names} onInspect={point => {
      document.getElementById("selected")!.textContent = `U+${point.toString(16).toUpperCase()}`;
    }} />
    <output id="selected" />
  </main>,
);
