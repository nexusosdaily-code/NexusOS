# P2P content channels, version 1 (`WLS_P2P_CONTENT_CHANNELS/1`)

Status: implemented for P2P file and note sharing (founder-approved "orthogonal lanes" direction, step 1, 2026-12-11).
Code: `shared/p2p-content-channels.ts`, `shared/p2p-pq-framing.ts`, `client/src/lib/p2p-file-transfer.ts`.
Known-answer vectors: `docs/p2p-content-channels-v1-vectors.json` (generator `scripts/p2p-content-channels-vectors.ts`).

## 1. Purpose and relation to the envelope versions

A P2P transfer session carries three kinds of content over one connection. Before this extension they were sealed with the same ratchet keys and told apart only by a label. Content channels give each kind its own sealed channel with its own key. A frame sealed for one channel cannot be opened, or accepted as valid, in another.

This is an **extension inside the envelope plaintext**. It does not change `WLS_PQ_ENVELOPE/1` (`docs/wls-pq-envelope-v1-spec.md`) or `WLS_PQ_ENVELOPE/2` (`docs/wls-pq-envelope-v2-spec.md`). Their specs, wire formats and committed vectors stay byte-for-byte unchanged. A channel-sealed frame is ordinary envelope plaintext with a new `contentType`. The extension works with either envelope version.

Naming: these are **content channels**. The envelope's V/H polarisation "lanes" are a separate, older concept and are unchanged.

## 2. The fixed list of channels

| Channel | Id | Carries | Frame labels |
|---|---|---|---|
| `file` | 1 | File pieces | `p2p:chunk:<index>` |
| `notes` | 2 | Notes from the sender, and receiver replies | `p2p:msg`, `p2p:reply` |
| `control` | 3 | Completion summary (SHA-256, Merkle) and signed return receipts | `p2p:end`, `p2p:ack`, `p2p:ack:final` |

A standalone note session uses only `notes` and `control`. The list is fixed for version 1; adding a channel needs a new version.

## 3. Advertising support and the visible fallback rule

- Up-to-date devices add `contentChannels: 1` to the signaling `offer` (sender) and `accept` (recipient). The signaling server relays the field only beside post-quantum keys and rejects any other value.
- Channels are used (**mode "agreed"**) only when the recipient saw the sender's advertisement and the sender saw the recipient's.
- Otherwise the transfer runs today's format (**mode "peer-unsupported"**). The transfer view says so: "Separate sealed channels not used: the other device has an older version". Nothing is downgraded silently.
- When agreed, the transfer view shows, for example, "Separate sealed channels: file, notes, control".

## 4. Derivation and sealing

`utf8()` is UTF-8 encoding. `JSON[...]` is `JSON.stringify` of the array, with no extra whitespace. HKDF is HKDF-SHA256.

### 4.1 Per-session channel secret

```
secret = HKDF(ikm = rootKey at epoch 0, salt = utf8(sessionId),
              info = utf8("NEXUS-WLS-P2P-CONTENT-CHANNEL/1 session-secret"), L = 32)
```

`rootKey at epoch 0` is the ratchet root key both peers hold once the envelope session is established (sender: right after `createPq*RatchetInitiator`; receiver: right after packet 0 bootstraps the session). `sessionId` is the envelope session id.

### 4.2 Channel key

```
key(epoch, channel) = HKDF(ikm = secret, salt = utf8(sessionId),
                           info = utf8(JSON["NEXUS-WLS-P2P-CONTENT-CHANNEL/1 channel-key", epoch, channel]), L = 32)
```

`epoch` is the envelope epoch the frame is sealed in. Receiver replies are outside the ratchet and use epoch `0`. Receipts use the epoch they acknowledge (`ackedEpoch`, or `0` when absent).

### 4.3 Authenticated data

```
aad = utf8(JSON["NEXUS-WLS-P2P-CONTENT-CHANNEL/1 aad", sessionId, epoch, channel, label])
```

The channel name and the frame label (for example `p2p:chunk:7`) are bound into the authenticated data. A file piece therefore cannot be moved to another index. A non-final receipt cannot be presented as the final one.

### 4.4 Frame

```
frame = version (1 byte, = 1) || channelId (1 byte) || epoch (u32 big-endian) || nonce (12 random bytes)
        || AES-256-GCM(key(epoch, channel), nonce, aad, plaintext) (ciphertext || 16-byte tag)
```

The opener always derives the key from the channel it **expects**, never from the header byte. Rewriting the header therefore cannot make a frame open on another channel. The header is used only to give a clear error ("A frame sealed for the notes channel was presented on the file channel"). For ratchet frames, the header epoch must equal the envelope's epoch.

