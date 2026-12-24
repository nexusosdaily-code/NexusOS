// @vitest-environment happy-dom
import "@testing-library/jest-dom/vitest";
/**
 * The independent verifier's relay proof check (wls-verify.live, section 10)
 * must accept valid version 1 and version 2 PQ objects, reject tampered ones,
 * show which version it checked, and open a version 2 one-shot envelope with a
 * .wlskey.json backup — all without a single network call.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import {
  encryptDeviceKeyBackup,
  ensureDeviceKemIdentity,
  generateDeviceIdentity,
  sealPrivateVaultRecord,
  signSelfCustodialTx,
  detectAccidentalSecretMaterial,
  SELF_CUSTODIAL_TX_V2_SCHEMA,
  type PairedDeviceIdentity,
} from "@shared/wls-self-custodial-tx";
import {
  createOneshotReturnReceipt,
  generatePqDeviceIdentity,
  openPqEnvelope,
  sealPqEnvelope,
  toPqPublicBundle,
} from "@shared/wls-pq-envelope";
import {
  createPqV2OneshotReturnReceipt,
  generatePqV2DeviceIdentity,
  openPqV2Envelope,
  sealPqV2Envelope,
  toPqV2PublicBundle,
  verifyPqV2ReturnReceiptOffline,
  WLS_PQ_RECEIPT_V2_SCHEMA,
  type PqV2DeviceIdentity,
} from "@shared/wls-pq-envelope-v2";
import { deviceIdentityV2, wrapPrivateVaultRecordKeyForRecipientV2 } from "@shared/wave-vault-pq-v2";

// The verifier artifact has its own React copy; render it with this renderer's React.
vi.mock("../../../wls-verifier/node_modules/react/index.js", async () => await import("react"));

// Loaded by path so the root type check does not traverse the separately
// type-checked verifier artifact.
const verifierComponent = new URL("../../../wls-verifier/src/RelayProofCheck.tsx", import.meta.url).pathname;
const { RelayProofCheck } = (await import(/* @vite-ignore */ verifierComponent)) as {
  RelayProofCheck: ComponentType;
};

const PASSPHRASE = "correct horse battery staple";
const PLAINTEXT = JSON.stringify({ note: "version 2 relay proof check", amountSats: "21" });
const MEMO_PLAINTEXT = JSON.stringify({ note: "version 2 payment memo", invoice: "inv-1912" });
const TAMPERED_TIME = "2020-01-01T00:00:00.000Z";
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

interface Fixtures {
  v1: { envelope: object; receipt: object; bundle: object };
  v2: { envelope: object; receipt: object; bundle: object; vaultWrap: object; identity: PqV2DeviceIdentity };
  /** A signed WLS_SELF_CUSTODIAL_TX/2 intent carrying a one-shot WLS_PQ_ENVELOPE/2 payment memo. */
  txV2: { intent: { pqEnvelope: { envelopeId: string } } & Record<string, unknown> };
  recipient: PairedDeviceIdentity;
  recipientBackup: string;
  otherBackup: string;
}
let fx: Fixtures;

const networkCalls: string[] = [];
const blocked = (kind: string) => (...args: unknown[]) => {
  networkCalls.push(`${kind} ${String(args[0])}`);
  throw new Error(`Network call attempted: ${kind}`);
};

