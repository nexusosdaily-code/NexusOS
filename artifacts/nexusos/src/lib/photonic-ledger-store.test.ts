import { beforeEach, expect, it, vi } from "vitest";
import {
  PHOTONIC_LEDGER_STORAGE_KEY, clearPhotonicLedger, loadPhotonicLedger, savePhotonicLedger,
} from "./photonic-ledger-store";
import { LambdaStateMachine } from "@/utils/lambda-state";

beforeEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

it("starts from the genesis block when nothing is saved", () => {
  const { machine, entries, problem } = loadPhotonicLedger();
  expect(machine.getChain()).toHaveLength(1);
  expect(entries).toEqual([]);
  expect(problem).toBeNull();
});

it("rebuilds identical blocks after a reload from the saved payloads and times", () => {
  const original = new LambdaStateMachine();
  const commits = [
    { payload: "https://wls-verify.live/", timestamp: 1796191568000 },
    { payload: "Kia ora 🌊", timestamp: 1796191569000 },
  ];
  for (const c of commits) {
    const tx = original.compileTransaction(c.payload);
    tx.timestamp = c.timestamp;
    original.commitBlock([tx]);
  }
  expect(savePhotonicLedger(commits)).toBeNull();
  const { machine, entries, problem } = loadPhotonicLedger();
  expect(problem).toBeNull();
  expect(entries).toEqual(commits);
  expect(machine.getChain()).toEqual(original.getChain());
  expect(machine.auditChain()).toEqual({ valid: true, faults: [] });
  expect(machine.getChain()[1].transactions[0].timestamp).toBe(commits[0].timestamp);
});

it("stores only payloads and times, nothing derived", () => {
  savePhotonicLedger([{ payload: "abc", timestamp: 5 }]);
  expect(JSON.parse(localStorage.getItem(PHOTONIC_LEDGER_STORAGE_KEY)!)).toEqual({ version: 1, commits: [{ payload: "abc", timestamp: 5 }] });
});

it.each([
  ["not JSON", "{oops"],
  ["wrong version", JSON.stringify({ version: 2, commits: [] })],
  ["empty payload", JSON.stringify({ version: 1, commits: [{ payload: "  ", timestamp: 1 }] })],
  ["bad time", JSON.stringify({ version: 1, commits: [{ payload: "a", timestamp: "now" }] })],
  ["extra blocks over the limit", JSON.stringify({ version: 1, commits: Array.from({ length: 501 }, () => ({ payload: "a", timestamp: 1 })) })],
])("reports unreadable saved data (%s) instead of guessing, and leaves it in place", (_, raw) => {
  localStorage.setItem(PHOTONIC_LEDGER_STORAGE_KEY, raw);
  const { machine, entries, problem } = loadPhotonicLedger();
  expect(machine.getChain()).toHaveLength(1);
  expect(entries).toEqual([]);
  expect(problem).toMatch(/could not be read/);
  expect(localStorage.getItem(PHOTONIC_LEDGER_STORAGE_KEY)).toBe(raw);
});

it("says so when the browser refuses to save", () => {
  vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
  expect(savePhotonicLedger([{ payload: "a", timestamp: 1 }])).toMatch(/not saved/);
});

it("clears the saved ledger", () => {
  savePhotonicLedger([{ payload: "a", timestamp: 1 }]);
  clearPhotonicLedger();
  expect(localStorage.getItem(PHOTONIC_LEDGER_STORAGE_KEY)).toBeNull();
  expect(loadPhotonicLedger().machine.getChain()).toHaveLength(1);
});
