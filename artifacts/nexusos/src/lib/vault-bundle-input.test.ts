import { describe, expect, it } from "vitest";
import { describeAddressInputProblem, describeBundleInputProblem, ENCRYPTION_KEY_IN_ADDRESS_MESSAGE, NOT_JSON_BUNDLE_MESSAGE, WAVE_ADDRESS_IN_BUNDLE_MESSAGE } from "./vault-bundle-input";

describe("Wave Vault manual bundle input hints", () => {
  it("explains a pasted wave address or account ID", () => {
    expect(describeBundleInputProblem("wnsp://Ψ(43,17,V)/awa")).toBe(WAVE_ADDRESS_IN_BUNDLE_MESSAGE);
    expect(describeBundleInputProblem("  Ψ(43,17,V)  ")).toBe(WAVE_ADDRESS_IN_BUNDLE_MESSAGE);
    expect(describeBundleInputProblem("NXT-DXU3-2FZV-5180-Q3F42")).toBe(WAVE_ADDRESS_IN_BUNDLE_MESSAGE);
  });

  it("explains other non-JSON text", () => {
    expect(describeBundleInputProblem("hello")).toBe(NOT_JSON_BUNDLE_MESSAGE);
  });

  it("leaves empty input and JSON to the real bundle verification", () => {
    expect(describeBundleInputProblem("")).toBeNull();
    expect(describeBundleInputProblem('{"schema":"WLS_PQ_DEVICE_BUNDLE/1"}')).toBeNull();
  });
});

describe("Wave Vault address box hints", () => {
  it("catches an encryption key pasted where the wave address belongs", () => {
    expect(describeAddressInputProblem('{"schema":"WLS_PQ_DEVICE_BUNDLE/1"}')).toBe(ENCRYPTION_KEY_IN_ADDRESS_MESSAGE);
    expect(describeAddressInputProblem("WLS_PQ_DEVICE_BUNDLE/1")).toBe(ENCRYPTION_KEY_IN_ADDRESS_MESSAGE);
  });

  it("leaves addresses and empty input to the server", () => {
    expect(describeAddressInputProblem("")).toBeNull();
    expect(describeAddressInputProblem("wnsp://Ψ(43,17,V)/awa")).toBeNull();
    expect(describeAddressInputProblem("NXT-DXU3-2FZV-5180-Q3F42")).toBeNull();
  });
});