beforeAll(async () => {
  // Version 1 objects.
  const alice1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(41) });
  const bob1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(42) });
  const env1 = await sealPqEnvelope({ plaintext: PLAINTEXT, recipient: toPqPublicBundle(bob1) }, alice1);
  const receipt1 = await createOneshotReturnReceipt(bob1, await openPqEnvelope(clone(env1), bob1));

  // Version 2 objects. The recipient is a real device key so it can be backed up.
  const recipient = await ensureDeviceKemIdentity(await generateDeviceIdentity());
  const recipientV2 = await deviceIdentityV2(recipient);
  const recipientBundle2 = toPqV2PublicBundle(recipientV2);
  const sender2 = await generatePqV2DeviceIdentity();
  const env2 = await sealPqV2Envelope({ plaintext: PLAINTEXT, recipient: recipientBundle2, memoTag: "v2-check" }, sender2);
  const receipt2 = await createPqV2OneshotReturnReceipt(recipientV2, await openPqV2Envelope(clone(env2), recipientV2));

  const owner = await ensureDeviceKemIdentity(await generateDeviceIdentity());
  const record = await sealPrivateVaultRecord({ payload: "locked note" }, owner);
  const vaultWrap = await wrapPrivateVaultRecordKeyForRecipientV2(record, owner, recipientBundle2);

  // A payment memo: the paying device seals a one-shot v2 memo to the recipient and
  // signs a /2 intent carrying it.
  const payer = await ensureDeviceKemIdentity(await generateDeviceIdentity());
  const memo = await sealPqV2Envelope(
    { plaintext: MEMO_PLAINTEXT, recipient: recipientBundle2, coordinate: { dir: "+k" }, memoTag: "pay-memo" },
    await deviceIdentityV2(payer),
  );
  const intent = await signSelfCustodialTx(
    { kind: "transfer_intent", toAddress: recipient.address, amountSats: "21", nonce: 7, pqEnvelope: memo },
    payer,
  );

  const other = await ensureDeviceKemIdentity(await generateDeviceIdentity());
  fx = {
    txV2: { intent: clone(intent) as unknown as Fixtures["txV2"]["intent"] },
    v1: { envelope: clone(env1), receipt: clone(receipt1), bundle: clone(toPqPublicBundle(bob1)) },
    v2: { envelope: clone(env2), receipt: clone(receipt2), bundle: clone(recipientBundle2), vaultWrap: clone(vaultWrap), identity: clone(sender2) },
    recipient,
    recipientBackup: JSON.stringify(await encryptDeviceKeyBackup(recipient, PASSPHRASE)),
    otherBackup: JSON.stringify(await encryptDeviceKeyBackup(other, PASSPHRASE)),
  };
}, 120_000);

beforeEach(() => {
  networkCalls.length = 0;
  vi.stubGlobal("fetch", vi.fn(blocked("fetch")));
  vi.stubGlobal("XMLHttpRequest", vi.fn(blocked("XMLHttpRequest")));
  vi.stubGlobal("WebSocket", vi.fn(blocked("WebSocket")));
  vi.stubGlobal("EventSource", vi.fn(blocked("EventSource")));
  if (typeof navigator !== "undefined") {
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: vi.fn(blocked("sendBeacon")) });
  }
});

afterEach(() => {
  cleanup();
  // Every check in this file must stay strictly offline.
  expect(networkCalls).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  if (typeof navigator !== "undefined") delete (navigator as { sendBeacon?: unknown }).sendBeacon;
});

async function pasteAndVerify(value: unknown) {
  render(<RelayProofCheck />);
  fireEvent.change(screen.getByTestId("textarea-relay-proof-json"), { target: { value: JSON.stringify(value) } });
  fireEvent.click(screen.getByTestId("button-verify-relay-proof"));
  await waitFor(() => expect(screen.getByTestId("button-verify-relay-proof")).toHaveTextContent("Verify offline"), { timeout: 20_000 });
}

function pickFile(testId: string, file: File) {
  fireEvent.change(screen.getByTestId(testId), { target: { files: [file] } });
}

function jsonFile(name: string, value: unknown) {
  return new File([typeof value === "string" ? value : JSON.stringify(value)], name, { type: "application/json" });
}

/** A file whose reported size exceeds `limit`; its real (valid) content must never be read. */
function oversizedFile(name: string, value: unknown, limit: number) {
  const file = jsonFile(name, value);
  Object.defineProperty(file, "size", { configurable: true, value: limit + 1 });
  const text = vi.spyOn(file, "text");
  return { file, text };
}

function expectPass(testId: string, heading: string) {
  const result = screen.getByTestId(testId);
  expect(result).toHaveTextContent(heading);
  expect(screen.queryByTestId("result-relay-proof-error")).toBeNull();
  return result;
}

function expectFail() {
  expect(screen.getByTestId("result-relay-proof-error")).toHaveTextContent(/^Verification failed: .+/);
  for (const id of ["result-pq-envelope-valid", "result-pq-receipt-valid", "result-pq-bundle-valid", "result-vault-key-wrap-v2-valid"]) {
    expect(screen.queryByTestId(id)).toBeNull();
  }
  expect(screen.queryByTestId("section-local-pq-decrypt")).toBeNull();
}

