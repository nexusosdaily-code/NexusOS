import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PQ_VECTORS_FORMAT,
  PQ_VECTORS_PATH,
  generatePqEnvelopeVectors,
  serializePqEnvelopeVectors,
} from "./wls-pq-envelope-vectors";

const platformGetRandomValues = globalThis.crypto.getRandomValues;
const SPEC_PATH = new URL("../docs/wls-pq-envelope-v1-spec.md", import.meta.url);

function firstDifference(a: unknown, b: unknown, path = "$"): string | null {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) return path;
  if (a && typeof a === "object") {
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
    for (const k of keys) {
      const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return a === b ? null : path;
}

describe("WLS_PQ_ENVELOPE/1 known-answer vectors", () => {
  it("regenerates every committed vector byte for byte from the live implementation", async () => {
    const committedText = readFileSync(PQ_VECTORS_PATH, "utf8");
    const committed = JSON.parse(committedText);
    expect(committed.format).toBe(PQ_VECTORS_FORMAT);

    // The generator itself throws if the independent specification derivation
    // (Node HKDF/AES-GCM) disagrees with any value produced by the live code.
    const regenerated = await generatePqEnvelopeVectors();
    const regeneratedText = serializePqEnvelopeVectors(regenerated);
    if (regeneratedText !== committedText) {
      throw new Error(
        `PQ envelope vectors drifted from docs/wls-pq-envelope-v1-vectors.json at ${firstDifference(regenerated, committed) ?? "(formatting)"}. ` +
          "The wire format must not change under WLS_PQ_ENVELOPE/1; if this is an intended new version, write a new specification.",
      );
    }
  }, 120_000);

  it("restores the platform RNG after generation", async () => {
    const a = new Uint8Array(32);
    const b = new Uint8Array(32);
    crypto.getRandomValues(a);
    crypto.getRandomValues(b);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(globalThis.crypto.getRandomValues).toBe(platformGetRandomValues);
  });

  it("keeps the specification's labels and limits identical to the committed vectors", () => {
    const spec = readFileSync(SPEC_PATH, "utf8");
    const committed = JSON.parse(readFileSync(PQ_VECTORS_PATH, "utf8"));
    const labels: string[] = [
      ...Object.values(committed.constants.hkdfInfo as Record<string, string>),
      committed.constants.aadDomain,
      committed.constants.envelopeSignDomain,
      committed.constants.receiptSignDomain,
    ];
    for (const label of labels) expect(spec).toContain(label);
    expect(spec).toContain(`MAX_PQ_RATCHET_SKIP = ${committed.constants.maxRatchetSkip}`);
    expect(spec).toContain("docs/wls-pq-envelope-v1-vectors.json");
    expect(spec).toContain("encryption-disclosure-20261206.md");
  });
});
