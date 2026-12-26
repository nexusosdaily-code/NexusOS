import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";

type Attempt = { previous: string | undefined; next: string; saved?: boolean };
type TrustCommitGate = {
  attempts: Attempt[];
  release: (() => void) | null;
  enter(previous: string | undefined, next: string): Promise<Attempt>;
};

declare global {
  var __wlsTrustCommitGate: TrustCommitGate | undefined;
}

export function trustRaceConfig(temp: string, root: string) {
  const config = join(temp, "trust-race.config.mts");
  // Wrap the real store only in the temporary rehearsal bundle. The gate runs
  // before the readwrite transaction opens, so IndexedDB keeps native timing.
  const wrapper = `
export async function openTrustStore(channel: string) {
  const store = await openNativeTrustStore(channel);
  return {
    ...store,
    async compareAndSave(previous: string | undefined, next: string) {
      const gate = globalThis.__wlsTrustCommitGate;
      const attempt = gate ? await gate.enter(previous, next) : undefined;
      const saved = await store.compareAndSave(previous, next);
      if (attempt) attempt.saved = saved;
      return saved;
    },
  };
}
`;
  writeFileSync(config, `
import verifierConfig from ${JSON.stringify(join(root, "vite.config.ts"))};
export default async (env) => {
  if (env.mode !== "trust-rehearsal") throw new Error("Trust commit gate is rehearsal-only");
  const config = await verifierConfig(env);
  return {...config, plugins: [...config.plugins, {
    name: "rehearsal-trust-commit-gate",
    enforce: "pre",
    transform(code, id) {
      if (id !== ${JSON.stringify(join(root, "src/trust-checkpoint-store.ts"))}) return;
      const parts = code.split("export async function openTrustStore(");
      if (parts.length !== 2) throw new Error("Trust commit gate did not find the store boundary");
      return parts.join("async function openNativeTrustStore(") + ${JSON.stringify(wrapper)};
    },
  }]};
};
`);
  return config;
}

export async function armTrustCommit(page: Page) {
  await page.evaluate(() => {
    globalThis.__wlsTrustCommitGate = {
      attempts: [],
      release: null,
      async enter(previous, next) {
        this.attempts.push({previous, next});
        const attempt = this.attempts.at(-1)!;
        // Stop only the first attempt; any retry must run on its own.
        if (this.attempts.length === 1) {
          await new Promise<void>(resolve => { this.release = resolve; });
        }
        return attempt;
      },
    };
  });
  return {
    release: () => page.evaluate(() => {
      const gate = globalThis.__wlsTrustCommitGate;
      if (!gate?.release) throw new Error("No trust commit is paused");
      const release = gate.release;
      gate.release = null;
      release();
    }),
    attempts: () => page.evaluate(() => globalThis.__wlsTrustCommitGate!.attempts),
  };
}

export async function waitForTrustCommit(page: Page, expected: Attempt) {
  await page.waitForFunction(() => Boolean(globalThis.__wlsTrustCommitGate?.release));
  assert.deepEqual(await page.evaluate(() => globalThis.__wlsTrustCommitGate!.attempts), [expected]);
}

export function readStoredTrust(page: Page, database: string, channel: string) {
  return page.evaluate(({database, channel}) => new Promise<unknown>((resolve, reject) => {
    const open = indexedDB.open(database);
    open.onupgradeneeded = () => open.transaction!.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const transaction = db.transaction("checkpoints", "readonly");
        const read = transaction.objectStore("checkpoints").get(channel);
        transaction.onabort = () => { db.close(); reject(transaction.error); };
        transaction.oncomplete = () => { db.close(); resolve(read.result); };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  }), {database, channel});
}