describe("independent verifier relay proof check — version 1 and version 2", () => {
  it("passes a version 1 envelope and shows version 1", async () => {
    await pasteAndVerify(fx.v1.envelope);
    expectPass("result-pq-envelope-valid", "PASS · Valid WLS_PQ_ENVELOPE/1 Outer Signature");
    expect(screen.getByTestId("text-pq-envelope-version")).toHaveTextContent("version 1 · ML-KEM-768");
  });

  it("passes a version 2 envelope and shows version 2 X-Wing", async () => {
    await pasteAndVerify(fx.v2.envelope);
    expectPass("result-pq-envelope-valid", "PASS · Valid WLS_PQ_ENVELOPE/2 Outer Signature");
    expect(screen.getByTestId("text-pq-envelope-version")).toHaveTextContent(/^version 2 · X-Wing \(ML-KEM-768 \+ X25519, draft-connolly-cfrg-xwing-kem-09\)$/);
    expect(screen.getByTestId("section-local-pq-decrypt")).toBeInTheDocument();
  });

  it("passes version 1 and version 2 receipts with the right version", async () => {
    await pasteAndVerify(fx.v1.receipt);
    expectPass("result-pq-receipt-valid", "PASS · Valid WLS_PQ_RECEIPT/1 Signed Return");
    cleanup();
    await pasteAndVerify(fx.v2.receipt);
    expectPass("result-pq-receipt-valid", "PASS · Valid WLS_PQ_RECEIPT/2 Signed Return");
  });

  it("passes version 1 and version 2 public bundles with the right key label", async () => {
    await pasteAndVerify(fx.v1.bundle);
    const one = expectPass("result-pq-bundle-valid", "PASS · Valid WLS_PQ_DEVICE_BUNDLE/1 Paired ML-DSA-65 + ML-KEM-768");
    expect(one).toHaveTextContent("ML-KEM-768 Key ID");
    cleanup();
    await pasteAndVerify(fx.v2.bundle);
    const two = expectPass("result-pq-bundle-valid", "PASS · Valid WLS_PQ_DEVICE_BUNDLE/2 Paired ML-DSA-65 + X-Wing");
    expect(two).toHaveTextContent("X-Wing Key ID");
  });

  it("passes a version 2 Wave Vault key wrap", async () => {
    await pasteAndVerify(fx.v2.vaultWrap);
    expectPass("result-vault-key-wrap-v2-valid", "PASS · Valid WLS_PQ_VAULT_KEY_WRAP/2 Owner Signature");
  });

  const tamperCases: [string, () => object][] = [
    ["envelope/1", () => ({ ...clone(fx.v1.envelope), createdAt: TAMPERED_TIME })],
    ["envelope/2", () => ({ ...clone(fx.v2.envelope), createdAt: TAMPERED_TIME })],
    ["receipt/1", () => ({ ...clone(fx.v1.receipt), receivedAt: TAMPERED_TIME })],
    ["receipt/2", () => ({ ...clone(fx.v2.receipt), receivedAt: TAMPERED_TIME })],
    ["bundle/1", () => ({ ...clone(fx.v1.bundle), createdAt: TAMPERED_TIME })],
    ["bundle/2", () => ({ ...clone(fx.v2.bundle), createdAt: TAMPERED_TIME })],
    ["vault key wrap/2", () => ({ ...clone(fx.v2.vaultWrap), createdAt: TAMPERED_TIME })],
  ];
  it.each(tamperCases)("fails a tampered %s", async (_label, make) => {
    await pasteAndVerify(make());
    expectFail();
  });

  it("fails a version 2 envelope whose signature was replaced by the version 1 signature", async () => {
    const forged = { ...clone(fx.v2.envelope), signature: (fx.v1.envelope as { signature: string }).signature };
    await pasteAndVerify(forged);
    expectFail();
  });

  it("opens a version 2 one-shot envelope with a key backup and signs a RECEIPT/2", async () => {
    let downloaded: Blob | null = null;
    vi.spyOn(URL, "createObjectURL").mockImplementation((b: Blob | MediaSource) => { downloaded = b as Blob; return "blob:local"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await pasteAndVerify(fx.v2.envelope);
    fireEvent.click(screen.getByTestId("button-toggle-local-decrypt"));
    fireEvent.change(screen.getByTestId("textarea-local-decrypt-backup"), { target: { value: fx.recipientBackup } });
    fireEvent.change(screen.getByTestId("input-local-decrypt-passphrase"), { target: { value: PASSPHRASE } });
    fireEvent.click(screen.getByTestId("button-run-local-decrypt-and-receipt"));

    const opened = await screen.findByTestId("result-local-decrypt-plaintext", undefined, { timeout: 60_000 });
    expect(opened).toHaveTextContent("DECRYPTED LOCALLY");
    expect(within(opened).getByText(PLAINTEXT)).toBeInTheDocument();
    expect(opened).toHaveTextContent("tag: v2-check");

    const receiptPanel = await screen.findByTestId("result-local-generated-receipt", undefined, { timeout: 60_000 });
    // The passphrase is cleared from memory after decrypting and signing.
    await waitFor(() => expect(screen.getByTestId("input-local-decrypt-passphrase")).toHaveValue(""));
    const envelopeId = (fx.v2.envelope as { envelopeId: string }).envelopeId;
    expect(receiptPanel).toHaveTextContent(`ackedEnvelopeId: ${envelopeId}`);

    fireEvent.click(within(receiptPanel).getByRole("button", { name: /Download -k Receipt/ }));
    expect(downloaded).not.toBeNull();
    const receipt = JSON.parse(await (downloaded as unknown as Blob).text());
    expect(receipt.schema).toBe(WLS_PQ_RECEIPT_V2_SCHEMA);
    expect(receipt.ackedEnvelopeId).toBe(envelopeId);
    expect(receipt.fromAddress).toBe(fx.recipient.address);
    await expect(verifyPqV2ReturnReceiptOffline(receipt)).resolves.toMatchObject({ version: 2, ackedEnvelopeId: envelopeId });
    expect(JSON.stringify(receipt)).not.toMatch(/secretKey|kemSecretKey/);

    // The generated receipt passes when pasted back into the verifier.
    cleanup();
    await pasteAndVerify(receipt);
    expectPass("result-pq-receipt-valid", "PASS · Valid WLS_PQ_RECEIPT/2 Signed Return");
  }, 90_000);

  describe("refuses and wipes pasted version 2 private key material", () => {
    const secretCases: [string, () => object][] = [
      ["a full version 2 device identity", () => clone(fx.v2.identity)],
      ["a version 2 bundle with its X-Wing secret added", () => ({ ...clone(fx.v2.bundle), kemSecretKey: fx.v2.identity.kemSecretKey })],
      ["a version 2 bundle with its signing secret added", () => ({ ...clone(fx.v2.bundle), secretKey: fx.v2.identity.secretKey })],
    ];
    it.each(secretCases)("%s", async (_label, make) => {
      const pasted = make();
      // The X-Wing secret really is base64url, not hex, so the hex-only check would miss it.
      expect(fx.v2.identity.kemSecretKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
      await pasteAndVerify(pasted);
      const error = screen.getByTestId("result-relay-proof-error");
      expect(error).toHaveTextContent(/Verification failed: .*raw private key.*Never paste private keys/);
      expect(screen.getByTestId("textarea-relay-proof-json")).toHaveValue("");
      for (const secret of [fx.v2.identity.kemSecretKey, fx.v2.identity.secretKey]) {
        expect(document.body.textContent ?? "").not.toContain(secret);
      }
      for (const id of ["result-pq-envelope-valid", "result-pq-receipt-valid", "result-pq-bundle-valid", "result-vault-key-wrap-v2-valid"]) {
        expect(screen.queryByTestId(id)).toBeNull();
      }
    });

    it("still accepts ordinary public version 2 objects without a warning", () => {
      for (const obj of [fx.v2.bundle, fx.v2.envelope, fx.v2.receipt, fx.v2.vaultWrap, toPqV2PublicBundle(fx.v2.identity)]) {
        expect(detectAccidentalSecretMaterial(JSON.stringify(obj))).toBeNull();
        expect(detectAccidentalSecretMaterial(JSON.stringify(obj, null, 2))).toBeNull();
      }
    });
  });

  it("fails closed when the key backup belongs to a different device", async () => {
    await pasteAndVerify(fx.v2.envelope);
    fireEvent.click(screen.getByTestId("button-toggle-local-decrypt"));
    fireEvent.change(screen.getByTestId("textarea-local-decrypt-backup"), { target: { value: fx.otherBackup } });
    fireEvent.change(screen.getByTestId("input-local-decrypt-passphrase"), { target: { value: PASSPHRASE } });
    fireEvent.click(screen.getByTestId("button-run-local-decrypt-and-receipt"));

    const panel = screen.getByTestId("section-local-pq-decrypt");
    await waitFor(() => expect(within(panel).getByRole("alert")).toHaveTextContent(/.+/), { timeout: 60_000 });
    expect(screen.queryByTestId("result-local-decrypt-plaintext")).toBeNull();
    expect(screen.queryByTestId("result-local-generated-receipt")).toBeNull();
    expect(panel).not.toHaveTextContent(PLAINTEXT);
  }, 90_000);

  it("fails closed with the right backup but the wrong passphrase", async () => {
    await pasteAndVerify(fx.v2.envelope);
    fireEvent.click(screen.getByTestId("button-toggle-local-decrypt"));
    fireEvent.change(screen.getByTestId("textarea-local-decrypt-backup"), { target: { value: fx.recipientBackup } });
    fireEvent.change(screen.getByTestId("input-local-decrypt-passphrase"), { target: { value: "not the passphrase" } });
    fireEvent.click(screen.getByTestId("button-run-local-decrypt"));

    const panel = screen.getByTestId("section-local-pq-decrypt");
    await waitFor(() => expect(within(panel).getByRole("alert")).toHaveTextContent(/.+/), { timeout: 60_000 });
    expect(screen.queryByTestId("result-local-decrypt-plaintext")).toBeNull();
  }, 90_000);
});

describe("independent verifier relay proof check — files loaded with the pickers", () => {
  const MIB = 1024 * 1024;

  it("verifies a version 2 envelope loaded as a file exactly like a pasted one", async () => {
    render(<RelayProofCheck />);
    pickFile("input-relay-proof-file", jsonFile("envelope.json", fx.v2.envelope));
    await screen.findByTestId("result-pq-envelope-valid", undefined, { timeout: 20_000 });
    expectPass("result-pq-envelope-valid", "PASS · Valid WLS_PQ_ENVELOPE/2 Outer Signature");
    expect(screen.getByTestId("text-pq-envelope-version")).toHaveTextContent(/^version 2 · X-Wing/);
    expect(screen.getByTestId("textarea-relay-proof-json")).toHaveValue(JSON.stringify(fx.v2.envelope));
    expect(screen.getByTestId("section-local-pq-decrypt")).toBeInTheDocument();
  });

  it("fails a tampered version 2 envelope loaded as a file", async () => {
    render(<RelayProofCheck />);
    pickFile("input-relay-proof-file", jsonFile("envelope.json", { ...clone(fx.v2.envelope), createdAt: TAMPERED_TIME }));
    await screen.findByTestId("result-relay-proof-error", undefined, { timeout: 20_000 });
    expectFail();
  });

  it("opens a file-loaded version 2 envelope with a file-loaded key backup and signs a RECEIPT/2", async () => {
    let downloaded: Blob | null = null;
    vi.spyOn(URL, "createObjectURL").mockImplementation((b: Blob | MediaSource) => { downloaded = b as Blob; return "blob:local"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<RelayProofCheck />);
    pickFile("input-relay-proof-file", jsonFile("envelope.json", fx.v2.envelope));
    await screen.findByTestId("result-pq-envelope-valid", undefined, { timeout: 20_000 });
    fireEvent.click(screen.getByTestId("button-toggle-local-decrypt"));
    pickFile("input-local-decrypt-key-file", jsonFile("device.wlskey.json", fx.recipientBackup));
    await waitFor(() => expect(screen.getByTestId("textarea-local-decrypt-backup")).toHaveValue(fx.recipientBackup));
    expect(screen.getByText("Backup loaded in memory")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-local-decrypt-passphrase"), { target: { value: PASSPHRASE } });
    fireEvent.click(screen.getByTestId("button-run-local-decrypt-and-receipt"));

    const opened = await screen.findByTestId("result-local-decrypt-plaintext", undefined, { timeout: 60_000 });
    expect(within(opened).getByText(PLAINTEXT)).toBeInTheDocument();
    const receiptPanel = await screen.findByTestId("result-local-generated-receipt", undefined, { timeout: 60_000 });
    const envelopeId = (fx.v2.envelope as { envelopeId: string }).envelopeId;
    expect(receiptPanel).toHaveTextContent(`ackedEnvelopeId: ${envelopeId}`);

    fireEvent.click(within(receiptPanel).getByRole("button", { name: /Download -k Receipt/ }));
    expect(downloaded).not.toBeNull();
    const receipt = JSON.parse(await (downloaded as unknown as Blob).text());
    expect(receipt.schema).toBe(WLS_PQ_RECEIPT_V2_SCHEMA);
    expect(receipt.fromAddress).toBe(fx.recipient.address);
    await expect(verifyPqV2ReturnReceiptOffline(receipt)).resolves.toMatchObject({ version: 2, ackedEnvelopeId: envelopeId });

    // The generated receipt also passes when loaded back as a file.
    cleanup();
    render(<RelayProofCheck />);
    pickFile("input-relay-proof-file", jsonFile("receipt.json", receipt));
    await screen.findByTestId("result-pq-receipt-valid", undefined, { timeout: 20_000 });
    expectPass("result-pq-receipt-valid", "PASS · Valid WLS_PQ_RECEIPT/2 Signed Return");
  }, 90_000);

  it("rejects a proof file over 8 MiB without reading or verifying it", async () => {
    render(<RelayProofCheck />);
    const { file, text } = oversizedFile("big.json", fx.v2.envelope, 8 * MIB);
    pickFile("input-relay-proof-file", file);
    const err = await screen.findByTestId("result-relay-proof-error");
    expect(err).toHaveTextContent("Verification failed: File exceeds the 8 MiB local verification limit.");
    expect(text).not.toHaveBeenCalled();
    expect(screen.getByTestId("textarea-relay-proof-json")).toHaveValue("");
    expect(screen.getByTestId("button-verify-relay-proof")).toBeDisabled();
    for (const id of ["result-pq-envelope-valid", "result-pq-receipt-valid", "result-pq-bundle-valid", "result-vault-key-wrap-v2-valid", "section-local-pq-decrypt"]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
  });

  it("accepts a proof file of exactly 8 MiB as within the limit", async () => {
    render(<RelayProofCheck />);
    const file = jsonFile("edge.json", fx.v2.envelope);
    Object.defineProperty(file, "size", { configurable: true, value: 8 * MIB });
    pickFile("input-relay-proof-file", file);
    await screen.findByTestId("result-pq-envelope-valid", undefined, { timeout: 20_000 });
    expect(screen.queryByTestId("result-relay-proof-error")).toBeNull();
  });

  it("rejects a key backup file over 1 MiB without reading it or decrypting", async () => {
    render(<RelayProofCheck />);
    pickFile("input-relay-proof-file", jsonFile("envelope.json", fx.v2.envelope));
    await screen.findByTestId("result-pq-envelope-valid", undefined, { timeout: 20_000 });
    fireEvent.click(screen.getByTestId("button-toggle-local-decrypt"));
    const { file, text } = oversizedFile("big.wlskey.json", fx.recipientBackup, MIB);
    pickFile("input-local-decrypt-key-file", file);

    const panel = screen.getByTestId("section-local-pq-decrypt");
    await waitFor(() => expect(within(panel).getByRole("alert")).toHaveTextContent("Key backup file should be under 1 MiB."));
    expect(text).not.toHaveBeenCalled();
    expect(screen.getByTestId("textarea-local-decrypt-backup")).toHaveValue("");
    expect(screen.queryByText("Backup loaded in memory")).toBeNull();
    fireEvent.change(screen.getByTestId("input-local-decrypt-passphrase"), { target: { value: PASSPHRASE } });
    expect(screen.getByTestId("button-run-local-decrypt-and-receipt")).toBeDisabled();
    expect(screen.queryByTestId("result-local-decrypt-plaintext")).toBeNull();
    expect(screen.queryByTestId("result-local-generated-receipt")).toBeNull();
    // The envelope check itself is untouched by the rejected backup.
    expectPass("result-pq-envelope-valid", "PASS · Valid WLS_PQ_ENVELOPE/2 Outer Signature");
  });

  describe("a version 2 payment memo on a WLS_SELF_CUSTODIAL_TX/2 intent", () => {
    it("opens a file-loaded payment memo with a file-loaded key backup and signs a RECEIPT/2", async () => {
      let downloaded: Blob | null = null;
      vi.spyOn(URL, "createObjectURL").mockImplementation((b: Blob | MediaSource) => { downloaded = b as Blob; return "blob:local"; });
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

      const intent = fx.txV2.intent;
      const envelopeId = intent.pqEnvelope.envelopeId;
      expect(intent.schema).toBe(SELF_CUSTODIAL_TX_V2_SCHEMA);
      expect(JSON.stringify(intent)).not.toContain("inv-1912");

      render(<RelayProofCheck />);
      pickFile("input-relay-proof-file", jsonFile("payment-intent.json", intent));
      const txPanel = await screen.findByTestId("result-relay-tx-valid", undefined, { timeout: 20_000 });
      expect(screen.queryByTestId("result-relay-proof-error")).toBeNull();
      expect(screen.getByTestId("text-relay-tx-schema")).toHaveTextContent(SELF_CUSTODIAL_TX_V2_SCHEMA);
      expect(txPanel).toHaveTextContent(`VERIFIED OPAQUE · WLS_PQ_ENVELOPE/2`);
      expect(txPanel).toHaveTextContent(`envelopeId ${envelopeId}`);
      expect(screen.getByTestId("textarea-relay-proof-json")).toHaveValue(JSON.stringify(intent));

      fireEvent.click(screen.getByTestId("button-toggle-local-decrypt"));
      pickFile("input-local-decrypt-key-file", jsonFile("device.wlskey.json", fx.recipientBackup));
      await waitFor(() => expect(screen.getByTestId("textarea-local-decrypt-backup")).toHaveValue(fx.recipientBackup));
      fireEvent.change(screen.getByTestId("input-local-decrypt-passphrase"), { target: { value: PASSPHRASE } });
      fireEvent.click(screen.getByTestId("button-run-local-decrypt-and-receipt"));

      const opened = await screen.findByTestId("result-local-decrypt-plaintext", undefined, { timeout: 60_000 });
      expect(within(opened).getByText(MEMO_PLAINTEXT)).toBeInTheDocument();
      expect(opened).toHaveTextContent("tag: pay-memo");
      const receiptPanel = await screen.findByTestId("result-local-generated-receipt", undefined, { timeout: 60_000 });
      await waitFor(() => expect(screen.getByTestId("input-local-decrypt-passphrase")).toHaveValue(""));
      expect(receiptPanel).toHaveTextContent(`ackedEnvelopeId: ${envelopeId}`);

      fireEvent.click(within(receiptPanel).getByRole("button", { name: /Download -k Receipt/ }));
      expect(downloaded).not.toBeNull();
      const receipt = JSON.parse(await (downloaded as unknown as Blob).text());
      expect(receipt.schema).toBe(WLS_PQ_RECEIPT_V2_SCHEMA);
      expect(receipt.ackedEnvelopeId).toBe(envelopeId);
      expect(receipt.fromAddress).toBe(fx.recipient.address);
      expect(receipt.toAddress).toBe(intent.fromAddress);
      await expect(verifyPqV2ReturnReceiptOffline(receipt)).resolves.toMatchObject({ version: 2, ackedEnvelopeId: envelopeId });
      expect(JSON.stringify(receipt)).not.toMatch(/secretKey|kemSecretKey/);

      // The generated receipt also passes when loaded back as a file.
      cleanup();
      render(<RelayProofCheck />);
      pickFile("input-relay-proof-file", jsonFile("receipt.json", receipt));
      await screen.findByTestId("result-pq-receipt-valid", undefined, { timeout: 20_000 });
      expectPass("result-pq-receipt-valid", "PASS · Valid WLS_PQ_RECEIPT/2 Signed Return");
    }, 90_000);

    const intentTamperCases: [string, () => object][] = [
      ["amount", () => ({ ...clone(fx.txV2.intent), amountSats: "2100" })],
      ["memo createdAt", () => {
        const t = clone(fx.txV2.intent);
        return { ...t, pqEnvelope: { ...t.pqEnvelope, createdAt: TAMPERED_TIME } };
      }],
    ];
    it.each(intentTamperCases)("fails a file-loaded intent with a tampered %s and offers no decryption", async (_label, make) => {
      render(<RelayProofCheck />);
      pickFile("input-relay-proof-file", jsonFile("payment-intent.json", make()));
      await screen.findByTestId("result-relay-proof-error", undefined, { timeout: 20_000 });
      expectFail();
      expect(screen.queryByTestId("result-relay-tx-valid")).toBeNull();
      expect(screen.queryByTestId("button-toggle-local-decrypt")).toBeNull();
      expect(screen.queryByTestId("input-local-decrypt-key-file")).toBeNull();
    });
  });
});

describe("independent verifier relay proof check — empty and non-JSON files", () => {
  const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0xff, 0xfe, 0x00, 0x01]);
  const proofCases: [string, () => File, RegExp][] = [
    ["an empty file", () => new File([], "empty.json", { type: "application/json" }), /Verification failed: The file or text is empty\./],
    ["a non-JSON text file", () => new File(["WLSPROOF v1\nnot json at all"], "proof.wlsproof", { type: "text/plain" }), /Verification failed: This is not valid JSON\./],
    ["a binary image file", () => new File([PNG_BYTES], "photo.png", { type: "image/png" }), /Verification failed: This is not valid JSON\./],
  ];

  it.each(proofCases)("shows a clear error for %s picked as a proof and stays usable", async (_label, make, message) => {
    render(<RelayProofCheck />);
    pickFile("input-relay-proof-file", make());
    const err = await screen.findByTestId("result-relay-proof-error", undefined, { timeout: 20_000 });
    expect(err).toHaveTextContent(message);
    expect(err).not.toHaveTextContent(/Unexpected|SyntaxError|JSON\.parse/);
    expectFail();
    const verify = screen.getByTestId("button-verify-relay-proof");
    expect(verify).toHaveTextContent("Verify offline");
    expect(screen.queryByText(/PASS ·/)).toBeNull();

    // The page is not stuck: a valid envelope pasted afterwards verifies normally.
    fireEvent.change(screen.getByTestId("textarea-relay-proof-json"), { target: { value: JSON.stringify(fx.v2.envelope) } });
    expect(verify).toBeEnabled();
    fireEvent.click(verify);
    await screen.findByTestId("result-pq-envelope-valid", undefined, { timeout: 20_000 });
    expectPass("result-pq-envelope-valid", "PASS · Valid WLS_PQ_ENVELOPE/2 Outer Signature");
  });

  async function openDecryptPanel() {
    render(<RelayProofCheck />);
    pickFile("input-relay-proof-file", jsonFile("envelope.json", fx.v2.envelope));
    await screen.findByTestId("result-pq-envelope-valid", undefined, { timeout: 20_000 });
    fireEvent.click(screen.getByTestId("button-toggle-local-decrypt"));
    return screen.getByTestId("section-local-pq-decrypt");
  }

  function expectNoDecryption(panel: HTMLElement) {
    expect(screen.queryByTestId("result-local-decrypt-plaintext")).toBeNull();
    expect(screen.queryByTestId("result-local-generated-receipt")).toBeNull();
    expect(panel).not.toHaveTextContent(PLAINTEXT);
    expect(panel).not.toHaveTextContent("DECRYPTED LOCALLY");
  }

  it("shows a clear error for an empty key backup file and keeps the decrypt buttons from running", async () => {
    const panel = await openDecryptPanel();
    pickFile("input-local-decrypt-key-file", new File([], "device.wlskey.json", { type: "application/json" }));
    await waitFor(() => expect(within(panel).getByRole("alert")).toHaveTextContent("The selected key backup file is empty."));
    expect(screen.getByTestId("textarea-local-decrypt-backup")).toHaveValue("");
    expect(screen.queryByText("Backup loaded in memory")).toBeNull();
    fireEvent.change(screen.getByTestId("input-local-decrypt-passphrase"), { target: { value: PASSPHRASE } });
    expect(screen.getByTestId("button-run-local-decrypt")).toBeDisabled();
    expectNoDecryption(panel);
    expectPass("result-pq-envelope-valid", "PASS · Valid WLS_PQ_ENVELOPE/2 Outer Signature");
  });

  const backupCases: [string, () => File][] = [
    ["a non-JSON text key backup", () => new File(["-----BEGIN KEY-----\nnot json\n"], "device.wlskey.json", { type: "text/plain" })],
    ["a binary key backup", () => new File([PNG_BYTES], "device.wlskey.json", { type: "application/octet-stream" })],
  ];
  it.each(backupCases)("shows a clear error for %s and never decrypts", async (_label, make) => {
    const panel = await openDecryptPanel();
    pickFile("input-local-decrypt-key-file", make());
    await waitFor(() => expect(screen.getByText("Backup loaded in memory")).toBeInTheDocument());
    fireEvent.change(screen.getByTestId("input-local-decrypt-passphrase"), { target: { value: PASSPHRASE } });
    const run = screen.getByTestId("button-run-local-decrypt");
    expect(run).toBeEnabled();
    fireEvent.click(run);

    await waitFor(() => expect(within(panel).getByRole("alert")).toHaveTextContent("The key backup is not valid JSON."));
    expect(within(panel).getByRole("alert")).not.toHaveTextContent(/Unexpected|SyntaxError/);
    expect(run).toHaveTextContent("Decrypt locally");
    expect(run).toBeEnabled();
    expectNoDecryption(panel);
    expectPass("result-pq-envelope-valid", "PASS · Valid WLS_PQ_ENVELOPE/2 Outer Signature");
  });
});