### 4.5 Placement on the wire

- File pieces, notes, the completion summary and replies: the frame is the envelope plaintext, with envelope `contentType` = `application/vnd.wls.p2p-content-channel; v=1`. The envelope memo tag is unchanged and is checked after the channel check.
- Receipts: the signed receipt JSON is sealed in `control` and sent as `{"type":"pq-cc-ack","sealed":"<base64url frame>"}`, plus `"final": true` for the final receipt. Receipts keep their existing signatures, verification and epoch rotation.

## 5. Opening rules (fail closed)

| This device's mode | Inbound frame | Result |
|---|---|---|
| agreed | channel-sealed for the expected channel and label | accepted |
| agreed | sealed for another channel, label, epoch or session | rejected; transfer stops |
| agreed | plain envelope content, or a plain `pq-ack` | rejected ("…sent a frame outside them") |
| agreed | content marked `wls-content-channels=1` | rejected as a downgrade |
| peer-unsupported | channel-sealed content, marked content or `pq-cc-ack` | rejected as a downgrade |
| peer-unsupported | plain content | accepted (today's format) |

Every rejection is a security failure. The transfer stops with a clear message and no file or note is delivered.

## 6. Downgrade protection and its limit

In "peer-unsupported" mode an up-to-date device appends `; wls-content-channels=1` to the envelope `contentType` of every frame it seals. `contentType` is inside the encrypted, signed envelope metadata, so the signaling operator cannot see or remove it.

- **Sender's advertisement stripped:** the recipient runs "peer-unsupported" and never advertised agreement. The sender sees no agreement either and marks its frames. The recipient sees the mark and stops the transfer.
- **Recipient's advertisement stripped:** the recipient believes channels were agreed. The sender marks its frames. The recipient stops the transfer.
- **Advertisement forged on behalf of an older sender:** the recipient expects sealed frames, receives plain ones and stops.

### 6.1 Telling the sender why (stop notice)

When the recipient stops because it detected a downgrade, it sends the sender one **stop notice** before closing:

```
{"type":"pq-stop","envelope":<signed envelope>}
```

The envelope is a one-shot `WLS_PQ_ENVELOPE/1` or `/2` envelope (the transfer's version), like a receiver reply. It is outside the ratchet, signed with the recipient's device key and encrypted to the sender's published key, on H/+k, with:

- `sessionId` = the transfer's envelope session id (already authenticated by the packet that revealed the downgrade),
- `memoTag` = `p2p:stop`,
- `contentType` = `application/vnd.wls.p2p-stop; v=1`,
- plaintext exactly `{"type":"stop","reason":"content-channel-downgrade"}`.

It is never channel-sealed or marked, because the channel setting is what the devices disagree about. The recipient sends it only for a downgrade (not for any other failure) and waits at most about two seconds for it to leave before closing.

The sender accepts a notice only when content channels were in play on its side (either mode) and its session exists. It then checks the signature and sender key against the recipient's bundle, the session id, the tag, the content type and the exact plaintext. Only when every check passes does the transfer view say: "The other device stopped the transfer: it detected a sealed channel downgrade…". Otherwise:

- A notice that fails any check (forged, altered, replayed from another transfer, or from another device) is reported as that **verification failure**, never as a downgrade.
- A notice in a transfer without content channels is rejected as unexpected.
- A transfer that has already failed for its own reason, or completed with the final signed receipt, keeps that result. The notice can only explain a stop; it cannot turn a failure into a success or replace an earlier failure.

Older devices never send or receive a notice: a downgrade is only detectable when both devices run this version.

Remaining limits, stated plainly:

1. Detection happens on the **recipient**, at the first frame. A sender cannot detect a stripped recipient advertisement by itself. It learns the reason from the signed stop notice (§6.1); if the notice is lost or blocked, it sees only that the final signed receipt never arrived.
2. The protection only works when **both** devices run this version. Against a device on an older version there is nothing to downgrade, and the fallback is shown openly.
3. Whoever controls signaling can still block or disrupt a transfer. That was already true. Channels do not prevent denial of service.
4. Version 1 is a domain-separation layer. The channel secret is fixed for the session, and the epoch is mixed into each key. Forward secrecy still comes from the envelope ratchet underneath, not from the channel layer.

## 7. What content channels do not change

The relay (TURN) fallback, the SHA-256 and Merkle checks, signed return receipts, transcript confirmation and epoch rotation behave exactly as before. Content channels are not operator-inaccessible privacy. Network metadata stays visible to the signaling server and to any relay: who connects to whom, when, and roughly how much. See `docs/p2p-file-exchange.md`.
