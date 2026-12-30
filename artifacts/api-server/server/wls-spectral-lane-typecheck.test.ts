import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HUB_LANE_IDS,
  Q51_CAPABILITY_BITS,
} from "../../../shared/wls-spectral-gap-v2";
import { validateLaneCapabilityTier } from "../../../shared/wls-spectral-lane-typecheck";
import {
  SpectralLaneTypeError,
  WLS_SPECTRAL_LANE_CHECK_PROFILE,
  compileWlsSpectralGap,
  compileWlsSpectralGapStrict,
  runWlsSpectralGap,
} from "../../../shared/wls-spectral-gap-runtime";
import { encodeLaneTextFrame } from "../../../shared/wls-spectral-gap-frames";
import {
  SPECTRAL_GAP_DIRECTIONS,
  SPECTRAL_GAP_PREPRINT,
  SPECTRAL_GAP_PRIOR_WORK,
} from "../../../shared/wls-spectral-gap-research-record";

describe("WLS_SPECTRAL_LANE_CHECK/1 — compile-time static lane-brand type checking", () => {
  it("accepts well-typed same-lane programs, slices, aliases, and adaptive channel round-trips before execution", () => {
    const source = `WLS-CORE-GAP/1
      channel msg := spectral_gap.encode_text(1, "Kia ora", "private")
      channel alias := msg
      channel sliced := spectral_gap.slice(alias, 0, 3)
      channel verified := spectral_gap.assert_lane(sliced, 1)
      channel cmp := spectral_gap.compare(msg, verified)
      channel text := spectral_gap.decode_text(verified, 1)
      channel pkt := spectral_channel.adaptive_encode(msg, { slotIndex: 1, sequence: 1, emittedAtMs: 1000, ttlMs: 5000 }, { medium: "vacuum" })
      channel rec := spectral_channel.adaptive_decode(pkt, 1500)
      channel recovered := spectral_gap.decode_text(rec.frame, 1)
      collapse { cmp: cmp, text: text, recovered: recovered }`;

    const program = compileWlsSpectralGapStrict(source);
    expect(program.laneCheck.profile).toBe(WLS_SPECTRAL_LANE_CHECK_PROFILE);
    expect(program.laneCheck.ok).toBe(true);
    expect(program.laneCheck.diagnostics).toHaveLength(0);
    expect(program.laneCheck.inferredBindings.msg).toEqual({ kind: "lane_frame", laneId: 1 });
    expect(program.laneCheck.inferredBindings.sliced).toEqual({ kind: "lane_frame", laneId: 1 });
    expect(program.laneCheck.inferredBindings.pkt).toEqual({ kind: "adaptive_packet", laneId: 1 });
    expect(program.laneCheck.inferredBindings.rec).toEqual({ kind: "adaptive_decode_result", laneId: 1 });

    const { vm } = runWlsSpectralGap(program);
    expect(vm.error).toBeNull();
    expect((vm.result as Record<string, unknown>).recovered).toBe("Kia ora");
  });

  it("rejects cross-lane decode (Messaging Lane 1 into Financial Receipt Lane 5) by default at compile time before a single VM instruction executes", () => {
    const source = `WLS-CORE-GAP/1
      channel msg := spectral_gap.encode_text(1, "Send 5000 sats")
      collapse spectral_gap.decode_text(msg, 5)`;

    // Default compileWlsSpectralGap enforces strict static lane checking
    expect(() => compileWlsSpectralGap(source)).toThrow(SpectralLaneTypeError);
    expect(() => compileWlsSpectralGap(source)).toThrow(/Line 3 \[CROSS_LANE_MISMATCH\]/);

    // Explicit opt-out returns the static diagnostic report without throwing and preserves runtime defense-in-depth
    const optedOut = compileWlsSpectralGap(source, { staticLaneCheck: false });
    const report = optedOut.laneCheck;
    expect(report.ok).toBe(false);
    expect(report.diagnostics[0].line).toBe(3);
    expect(report.diagnostics[0].code).toBe("CROSS_LANE_MISMATCH");
    expect(report.diagnostics[0].actualLaneId).toBe(1);
    expect(report.diagnostics[0].expectedLaneId).toBe(5);
    const runtimeRun = runWlsSpectralGap(optedOut);
    expect(runtimeRun.vm.error).toContain("Cross-lane mismatch");

    // Strict alias continues to throw SpectralLaneTypeError before VM instantiation
    expect(() => compileWlsSpectralGapStrict(source)).toThrow(SpectralLaneTypeError);
    expect(() => compileWlsSpectralGapStrict(source)).toThrow(/Cross-lane mismatch/);
  });

  it("rejects cross-lane assert_lane, cross-lane compare, and cross-lane adaptive_decode at compile time", () => {
    const badAssert = `WLS-CORE-GAP/1
      channel vault := spectral_gap.encode_text(4, "secret")
      collapse spectral_gap.assert_lane(vault, 2)`;
    expect(() => compileWlsSpectralGapStrict(badAssert)).toThrow(/LaneFrame<4>.*LaneFrame<2>/);

    const badCompare = `WLS-CORE-GAP/1
      channel msg := spectral_gap.encode_text(1, "alpha")
      channel receipt := spectral_gap.encode_text(5, "alpha")
      collapse spectral_gap.compare(msg, receipt)`;
    expect(() => compileWlsSpectralGapStrict(badCompare)).toThrow(/Cross-lane comparison forbidden/);

    const badAdaptive = `WLS-CORE-GAP/1
      channel msg := spectral_gap.encode_text(1, "hello")
      channel pkt := spectral_channel.adaptive_encode(msg, { slotIndex: 1, sequence: 1, emittedAtMs: 1000, ttlMs: 5000 }, { medium: "vacuum" })
      channel rec := spectral_channel.adaptive_decode(pkt, 1500)
      collapse spectral_gap.decode_text(rec.frame, 5)`;
    expect(() => compileWlsSpectralGapStrict(badAdaptive)).toThrow(/Cross-lane mismatch/);
  });

  it("rejects reserved lanes (6..14), non-text lanes (0, 15), and out-of-range lane literals at compile time", () => {
    expect(() =>
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.encode_text(7, "nope")'),
    ).toThrow(/reserved and fail-closed/);

    expect(() =>
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.encode_text(0, "key-lane")'),
    ).toThrow(/does not accept text frames/);

    expect(() =>
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.encode_text(15, "ext-lane")'),
    ).toThrow(/does not accept text frames/);

    expect(() =>
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.encode_text(99, "bad")'),
    ).toThrow(/outside the valid 4-bit range/);
  });

  it("detects branch-ambiguous lane reassignments and fails closed before execution", () => {
    const source = `WLS-CORE-GAP/1
      channel frame := spectral_gap.encode_text(1, "msg")
      resonate when 1 == 1 {
        frame := spectral_gap.encode_text(5, "receipt")
      }
      collapse spectral_gap.decode_text(frame, 1)`;

    expect(() => compileWlsSpectralGapStrict(source)).toThrow(SpectralLaneTypeError);
    expect(() => compileWlsSpectralGapStrict(source)).toThrow(/Ambiguous lane brand/);
  });

  it("verifies pre-bound host frameLanes at compile time and executes cleanly when lanes match", () => {
    const vaultFrame = encodeLaneTextFrame(HUB_LANE_IDS.WAVE_VAULT, "vault-payload");
    const matching = compileWlsSpectralGapStrict(
      "WLS-CORE-GAP/1\ncollapse spectral_gap.decode_text(f, 4)",
      { frameLanes: { f: HUB_LANE_IDS.WAVE_VAULT } },
    );
    expect(matching.laneCheck.ok).toBe(true);
    const { vm } = runWlsSpectralGap(matching, { frames: { f: vaultFrame } });
    expect(vm.error).toBeNull();
    expect(vm.result).toBe("vault-payload");

    expect(() =>
      compileWlsSpectralGap("WLS-CORE-GAP/1\ncollapse spectral_gap.decode_text(f, 1)", {
        frameLanes: { f: HUB_LANE_IDS.WAVE_VAULT },
      }),
    ).toThrow(/LaneFrame<4>.*LaneFrame<1>/);

    // Reserved or invalid host frameLanes also fail closed at compile time
    expect(() =>
      compileWlsSpectralGap("WLS-CORE-GAP/1\ncollapse 1", {
        frameLanes: { f: 7 as never },
      }),
    ).toThrow(/RESERVED_LANE/);
  });

  it("checks field definitions with isolated parameter scopes and catches cross-lane misuse inside fields", () => {
    const badField = `WLS-CORE-GAP/1
      channel msg := spectral_gap.encode_text(1, "hello")
      field leak() {
        channel local := spectral_gap.encode_text(2, "file")
        collapse spectral_gap.decode_text(local, 5)
      }
      collapse spectral_gap.decode_text(msg, 1)`;
    expect(() => compileWlsSpectralGap(badField)).toThrow(SpectralLaneTypeError);
    expect(() => compileWlsSpectralGap(badField)).toThrow(/Line 5 \[CROSS_LANE_MISMATCH\]/);

    // Parameter shadowing a top-level frame resets its static brand to unknown inside the field
    // without leaking back into outer scope
    const shadowedParam = `WLS-CORE-GAP/1
      channel msg := spectral_gap.encode_text(1, "outer")
      field helper(msg) {
        channel inner := spectral_gap.encode_text(5, "receipt")
        collapse spectral_gap.decode_text(inner, 5)
      }
      collapse spectral_gap.decode_text(msg, 1)`;
    const compiled = compileWlsSpectralGap(shadowedParam);
    expect(compiled.laneCheck.ok).toBe(true);
    expect(compiled.laneCheck.inferredBindings.msg).toEqual({ kind: "lane_frame", laneId: 1 });
    expect(compiled.laneCheck.inferredBindings.inner).toBeUndefined();

    // Host-bound frameLanes are visible inside field bodies
    const fieldUsingHostFrame = `WLS-CORE-GAP/1
      field readHost() {
        collapse spectral_gap.decode_text(hostFrame, 5)
      }
      collapse 0`;
    expect(() =>
      compileWlsSpectralGap(fieldUsingHostFrame, {
        frameLanes: { hostFrame: HUB_LANE_IDS.DIRECT_MESSAGING },
      }),
    ).toThrow(/Line 3 \[CROSS_LANE_MISMATCH\]/);
  });

  it("catches loop branch widening both after a loop and across loop back-edges", () => {
    const postLoopAmbiguous = `WLS-CORE-GAP/1
      channel frame := spectral_gap.encode_text(1, "msg")
      channel waves := spectral_gap.wavelengths(frame)
      propagate over waves {
        frame := spectral_gap.encode_text(5, "receipt")
      }
      collapse spectral_gap.decode_text(frame, 1)`;
    expect(() => compileWlsSpectralGap(postLoopAmbiguous)).toThrow(SpectralLaneTypeError);
    expect(() => compileWlsSpectralGap(postLoopAmbiguous)).toThrow(/Line 7 \[AMBIGUOUS_LANE_BRANCH\]/);

    // Back-edge widening: decode occurs BEFORE reassignment inside the loop body
    const backEdgeAmbiguous = `WLS-CORE-GAP/1
      channel frame := spectral_gap.encode_text(1, "msg")
      channel waves := spectral_gap.wavelengths(frame)
      propagate over waves {
        channel text := spectral_gap.decode_text(frame, 1)
        frame := spectral_gap.encode_text(5, "receipt")
      }
      collapse 0`;
    expect(() => compileWlsSpectralGap(backEdgeAmbiguous)).toThrow(SpectralLaneTypeError);
    expect(() => compileWlsSpectralGap(backEdgeAmbiguous)).toThrow(/Line 5 \[AMBIGUOUS_LANE_BRANCH\]/);

    // Same-lane reassignment inside a loop stays well-typed
    const sameLaneLoop = `WLS-CORE-GAP/1
      channel frame := spectral_gap.encode_text(1, "a")
      channel waves := spectral_gap.wavelengths(frame)
      propagate over waves {
        frame := spectral_gap.encode_text(1, "b")
      }
      collapse spectral_gap.decode_text(frame, 1)`;
    const compiled = compileWlsSpectralGap(sameLaneLoop);
    expect(compiled.laneCheck.ok).toBe(true);
    const { vm } = runWlsSpectralGap(compiled);
    expect(vm.error).toBeNull();
    expect(vm.result).toBe("b");
  });

  it("validates Q51 sub-manifold capability tiers via O(1) bitmasks at compile time (#3)", () => {
    expect(
      validateLaneCapabilityTier(
        HUB_LANE_IDS.FINANCIAL_RECEIPT,
        Q51_CAPABILITY_BITS.ACTIVE | Q51_CAPABILITY_BITS.TEXT_PAYLOAD | Q51_CAPABILITY_BITS.LEDGER_GATED,
      ),
    ).toMatchObject({ ok: true });

    expect(
      validateLaneCapabilityTier(HUB_LANE_IDS.DIRECT_MESSAGING, Q51_CAPABILITY_BITS.KEY_CONTROL),
    ).toMatchObject({ ok: false, code: "CAPABILITY_MISMATCH" });

    expect(
      validateLaneCapabilityTier(7, Q51_CAPABILITY_BITS.ACTIVE),
    ).toMatchObject({ ok: false, code: "RESERVED_LANE" });

    // Vacuum heartbeat compiles on active lanes and fails closed on reserved lanes
    const okHeartbeat = compileWlsSpectralGapStrict(
      "WLS-CORE-GAP/1\ncollapse spectral_gap.vacuum_heartbeat(1)",
    );
    expect(okHeartbeat.laneCheck.ok).toBe(true);

    expect(() =>
      compileWlsSpectralGapStrict("WLS-CORE-GAP/1\ncollapse spectral_gap.vacuum_heartbeat(8)"),
    ).toThrow(/RESERVED_LANE/);

    // Key-control capability tier rejects non-key-control lanes at compile time with CAPABILITY_MISMATCH
    const okKey = compileWlsSpectralGapStrict(
      'WLS-CORE-GAP/1\ncollapse spectral_gap.encode_key_check(0, "abc")',
    );
    expect(okKey.laneCheck.ok).toBe(true);
    expect(() =>
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.encode_key_check(1, "abc")'),
    ).toThrow(/CAPABILITY_MISMATCH/);
  });
});

