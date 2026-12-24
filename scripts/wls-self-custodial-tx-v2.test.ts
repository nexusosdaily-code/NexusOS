import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import {
  SELF_CUSTODIAL_TX_SCHEMA,
  SELF_CUSTODIAL_TX_V2_SCHEMA,
  RELAY_GENESIS_PREV_HASH,
  signSelfCustodialTx,
  verifySelfCustodialTx,
  verifyRelayBlock,
  type SignedSelfCustodialTx,
} from "../shared/wls-self-custodial-tx";
import { generatePqDeviceIdentity, sealPqEnvelope, toPqPublicBundle } from "../shared/wls-pq-envelope";
import { deviceIdentityV2 } from "../shared/wave-vault-pq-v2";
import {
  generatePqV2DeviceIdentity,
  openPqV2Envelope,
  sealPqV2Envelope,
  toPqV2PublicBundle,
} from "../shared/wls-pq-envelope-v2";
import {
  TX_V2_VECTORS_FORMAT,
  TX_V2_VECTORS_NOW_MS,
  TX_V2_VECTORS_PATH,
  generateSelfCustodialTxV2Vectors,
  serializeSelfCustodialTxV2Vectors,
} from "./wls-self-custodial-tx-v2-vectors";
// @ts-ignore — standalone ESM relay module
import { createCommunityRelay, verifyEnvelopeLocal } from "../scripts/wls-community-relay/relay.mjs";

const SPEC_PATH = new URL("../docs/wls-self-custodial-tx-v2-spec.md", import.meta.url);
const committed = JSON.parse(readFileSync(TX_V2_VECTORS_PATH, "utf8"));
const vectorV2: SignedSelfCustodialTx = committed.v2.transaction;
const vectorV1: SignedSelfCustodialTx = committed.v1.transaction;

const openServers: Array<{ close: () => void }> = [];
afterEach(() => {
  while (openServers.length) {
    try {
      openServers.pop()?.close();
    } catch {
      // ignore
    }
  }
});

async function listenRelay(relay: ReturnType<typeof createCommunityRelay>): Promise<string> {
  await new Promise<void>((resolve) => relay.server.listen(0, "127.0.0.1", () => resolve()));
  openServers.push(relay.server);
  const addr = relay.server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

function flip(text: string): string {
  return (text.startsWith("A") ? "B" : "A") + text.slice(1);
}

async function freshPair() {
  const aliceV2 = await generatePqV2DeviceIdentity({ signingSeed: new Uint8Array(32).fill(201) });
  const bobV2 = await generatePqV2DeviceIdentity({ signingSeed: new Uint8Array(32).fill(203) });
  const aliceV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(201) });
  const bobV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(203) });
  return { aliceV2, bobV2, aliceV1, bobV1 };
}

describe("WLS_SELF_CUSTODIAL_TX/2 known-answer vectors", () => {
  it("regenerates the committed vectors byte for byte", async () => {
    expect(committed.format).toBe(TX_V2_VECTORS_FORMAT);
    const regenerated = serializeSelfCustodialTxV2Vectors(await generateSelfCustodialTxV2Vectors());
    expect(regenerated === readFileSync(TX_V2_VECTORS_PATH, "utf8"), "intent v2 vectors drifted").toBe(true);
  }, 120_000);

  it("verifies both committed intents offline in the library and the independent relay checker", async () => {
    const v2 = await verifySelfCustodialTx(vectorV2, { nowMs: TX_V2_VECTORS_NOW_MS });
    expect(v2.schema).toBe(SELF_CUSTODIAL_TX_V2_SCHEMA);
    expect(v2.pqEnvelope?.version).toBe(2);
    const v1 = await verifySelfCustodialTx(vectorV1, { nowMs: TX_V2_VECTORS_NOW_MS });
    expect(v1.schema).toBe(SELF_CUSTODIAL_TX_SCHEMA);
    expect(v1.pqEnvelope?.version).toBe(1);
    expect(verifyEnvelopeLocal(vectorV2, TX_V2_VECTORS_NOW_MS)).toMatchObject({ ok: true });
    expect(verifyEnvelopeLocal(vectorV1, TX_V2_VECTORS_NOW_MS)).toMatchObject({ ok: true });
  });

  it("documents the schema, signing labels and vector file in the specification", () => {
    const spec = readFileSync(SPEC_PATH, "utf8");
    for (const label of Object.values(committed.constants as Record<string, string>)) expect(spec).toContain(label);
    expect(spec).toContain("docs/wls-self-custodial-tx-v2-vectors.json");
  });
});

