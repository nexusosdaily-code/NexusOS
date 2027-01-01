import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { checkNostrLinkProof } from "./nostr-link-proof";

const key = generateSecretKey();
const proof = (content: string) => finalizeEvent({
  kind: 27235, created_at: Math.floor(Date.now() / 1000),
  tags: [["u", "https://wnsp.io"], ["method", "POST"]], content,
}, key);

describe("linking a Nostr key", () => {
  it("accepts a signature naming this account, once", () => {
    const event = proof("NexusOS link aroha");
    expect(checkNostrLinkProof(event, "aroha")).toMatchObject({ pubkey: getPublicKey(key) });
    expect(checkNostrLinkProof(event, "aroha")).toHaveProperty("error");
  });

  it("refuses a bare npub, another account's signature and an altered event", () => {
    expect(checkNostrLinkProof(undefined, "aroha")).toHaveProperty("error");
    expect(checkNostrLinkProof(proof("NexusOS link someone-else"), "aroha")).toHaveProperty("error");
    // As received over the network: JSON drops the library's cached "already verified" mark.
    expect(checkNostrLinkProof(JSON.parse(JSON.stringify({ ...proof("NexusOS Login"), content: "NexusOS link aroha" })), "aroha")).toHaveProperty("error");
  });
});