describe("Scientific Attribution & Prior Art Disclosure integrity", () => {
  it("credits all foundational scientists, prior researchers, and explicit evidence boundaries", () => {
    const docPath = resolve(process.cwd(), "docs/scientific-attribution-and-prior-art-disclosure.md");
    const content = readFileSync(docPath, "utf8");

    const requiredCredits = [
      "James Clerk Maxwell",
      "Max Planck",
      "Albert Einstein",
      "Claude E. Shannon",
      "Nikola Tesla",
      "Walter Russell",
      "William Kahan",
      "David Gudeman",
      "Mike Pall",
      "Olivier Melançon",
      "Carina Heßeling",
      "Évariste Galois",
      "Richard W. Hamming",
      "Irving S. Reed",
      "Gustave Solomon",
      "Gaurav Sharma",
      "Alan E. Willner",
      "Miles J. Padgett",
      "Kaiheng Zou",
      "Daniel J. Bernstein",
      "Joan Daemen",
      "Vincent Rijmen",
      "Ralph Merkle",
      "NIST (FIPS 203)",
      "NIST (FIPS 204)",
      "zero rest mass",
      "Encoding is not cryptography",
      "WLS_SPECTRAL_PHYSICS/1",
      "WLS_SPECTRAL_LANE_CHECK/1",
    ];

    for (const credit of requiredCredits) {
      expect(content).toContain(credit);
    }

    expect(SPECTRAL_GAP_PREPRINT.scientificAttributionUrl).toContain(
      "scientific-attribution-and-prior-art-disclosure.md",
    );
    expect(SPECTRAL_GAP_PRIOR_WORK.length).toBeGreaterThanOrEqual(6);
    const step3Dir = SPECTRAL_GAP_DIRECTIONS.find((d) => d.number === 5);
    expect(step3Dir?.status).toContain("Step 3 complete");
  });
});