describe("WLS_SELF_CUSTODIAL_TX/2 rules", () => {
  it("keeps no-memo and version 1 memo intents on the unchanged /1 format", async () => {
    const { aliceV1, bobV1 } = await freshPair();
    const plain = await signSelfCustodialTx({ kind: "proof_anchor", toAddress: bobV1.address, nonce: 0, payloadHash: "a".repeat(64) }, aliceV1);
    expect(plain.schema).toBe(SELF_CUSTODIAL_TX_SCHEMA);
    const memo = await sealPqEnvelope({ plaintext: "v1 memo", recipient: toPqPublicBundle(bobV1), coordinate: { pol: "H", dir: "+k" } }, aliceV1);
    const withMemo = await signSelfCustodialTx({ kind: "transfer_intent", toAddress: bobV1.address, amountSats: "5", nonce: 1, pqEnvelope: memo }, aliceV1);
    expect(withMemo.schema).toBe(SELF_CUSTODIAL_TX_SCHEMA);
    expect((await verifySelfCustodialTx(withMemo)).pqEnvelope?.version).toBe(1);
  });

  it("signs a version 2 memo as /2 and lets only the recipient open it", async () => {
    const { aliceV1, aliceV2, bobV2 } = await freshPair();
    const memo = await sealPqV2Envelope({ plaintext: "v2 invoice", recipient: toPqV2PublicBundle(bobV2), coordinate: { dir: "+k" } }, aliceV2);
    const tx = await signSelfCustodialTx({ kind: "transfer_intent", toAddress: bobV2.address, amountSats: "9", nonce: 2, pqEnvelope: memo }, aliceV1);
    expect(tx.schema).toBe(SELF_CUSTODIAL_TX_V2_SCHEMA);
    expect(tx.payloadHash).toBe(memo.envelopeId);
    expect(JSON.stringify(tx)).not.toContain("v2 invoice");
    const verified = await verifySelfCustodialTx(tx);
    expect(verified.pqEnvelope?.version).toBe(2);
    expect((await openPqV2Envelope(tx.pqEnvelope as typeof memo, bobV2)).plaintext).toBe("v2 invoice");
    await expect(openPqV2Envelope(tx.pqEnvelope as typeof memo, aliceV2)).rejects.toThrow();
    // Signer panel path: both sides use the v2 identity derived from their stored device key.
    const { bobV1 } = await freshPair();
    const bobDerived = await deviceIdentityV2(bobV1);
    const aliceDerived = await deviceIdentityV2(aliceV1);
    const panelMemo = await sealPqV2Envelope({ plaintext: "panel memo", recipient: toPqV2PublicBundle(bobDerived), coordinate: { dir: "+k" } }, aliceDerived);
    const panelTx = await signSelfCustodialTx({ kind: "transfer_intent", toAddress: bobDerived.address, amountSats: "1", nonce: 5, pqEnvelope: panelMemo }, aliceV1);
    expect(panelTx.schema).toBe(SELF_CUSTODIAL_TX_V2_SCHEMA);
    expect((await openPqV2Envelope(panelTx.pqEnvelope as typeof panelMemo, await deviceIdentityV2(bobV1))).plaintext).toBe("panel memo");
  });

  it("rejects schema and memo-version mismatches, missing memos and tampering", async () => {
    const now = TX_V2_VECTORS_NOW_MS;
    const cases: Array<[string, Record<string, unknown>]> = [
      ["v2 memo relabelled /1", { ...vectorV2, schema: SELF_CUSTODIAL_TX_SCHEMA }],
      ["v1 memo relabelled /2", { ...vectorV1, schema: SELF_CUSTODIAL_TX_V2_SCHEMA }],
      ["/2 without memo", (({ pqEnvelope: _p, ...rest }) => rest)(vectorV2)],
      ["/2 carrying a v1 memo", { ...vectorV2, pqEnvelope: vectorV1.pqEnvelope }],
      ["tampered v2 ciphertext", {
        ...vectorV2,
        pqEnvelope: {
          ...vectorV2.pqEnvelope,
          hLane: { ...(vectorV2.pqEnvelope as any).hLane, ciphertext: flip((vectorV2.pqEnvelope as any).hLane.ciphertext) },
        },
      }],
      ["changed amount", { ...vectorV2, amountSats: "2101" }],
      ["non-canonical base64url signature", {
        ...vectorV2,
        pqEnvelope: { ...vectorV2.pqEnvelope, signature: `${(vectorV2.pqEnvelope as any).signature}=` },
      }],
      ["memo addressed to someone else", {
        ...vectorV2,
        pqEnvelope: { ...vectorV2.pqEnvelope, toAddress: `wls1${"0".repeat(40)}` },
      }],
    ];
    for (const [label, tx] of cases) {
      await expect(verifySelfCustodialTx(tx, { nowMs: now }), label).rejects.toThrow();
      expect(verifyEnvelopeLocal(tx, now).ok, label).toBe(false);
    }
    // Re-signing the v2 intent bytes under the v1 domain must not produce a valid /1 intent.
    const { aliceV1, bobV1, bobV2 } = await freshPair();
    const v1Memo = await sealPqEnvelope({ plaintext: "x", recipient: toPqPublicBundle(bobV1), coordinate: { pol: "H", dir: "+k" } }, aliceV1);
    await expect(
      signSelfCustodialTx({ kind: "transfer_intent", toAddress: bobV2.address, amountSats: "1", nonce: 3, pqEnvelope: { ...v1Memo, schema: "WLS_PQ_ENVELOPE/2" } as any }, aliceV1),
    ).rejects.toThrow();
  });

  it("relays admit, gossip and seal a /2 intent; the offline block check counts its memo", async () => {
    const { aliceV1, aliceV2, bobV2 } = await freshPair();
    const memo = await sealPqV2Envelope({ plaintext: "relay v2 memo", recipient: toPqV2PublicBundle(bobV2), coordinate: { wdm: 40, oam: 9, dir: "+k" } }, aliceV2);
    const tx = await signSelfCustodialTx({ kind: "transfer_intent", toAddress: bobV2.address, amountSats: "77", nonce: 4, pqEnvelope: memo }, aliceV1);

    const relayB = createCommunityRelay({ label: "v2 Relay B", allowLocalPeers: true });
    const urlB = await listenRelay(relayB);
    const relayA = createCommunityRelay({ label: "v2 Relay A", peers: [urlB], allowLocalPeers: true });
    const urlA = await listenRelay(relayA);

    const bad = await fetch(`${urlA}/mempool/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...tx, schema: SELF_CUSTODIAL_TX_SCHEMA }),
    });
    expect(bad.status).toBe(400);
    const ok = await fetch(`${urlA}/mempool/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tx),
    });
    expect(ok.status).toBe(201);

    let synced = false;
    for (let i = 0; i < 40 && !synced; i++) {
      synced = (await fetch(`${urlB}/mempool/tx/${tx.txId}`)).status === 200;
      if (!synced) await new Promise((r) => setTimeout(r, 25));
    }
    expect(synced).toBe(true);

    expect((await fetch(`${urlA}/blocks/seal`, { method: "POST" })).status).toBe(201);
    const latest = await (await fetch(`${urlA}/blocks/latest`)).json();
    const block = await verifyRelayBlock(latest.block, { expectedPreviousBlockHash: RELAY_GENESIS_PREV_HASH });
    expect(block.pqEnvelopeCount).toBe(1);
    const relayed = latest.block.transactions[0];
    expect(relayed.schema).toBe(SELF_CUSTODIAL_TX_V2_SCHEMA);
    expect((await openPqV2Envelope(relayed.pqEnvelope, bobV2)).plaintext).toBe("relay v2 memo");
  });
});
