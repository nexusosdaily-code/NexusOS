// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

/**
 * Grounded Software Development Updates Bridge & Rotating Scheduler
 * (Discord Webhook · Telegram Community Channel · Nostr)
 *
 * Publishes verified, recent and foundational NexusOS software milestones
 * grounded in live wnsp.io production content on a steady rotating schedule
 * (default: every 6 hours, 4 posts/day), plus stores ready-to-paste Reddit
 * (r/wnsptech) and Quora copies for each milestone.
 *
 * Strictly separate from legacy hardware-fundraising / token-APY campaigns,
 * which remain paused under HARDWARE_REVIEW_HOLD.
 */
import fs from "node:fs";
import path from "node:path";
import { publishToNostr } from "./nostr-service";

export const TELEGRAM_COMMUNITY_CHAT_ID = "-1002572762871"; // @troglodytememe (confirmed numeric ID)
const DISCORD_WEBHOOK_RE = /^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+(?:\?.*)?$/;
const DEFAULT_INTERVAL_HOURS = 6;
const STATE_FILE = path.resolve(process.cwd(), ".local", "dev-updates-state.json");
const TAG = "[DevUpdatesBridge]";

export interface DevUpdateDispatch {
  id: string;
  title: string;
  url: string;
  tags: readonly string[];
  discordContent: string;
  telegramHtml: string;
  nostrText: string;
  redditTitle: string;
  redditMarkdown: string;
  quoraAnswer: string;
}

export interface ChannelPublishResult {
  ok: boolean;
  id?: string;
  relays?: number;
  error?: string;
}

export interface DevUpdatePublishReport {
  dispatchId: string;
  postedAt: string;
  discord?: ChannelPublishResult;
  telegram?: ChannelPublishResult;
  nostr?: ChannelPublishResult;
}

export interface DevUpdatesPersistedState {
  nextIndex: number;
  lastPostedAt: string | null;
  history: DevUpdatePublishReport[];
}

export interface DevUpdatesSchedulerState extends DevUpdatesPersistedState {
  running: boolean;
  intervalMs: number;
  nextFireAt: string | null;
  totalDispatches: number;
  channels: { discord: boolean; telegram: boolean; nostr: boolean };
}

export function isValidDiscordWebhookUrl(raw: unknown): raw is string {
  return typeof raw === "string" && DISCORD_WEBHOOK_RE.test(raw.trim());
}

/** Plain-language post whose wording is the same on every channel. Lines must not contain HTML. */
function plainDispatch(id: string, title: string, url: string, tags: readonly string[], lines: readonly string[]): DevUpdateDispatch {
  const body = lines.join("\n");
  const text = `${title}\n\n${body}\n\n${url}\nhttps://wnsp.io`;
  return {
    id, title, url, tags,
    discordContent: `**${title}**\n\n${body}\n\n${url}\nhttps://wnsp.io`,
    telegramHtml: `<b>${title}</b>\n\n${body}\n\n${url}\nhttps://wnsp.io`,
    nostrText: `${text}\n\n${tags.map((tag) => `#${tag}`).join(" ")}`,
    redditTitle: title,
    redditMarkdown: text,
    quoraAnswer: text,
  };
}

export const DEV_UPDATE_DISPATCHES: readonly DevUpdateDispatch[] = [
  {
    id: "wls-spectral-gap-v2-hub",
    title: "Multi-Lane Wave Hub (WLS_SPECTRAL_GAP/2) & Decluttered Hub",
    url: "https://wnsp.io",
    tags: ["NexusOS", "WavelengthScript", "PostQuantum", "WebRTC", "OpenSource"],
    discordContent: [
      "**NexusOS Software Update — Multi-Lane Wave Hub (WLS_SPECTRAL_GAP/2)**",
      "",
      "We just shipped our decluttered Multi-Lane Wave Hub on **wnsp.io**:",
      "• **6 Primary Orthogonal Lanes (L0–L5):** Key Control, Direct Messaging, P2P File Sharing, Private Calls & Livestreams, Wave Vault, and Receipts.",
      "• **100+ Dedicated Lane 15 Sub-Lanes (L15.001–L15.604):** Every ecosystem tool now maps to its own 12-bit extended sub-lane with Hamming(47,41) single-bit error recovery inside a single 51-bit IEEE-754 binary64 wavelength.",
      "• **Honest boundary:** Spectral-gap lanes handle software routing and typo-resilient framing — real confidentiality and authenticity remain 100% owned by X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.",
      "",
      "Explore it at https://wnsp.io",
    ].join("\n"),
    telegramHtml: [
      "🌊 <b>NexusOS Software Update — Multi-Lane Wave Hub (WLS_SPECTRAL_GAP/2)</b>",
      "",
      "We just shipped our decluttered Multi-Lane Wave Hub on <b>wnsp.io</b>:",
      "• <b>6 Primary Orthogonal Lanes (L0–L5):</b> Key Control, Direct Messaging, P2P File Sharing, Private Calls &amp; Livestreams, Wave Vault, and Receipts.",
      "• <b>100+ Dedicated Lane 15 Sub-Lanes (L15.001–L15.604):</b> Every tool runs on its own 12-bit extended sub-lane with Hamming(47,41) single-bit error recovery.",
      "• <b>Honest boundary:</b> Software encoding &amp; routing only — real privacy stays 100% owned by X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.",
      "",
      "👉 https://wnsp.io",
      "#NexusOS #WavelengthScript #PostQuantum #WebRTC",
    ].join("\n"),
    nostrText: [
      "🌊 NexusOS Software Update — Multi-Lane Wave Hub (WLS_SPECTRAL_GAP/2) is live on wnsp.io",
      "",
      "• 6 primary orthogonal lanes (L0–L5): Key Control, Direct Messaging, P2P File Sharing, Private Calls & Livestreams, Wave Vault, Receipts.",
      "• 100+ dedicated 12-bit Lane 15 extended sub-lanes (L15.001–L15.604) with Hamming(47,41) single-bit typo recovery.",
      "• Honest boundary: software routing & framing only — encryption stays 100% X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.",
      "",
      "https://wnsp.io #NexusOS #WavelengthScript #PostQuantum #WebRTC",
    ].join("\n"),
    redditTitle: "Shipping our Multi-Lane Wave Hub (WLS_SPECTRAL_GAP/2): 6 primary orthogonal lanes + 100+ Hamming(47,41) extended sub-lanes on wnsp.io",
    redditMarkdown: [
      "We just shipped a major cleanup and lane upgrade to our Hub on **wnsp.io**:",
      "",
      "- **Removed Hub clutter:** Replaced the old floating Quick Actions wall and 9-category dropdown cards with a unified **Multi-Lane Wave Hub**.",
      "- **6 Primary Orthogonal Lanes (`L0–L5`):** Key Check & Control, Direct Messaging, P2P File Sharing, Private Calls & Livestreams, Wave Vault, and Receipts.",
      "- **100+ Dedicated Lane 15 Sub-Lanes (`L15.001`–`L15.604`):** Every ecosystem tool now maps to a unique 12-bit extended sub-lane inside our 51-bit IEEE-754 binary64 `WLS_SPECTRAL_GAP/2` frame with Hamming(47,41) single-bit error correction.",
      "- **Public Lane Invite Backlinks:** Members can share `wnsp.io/connect/<username>` and public livestream links `wnsp.io/live/<streamId>` from any website or profile without exposing private data.",
      "",
      "**Honest boundary:** `WLS_SPECTRAL_GAP/2` is a software encoding, routing, and typo-recovery layer — never an encryption cipher. Real confidentiality and authenticity remain 100% owned by X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.",
      "",
      "Live at https://wnsp.io",
    ].join("\n"),
    quoraAnswer: [
      "In NexusOS (https://wnsp.io), we organized our web platform into a Multi-Lane Wave Hub (WLS_SPECTRAL_GAP/2) where each communication and tool surface runs on its own orthogonal lane inside a 51-bit IEEE-754 binary64 coordinate space:",
      "",
      "1. Six primary top-level lanes (L0–L5) separate Key Control, Direct Messaging, P2P File Sharing, Private Calls & Livestreams, Wave Vault, and Receipts so traffic types do not collide.",
      "2. Lane 15 acts as an extended escape lane opening 4,096 12-bit sub-lanes (with Hamming(47,41) single-bit error correction), giving every tool its own clean, searchable address without cluttering the page.",
      "3. Public invite links (wnsp.io/connect/<username> and wnsp.io/live/<streamId>) let people link from external websites while keeping private messaging, calls, and P2P transfers behind sign-in and recipient consent.",
      "",
      "Important engineering boundary: this lane encoding is strictly a software framing and routing layer — actual encryption and signatures remain handled by standard post-quantum and classical cryptography (X-Wing ML-KEM-768 + X25519, AES-256-GCM, ML-DSA-65, and SHA-256).",
    ].join("\n"),
  },
  {
    id: "wls-stage3-language-migration",
    title: "Stage 3 WLS Language Migration Ledger (20 Bounded Modules Migrated)",
    url: "https://wnsp.io/development-record",
    tags: ["NexusOS", "WavelengthScript", "Compilers", "OpenSource"],
    discordContent: [
      "**NexusOS Development Record — Stage 3 WLS Language Migration Update**",
      "",
      "We track every bounded application module migrated into **WavelengthScript (WLS)** in a public migration ledger at **wnsp.io/development-record** (fake wrappers that only call host code do not count):",
      "• **20 Completed Migrations (2–8 Dec 2026):** Spectral band/colour rules, WLS Files status messages, Photonic Ledger pure rules (OAM, WDM, coherence, wavelength anchor, 380–780 nm range), Compression Explorer, Contract App, Encoding Lab, Element Catalogue, Hardware Lab, CE Code Writer, and shared visual/pipeline consumers.",
      "• **Language & Proof Additions:** `WLS-CORE/2` character functions and `WLS-CORE-TEXT/1` windowed reads covering full 4,096-character ledger entries.",
      "• **Honest boundary:** Whole-project WLS is not reached yet — UI, WebRTC, storage, PostgreSQL, and standard crypto remain TypeScript/React/Node/native host code, explicitly inventoried.",
      "",
      "Full roadmap & ledger: https://wnsp.io/development-record",
    ].join("\n"),
    telegramHtml: [
      "🧭 <b>NexusOS Development Record — Stage 3 WLS Language Migration Update</b>",
      "",
      "Every bounded application module migrated to <b>WavelengthScript (WLS)</b> is tracked publicly at <b>wnsp.io/development-record</b> (host-only wrappers do not count):",
      "• <b>20 Completed Migrations:</b> Spectral band/colour rules, WLS Files status, Photonic Ledger pure rules (OAM, WDM, coherence, anchor, 380–780 nm range), Explorer, Contract App, Encoding Lab, Element Catalogue, Hardware Lab, CE Code Writer, and shared pipeline consumers.",
      "• <b>Language Additions:</b> <code>WLS-CORE/2</code> character functions and <code>WLS-CORE-TEXT/1</code> full 4,096-char ledger proofs.",
      "• <b>Honest boundary:</b> Whole-project WLS is not reached yet — most of the app remains TypeScript/React/Node/PostgreSQL, explicitly inventoried.",
      "",
      "👉 https://wnsp.io/development-record",
      "#NexusOS #WavelengthScript #Compilers #OpenSource",
    ].join("\n"),
    nostrText: [
      "🧭 NexusOS Development Record — Stage 3 WLS Language Migration Update (20 bounded modules migrated)",
      "",
      "• 20 pure modules authored in WavelengthScript (Photonic Ledger OAM/WDM/coherence/anchor/range, band & RGB rules, WLS Files status, and shared pipeline consumers) + WLS-CORE/2 & WLS-CORE-TEXT/1.",
      "• Strict rule: host-only wrappers do not count as migrated.",
      "• Honest boundary: whole-project WLS is not reached yet; UI, networking, storage & standard crypto remain TypeScript/React/Node/PostgreSQL.",
      "",
      "https://wnsp.io/development-record #NexusOS #WavelengthScript #Compilers",
    ].join("\n"),
    redditTitle: "Stage 3 WavelengthScript (WLS) Language Migration Ledger: 20 bounded modules migrated so far — and what still stays in TypeScript",
    redditMarkdown: [
      "We track every bounded application module migrated into **WavelengthScript (WLS)** at **https://wnsp.io/development-record** (a wrapper calling host logic does not count as migrated):",
      "",
      "- **20 Completed Migrations (2–8 Dec 2026):** Band/colour rules, WLS Files status, Photonic Ledger pure rules (OAM, WDM, coherence, anchor, 380–780 nm range), Compression Explorer, Contract App, Encoding Lab, Element Catalogue, Hardware Lab, CE Code Writer, and shared visual/pipeline consumers.",
      "- **Language Upgrades:** `WLS-CORE/2` character functions and `WLS-CORE-TEXT/1` windowed reads covering full 4,096-character ledger entries.",
      "- **Honest boundary:** Whole-project WLS is not reached yet — UI, WebRTC, storage, PostgreSQL, and standard cryptography remain TypeScript/React/Node/native host code, explicitly inventoried.",
      "",
      "Full development record: https://wnsp.io/development-record · Offline verifier: https://wls-verify.live",
    ].join("\n"),
    quoraAnswer: [
      "On NexusOS (https://wnsp.io/development-record), Stage 3 of our WavelengthScript roadmap tracks bounded pure application modules migrated into WLS — 20 modules so far, including Photonic Ledger OAM/WDM/coherence/anchor/range rules and shared band/RGB logic, plus WLS-CORE/2 character functions. We enforce a strict rule that host wrappers do not count as migrated, and explicitly state that whole-project WLS is not reached yet (UI, networking, storage, and cryptography remain TypeScript, React, Node.js, and PostgreSQL).",
    ].join("\n"),
  },
  {
    id: "public-lane-invites-backlinks",
    title: "Public Lane Invite Links & Livestream Share Backlinks",
    url: "https://wnsp.io",
    tags: ["NexusOS", "WebRTC", "P2P", "Privacy"],
    discordContent: [
      "**NexusOS Software Update — Public Lane Invites & Livestream Share Links**",
      "",
      "You can now link straight into NexusOS lanes from any website, blog, or social bio:",
      "• **Public Connect Links (`wnsp.io/connect/<username>`):** 1-tap handoff to Message, Video Call, or P2P File Share — with zero private data exposed (no email, phone, user ID, balance, or wave address).",
      "• **Public Livestream Links (`wnsp.io/live/<streamId>`):** Clean preview cards for public streams, while private streams fail closed and never leak titles or host names.",
      "• **Consent stays enforced:** Private messages, calls, and P2P transfers still require signing in and recipient approval.",
      "",
      "Try it on https://wnsp.io",
    ].join("\n"),
    telegramHtml: [
      "🔗 <b>NexusOS Software Update — Public Lane Invites &amp; Livestream Share Links</b>",
      "",
      "Link directly into NexusOS lanes from any website, blog, or social profile:",
      "• <b>wnsp.io/connect/&lt;username&gt;</b> — 1-tap handoff to Message, Video Call, or P2P File Share with zero private fields exposed.",
      "• <b>wnsp.io/live/&lt;streamId&gt;</b> — public livestream preview cards; private streams fail closed.",
      "• Private messaging, calls, and P2P transfers still require sign-in and recipient permission.",
      "",
      "👉 https://wnsp.io",
      "#NexusOS #WebRTC #P2P #Privacy",
    ].join("\n"),
    nostrText: [
      "🔗 NexusOS Software Update — Public Lane Invites & Livestream Share Links are live on wnsp.io",
      "",
      "• wnsp.io/connect/<username> — shareable invite & website backlink with zero private data exposed.",
      "• wnsp.io/live/<streamId> — public livestream preview cards; private streams fail closed.",
      "• Private messages, calls, and P2P transfers still require sign-in and recipient consent.",
      "",
      "https://wnsp.io #NexusOS #WebRTC #P2P",
    ].join("\n"),
    redditTitle: "Public Lane Invites (wnsp.io/connect) & Privacy-Preserving Livestream Links (wnsp.io/live) now live",
    redditMarkdown: [
      "We added shareable public invite links and website backlinks to **wnsp.io**:",
      "",
      "- **`wnsp.io/connect/<username>`:** Opens a clean invite card with 1-tap buttons for Message, Video Call, and P2P File Share plus a copyable HTML backlink. The public lookup returns only `{ username, canonicalUrl, lanes }` — zero email, phone, user ID, balance, or wave address.",
      "- **`wnsp.io/live/<streamId>`:** Shows a live preview card for public streams, while private streams return a neutral unavailable view without revealing whether a private room ID exists.",
      "- **Strict consent preserved:** Signing in and recipient acceptance are still required before any private message, call, or file transfer can begin.",
    ].join("\n"),
    quoraAnswer: [
      "On NexusOS (https://wnsp.io), we built public invite URLs (wnsp.io/connect/<username> and wnsp.io/live/<streamId>) so external websites can link cleanly into messaging, video calling, livestreaming, and P2P file-sharing lanes without leaking private account metadata. Private rooms fail closed, and recipient approval is always required before private communication starts.",
    ].join("\n"),
  },
  {
    id: "p2p-file-exchange-pq",
    title: "Post-Quantum P2P File Sharing (X-Wing + AES-256-GCM + SHA-256)",
    url: "https://wnsp.io/transmission",
    tags: ["NexusOS", "PostQuantum", "WebRTC", "P2P", "Security"],
    discordContent: [
      "**NexusOS Development Highlight — Post-Quantum P2P File Exchange**",
      "",
      "Direct browser-to-browser file sharing is live on **wnsp.io/transmission**:",
      "• **Recipient consent first:** Senders offer a file; receivers explicitly accept or decline before bytes transfer.",
      "• **Verified integrity:** Bounded binary chunks over WebRTC with end-to-end SHA-256 verification and recipient acknowledgement.",
      "• **Post-quantum envelope v2:** X-Wing (ML-KEM-768 + X25519) + AES-256-GCM + ML-DSA-65 signatures, with Cloudflare TURN fallback when same-Wi-Fi NAT blocks direct peers (relay metadata explicitly disclosed).",
      "",
      "Learn more at https://wnsp.io/transmission",
    ].join("\n"),
    telegramHtml: [
      "📦 <b>NexusOS Development Highlight — Post-Quantum P2P File Exchange</b>",
      "",
      "Direct browser-to-browser file sharing is live on <b>wnsp.io/transmission</b>:",
      "• <b>Recipient consent first:</b> Receivers accept or decline before any transfer begins.",
      "• <b>Verified integrity:</b> Bounded WebRTC binary chunks with SHA-256 verification and delivery acknowledgement.",
      "• <b>Post-quantum envelope v2:</b> X-Wing (ML-KEM-768 + X25519) + AES-256-GCM + ML-DSA-65, with disclosed TURN relay fallback when local Wi-Fi blocks direct peers.",
      "",
      "👉 https://wnsp.io/transmission",
      "#NexusOS #PostQuantum #WebRTC #P2P",
    ].join("\n"),
    nostrText: [
      "📦 NexusOS Development Highlight — Post-Quantum P2P File Sharing on wnsp.io/transmission",
      "",
      "• Recipient-accepted WebRTC file transfers with bounded binary chunks and SHA-256 verification.",
      "• Post-quantum envelope v2: X-Wing (ML-KEM-768 + X25519) + AES-256-GCM + ML-DSA-65.",
      "• Disclosed TURN relay fallback when same-Wi-Fi NAT blocks direct peer links.",
      "",
      "https://wnsp.io/transmission #NexusOS #PostQuantum #WebRTC #P2P",
    ].join("\n"),
    redditTitle: "How we built recipient-accepted, post-quantum P2P file sharing over WebRTC on wnsp.io",
    redditMarkdown: [
      "On **wnsp.io/transmission**, we built an addressed WebRTC file-exchange path designed around explicit consent and verifiable integrity:",
      "",
      "- **Send / Receive consent flow:** Recipients see an offer and explicitly accept or decline; online broadcast offers can also be muted per account.",
      "- **Bounded binary chunks + SHA-256 check:** Every completed transfer verifies its SHA-256 digest and returns a recipient acknowledgement.",
      "- **Post-quantum envelope v2:** Uses X-Wing (`ML-KEM-768 + X25519`) paired with `AES-256-GCM` and `ML-DSA-65`.",
      "- **Honest NAT/relay handling:** When direct peer connections fail on strict home Wi-Fi or carrier NAT, we fall back to Cloudflare TURN for P2P files and explicitly disclose relay metadata.",
      "",
      "Live at https://wnsp.io/transmission",
    ].join("\n"),
    quoraAnswer: [
      "In NexusOS (https://wnsp.io/transmission), browser-to-browser file sharing combines WebRTC data channels with explicit recipient approval, bounded binary chunking, SHA-256 integrity checks, and a post-quantum encryption envelope (X-Wing ML-KEM-768 + X25519 with AES-256-GCM). When strict NAT blocks a direct peer route, a disclosed TURN relay fallback keeps transfers reliable without claiming invisible zero-metadata routing.",
    ].join("\n"),
  },
  {
    id: "private-messaging-video-calls",
    title: "Directory-Only Private Messaging & 1-Tap Video Calling",
    url: "https://wnsp.io/inbox",
    tags: ["NexusOS", "Messaging", "WebRTC", "Privacy"],
    discordContent: [
      "**NexusOS Development Highlight — Private Messaging & 1-Tap Video Calls**",
      "",
      "Direct communication on **wnsp.io/inbox** needs zero phone numbers:",
      "• **Directory-only usernames:** Find someone by username, send a private message, or launch a 1-tap WebRTC video call.",
      "• **Mobile-ready layout:** Clean responsive header with built-in \"Share to public link\" card (`wnsp.io/connect/<username>`).",
      "• **Clean zero-value messaging path:** Non-financial private messages work smoothly without touching financial balances or wallet holds.",
      "",
      "Open Messages at https://wnsp.io/inbox",
    ].join("\n"),
    telegramHtml: [
      "💬 <b>NexusOS Development Highlight — Private Messaging &amp; 1-Tap Video Calls</b>",
      "",
      "Direct messaging on <b>wnsp.io/inbox</b> requires no phone number:",
      "• <b>Directory-only usernames:</b> Message or start a 1-tap WebRTC video call directly.",
      "• <b>Mobile-ready inbox:</b> Includes a built-in \"Share to public link\" card for your website or bio.",
      "• <b>Zero-value messaging path:</b> Private messaging runs cleanly without touching financial balances.",
      "",
      "👉 https://wnsp.io/inbox",
      "#NexusOS #Messaging #WebRTC #Privacy",
    ].join("\n"),
    nostrText: [
      "💬 NexusOS Development Highlight — Private Messaging & 1-Tap Video Calling on wnsp.io/inbox",
      "",
      "• No phone number required — connect by username.",
      "• 1-tap WebRTC video calls + built-in public invite link card (wnsp.io/connect/<username>).",
      "• Clean non-financial messaging path isolated from wallet holds.",
      "",
      "https://wnsp.io/inbox #NexusOS #Messaging #WebRTC",
    ].join("\n"),
    redditTitle: "Phone-free private messaging & 1-tap WebRTC video calls on wnsp.io/inbox",
    redditMarkdown: [
      "Our messaging inbox on **wnsp.io/inbox** focuses on simple, everyday usability without asking for a phone number:",
      "",
      "- **Directory-only discovery:** Message contacts or launch a 1-tap WebRTC video call by username.",
      "- **Shareable invite card:** Copy your `wnsp.io/connect/<username>` link or HTML backlink right from the inbox.",
      "- **Isolated from financial policy holds:** Non-financial private messages record cleanly on a dedicated zero-value path without interfering with monetary controls.",
      "",
      "Live at https://wnsp.io/inbox",
    ].join("\n"),
    quoraAnswer: [
      "NexusOS (https://wnsp.io/inbox) provides username-based private messaging and 1-tap WebRTC video calling without requiring a phone number. Users can also share a public connect link (wnsp.io/connect/<username>) on their website while keeping private conversations behind sign-in and recipient approval.",
    ].join("\n"),
  },
  {
    id: "live-broadcasting-privacy",
    title: "Live Camera Broadcasting (LIVE) & Transparent Privacy Notice",
    url: "https://wnsp.io/live-guide",
    tags: ["NexusOS", "Livestream", "WebRTC", "Privacy"],
    discordContent: [
      "**NexusOS Development Highlight — Live Camera Broadcasting & Honest Privacy Disclosure**",
      "",
      "Free-to-use live browser broadcasting on **wnsp.io** comes with clear controls and plain-English privacy boundaries:",
      "• **Clear controls:** Broadcasters get explicit End / Cancel broadcast controls; viewers get Leave without closing the room for others.",
      "• **Verified cross-network mobile tests:** Tested across iPhone Chrome and Samsung Chrome with one device on mobile data and one on home Wi-Fi.",
      "• **No false zero-tracking claims:** Our public guide at **wnsp.io/live-guide** clearly explains WebRTC transit encryption, no automatic recording, and what account/connection logs are retained.",
      "",
      "Read the public guide: https://wnsp.io/live-guide",
    ].join("\n"),
    telegramHtml: [
      "📡 <b>NexusOS Development Highlight — Live Camera Broadcasting &amp; Honest Privacy Disclosure</b>",
      "",
      "Free-to-use live browser broadcasting on <b>wnsp.io</b>:",
      "• <b>Clear controls:</b> Explicit End/Cancel broadcast for hosts; Leave for viewers without ending the room.",
      "• <b>Cross-network tested:</b> Confirmed across iPhone Chrome (mobile data) and Samsung Chrome (home Wi-Fi).",
      "• <b>Transparent privacy notice:</b> Plain-English disclosure of WebRTC transit encryption, no auto-recording, and retained server/connection logs.",
      "",
      "👉 https://wnsp.io/live-guide",
      "#NexusOS #Livestream #WebRTC #Privacy",
    ].join("\n"),
    nostrText: [
      "📡 NexusOS Development Highlight — Live Camera Broadcasting & Transparent Privacy Guide on wnsp.io/live-guide",
      "",
      "• Free-to-use browser camera rooms with clear End/Leave controls.",
      "• Tested cross-network between iPhone Chrome (mobile data) and Samsung Chrome (Wi-Fi).",
      "• Honest privacy disclosure: WebRTC transit encryption, no automatic recording, and transparent logging boundaries.",
      "",
      "https://wnsp.io/live-guide #NexusOS #Livestream #WebRTC",
    ].join("\n"),
    redditTitle: "Transparent live browser broadcasting on wnsp.io: clear End/Leave controls + honest privacy boundaries",
    redditMarkdown: [
      "We published our live broadcasting guide and privacy disclosure at **wnsp.io/live-guide**:",
      "",
      "- **No platform fee** to start or watch live broadcasts (carrier data charges still apply).",
      "- **Clear mobile controls:** Broadcasters see End/Cancel broadcast; viewers see Leave without ending the session for everyone else.",
      "- **Honest privacy notice:** Explains WebRTC transit encryption and no automatic recording, while transparently disclosing retained account/invitation logs, traffic/security logs, peer network visibility, and participant recording risk.",
      "",
      "Full guide: https://wnsp.io/live-guide",
    ].join("\n"),
    quoraAnswer: [
      "NexusOS offers browser-based live camera broadcasting (https://wnsp.io/live-guide) with invitation-only private rooms, clear host End / viewer Leave controls, WebRTC transit encryption, and no automatic server recording. Instead of making unrealistic zero-logging promises, the public guide explicitly discloses retained account/security logs and peer network visibility.",
    ].join("\n"),
  },
  {
    id: "wls-spectral-gap-v1-key-checks",
    title: "51-Bit Spectral-Gap Coordinates (WLS_SPECTRAL_GAP/1) & 6-Wavelength Key Checks",
    url: "https://wnsp.io/wave-vault",
    tags: ["NexusOS", "WavelengthScript", "Cryptography", "WaveVault"],
    discordContent: [
      "**NexusOS Development Highlight — 51-Bit Spectral-Gap Coordinates & Wave Vault Key Checks**",
      "",
      "Inside **Wave Vault** on **wnsp.io/wave-vault**, we upgraded visual key verification using `WLS_SPECTRAL_GAP/1`:",
      "• **2.25 quadrillion exact states per bin:** Uses 44 exact IEEE-754 binary64 bits inside each 3.125 nm spectral bin (51 bits total per wavelength coordinate) with zero rounding drift.",
      "• **6-Wavelength SHA-256 Fingerprint:** Encodes a full 256-bit key fingerprint into 6 clean, human-comparable wavelength coordinates for out-of-band verification.",
      "• **Easy multi-device encryption:** Auto-publishes your public key once, copies to a second device via code + matching words, and keeps recovery participant-held.",
      "",
      "Explore Wave Vault: https://wnsp.io/wave-vault",
    ].join("\n"),
    telegramHtml: [
      "🔐 <b>NexusOS Development Highlight — 51-Bit Spectral-Gap Coordinates &amp; Wave Vault Key Checks</b>",
      "",
      "Inside <b>Wave Vault</b> on <b>wnsp.io/wave-vault</b>:",
      "• <b>51-bit exact coordinates (WLS_SPECTRAL_GAP/1):</b> 44 exact IEEE-754 binary64 bits per 3.125 nm bin (2.25 quadrillion exact states) with zero float drift.",
      "• <b>6-Wavelength SHA-256 Key Check:</b> Turns a full 256-bit key fingerprint into 6 visual coordinates for out-of-band comparison.",
      "• <b>Participant-held recovery:</b> Second-device setup uses a pairing code + matching verification words.",
      "",
      "👉 https://wnsp.io/wave-vault",
      "#NexusOS #WavelengthScript #Cryptography #WaveVault",
    ].join("\n"),
    nostrText: [
      "🔐 NexusOS Development Highlight — 51-Bit Spectral-Gap Coordinates (WLS_SPECTRAL_GAP/1) in Wave Vault",
      "",
      "• 44 exact IEEE-754 binary64 bits inside every 3.125 nm bin = 51 exact bits per wavelength coordinate.",
      "• Encodes a full 256-bit SHA-256 key fingerprint into 6 human-comparable wavelengths for out-of-band key verification.",
      "• Participant-held recovery & code+words second-device setup.",
      "",
      "https://wnsp.io/wave-vault #NexusOS #WavelengthScript #Cryptography",
    ].join("\n"),
    redditTitle: "Using 51 exact IEEE-754 binary64 bits per wavelength bin (WLS_SPECTRAL_GAP/1) for 6-wavelength SHA-256 key verification",
    redditMarkdown: [
      "In **Wave Vault (`wnsp.io/wave-vault`)**, we built `WLS_SPECTRAL_GAP/1` to turn a 256-bit SHA-256 key fingerprint into 6 exact, human-comparable wavelength coordinates:",
      "",
      "- **Exact binary64 packing:** Each 3.125 nm bin carries 44 exact IEEE-754 binary64 sub-bits (51 bits total per coordinate) with lossless round-trip decoding.",
      "- **Out-of-band key check:** Two devices can compare 6 wavelengths (plus matching plain-language words) to confirm they hold the same encryption key.",
      "- **Honest boundary:** Spectral-gap coordinates are a human-verifiable fingerprint encoding — actual file confidentiality stays 100% standard post-quantum + classical cryptography.",
      "",
      "Live at https://wnsp.io/wave-vault",
    ].join("\n"),
    quoraAnswer: [
      "In NexusOS Wave Vault (https://wnsp.io/wave-vault), WLS_SPECTRAL_GAP/1 packs 51 exact IEEE-754 binary64 bits into each wavelength coordinate so a full 256-bit SHA-256 public-key fingerprint fits cleanly into 6 visual wavelength values. Combined with matching verification words, this gives users an out-of-band way to confirm two devices share the exact same participant-held encryption key.",
    ].join("\n"),
  },
  {
    id: "portable-wls-verifier",
    title: "Independent Offline WLS Proof Verifier (wls-verify.live)",
    url: "https://wls-verify.live",
    tags: ["NexusOS", "WavelengthScript", "Verification", "OpenSource"],
    discordContent: [
      "**NexusOS Development Highlight — Independent Offline WLS Proof Verifier**",
      "",
      "You should never have to trust our API server just to check a signed proof:",
      "• **Static & zero-cookie:** `wls-verify.live` runs completely client-side with zero NexusOS API calls and zero tracking cookies.",
      "• **Portable offline replay:** Download a signed `.wlsproof` file and verify its ML-DSA-65 signature and SHA-256 payload digest offline.",
      "• **Honest trust boundary:** Offline replay is independent of our API, while still depending on the pinned issuer public key and the verifier's own distribution origin.",
      "",
      "Try it at https://wls-verify.live · Main app: https://wnsp.io",
    ].join("\n"),
    telegramHtml: [
      "✅ <b>NexusOS Development Highlight — Independent Offline WLS Proof Verifier</b>",
      "",
      "Verify signed <code>.wlsproof</code> receipts without calling our API:",
      "• <b>Static &amp; zero-cookie:</b> Runs 100% client-side at <b>wls-verify.live</b>.",
      "• <b>Offline ML-DSA-65 + SHA-256 replay:</b> Checks signature and payload fingerprint directly in your browser.",
      "• <b>Honest trust boundary:</b> Independent of the NexusOS API, while clearly noting pinned issuer-key and distribution-origin trust.",
      "",
      "👉 https://wls-verify.live · https://wnsp.io",
      "#NexusOS #WavelengthScript #PostQuantum #Verification",
    ].join("\n"),
    nostrText: [
      "✅ NexusOS Development Highlight — Independent Offline WLS Proof Verifier (wls-verify.live)",
      "",
      "• Static, zero-cookie browser verifier for signed .wlsproof files (ML-DSA-65 + SHA-256).",
      "• Verifies proofs offline without calling the NexusOS API.",
      "• Honest boundary: independent of our API, dependent on pinned issuer key & verifier origin.",
      "",
      "https://wls-verify.live · https://wnsp.io #NexusOS #WavelengthScript #PostQuantum",
    ].join("\n"),
    redditTitle: "Independent, static, zero-cookie offline verifier for ML-DSA-65 .wlsproof receipts (wls-verify.live)",
    redditMarkdown: [
      "We separated proof verification from our main server by publishing a static, zero-cookie browser verifier at **https://wls-verify.live**:",
      "",
      "- **Zero API calls:** Drop any signed `.wlsproof` file into the page to replay its `ML-DSA-65` signature and `SHA-256` payload digest completely offline.",
      "- **Honest trust boundary:** Offline replay removes dependency on the NexusOS API server, though verifying still relies on the pinned issuer public key and trusting the copy of the verifier you run (which anyone can self-host).",
      "",
      "Verifier: https://wls-verify.live · NexusOS: https://wnsp.io",
    ].join("\n"),
    quoraAnswer: [
      "To avoid forcing users to trust a single API server to validate receipts, NexusOS ships a standalone static, zero-cookie verifier at https://wls-verify.live. It checks ML-DSA-65 post-quantum signatures and SHA-256 content hashes on downloaded .wlsproof files directly in the browser with no backend calls.",
    ].join("\n"),
  },
  {
    id: "wavelengthscript-ce-se-pipeline",
    title: "WavelengthScript 4-Stage CE-SE Pipeline & Browser WNSP VM",
    url: "https://wnsp.io/ce-se-pipeline",
    tags: ["NexusOS", "WavelengthScript", "Compilers", "VirtualMachine"],
    discordContent: [
      "**NexusOS Core Stack — 4-Stage WavelengthScript CE-SE Pipeline & Browser VM**",
      "",
      "Inspect the entire WavelengthScript pipeline interactively at **wnsp.io/ce-se-pipeline**:",
      "• **Stage 1 → 4:** Write or paste code → transpile to WavelengthScript → compile to bytecode → step/run inside the browser-native **WNSP Virtual Machine** (`/wnsp-vm`).",
      "• **Exact character-level wavelengths:** Every program-building surface preserves reversible per-character wavelength mapping alongside legacy summary labels.",
      "• **Clean VM/effect split:** Public source code is never automatic execution authority — persistent effects stay behind owner authority and explicit gates.",
      "",
      "Try the pipeline: https://wnsp.io/ce-se-pipeline",
    ].join("\n"),
    telegramHtml: [
      "⚙️ <b>NexusOS Core Stack — 4-Stage WavelengthScript CE-SE Pipeline &amp; Browser VM</b>",
      "",
      "Explore the interactive 4-stage pipeline at <b>wnsp.io/ce-se-pipeline</b>:",
      "• <b>Transpile → Compile → Execute:</b> Step through bytecode right inside the browser-native WNSP VM (<code>/wnsp-vm</code>).",
      "• <b>Exact character wavelengths:</b> Reversible per-character wavelength mapping preserved on every program-building page.",
      "• <b>Safe execution boundary:</b> Public source never grants automatic persistent execution authority.",
      "",
      "👉 https://wnsp.io/ce-se-pipeline",
      "#NexusOS #WavelengthScript #Compilers #VM",
    ].join("\n"),
    nostrText: [
      "⚙️ NexusOS Core Stack — 4-Stage WavelengthScript CE-SE Pipeline & Browser WNSP VM",
      "",
      "• Paste code → transpile to WavelengthScript → compile to bytecode → step/run in the browser WNSP VM.",
      "• Reversible per-character wavelength mapping + strict VM/effect execution boundary.",
      "",
      "https://wnsp.io/ce-se-pipeline #NexusOS #WavelengthScript #Compilers",
    ].join("\n"),
    redditTitle: "Interactive 4-stage WavelengthScript compiler & browser bytecode VM on wnsp.io/ce-se-pipeline",
    redditMarkdown: [
      "Our core language workbench at **wnsp.io/ce-se-pipeline** lets you inspect all four stages of WavelengthScript in the browser:",
      "",
      "1. **Source input** (including our documented executable Python subset).",
      "2. **Transpile to WavelengthScript** with exact reversible per-character wavelength coordinates.",
      "3. **Compile to WNSP bytecode**.",
      "4. **Step or run in the browser WNSP VM** (`/wnsp-vm`) with Ψ channel registers.",
      "",
      "**Boundary note:** Viewing or compiling public source does not grant persistent execution permission — host effects remain strictly gated.",
      "",
      "Try it at https://wnsp.io/ce-se-pipeline",
    ].join("\n"),
    quoraAnswer: [
      "WavelengthScript on NexusOS (https://wnsp.io/ce-se-pipeline) is a browser-accessible 4-stage pipeline that transpiles source code, maps characters reversibly to wavelength coordinates, compiles to bytecode, and steps through execution inside a client-side virtual machine (/wnsp-vm) with strict separation between pure VM evaluation and authorized host effects.",
    ].join("\n"),
  },
  {
    id: "multilingual-historical-scripts",
    title: "Reversible Multilingual & Historical Script Encoding (23 Curated Presets)",
    url: "https://wnsp.io/ce-code-writer",
    tags: ["NexusOS", "Unicode", "WavelengthScript", "OpenSource"],
    discordContent: [
      "**NexusOS Development Highlight — Reversible Multilingual & Historical Script Encoding**",
      "",
      "Our **CE Code Writer** at **wnsp.io/ce-code-writer** supports 23 curated modern and historical script presets:",
      "• **Exact round-trip encoding:** Maps modern languages, ancient scripts, and Unicode symbols reversibly to spectral coordinates without altering legacy account or ledger addresses.",
      "• **Honest linguistic boundary:** Uses documented Unicode assignments for reversible encoding only — scripts are not claimed as translations or decipherments.",
      "",
      "Explore CE Code Writer: https://wnsp.io/ce-code-writer",
    ].join("\n"),
    telegramHtml: [
      "🌍 <b>NexusOS Development Highlight — Reversible Multilingual &amp; Historical Script Encoding</b>",
      "",
      "Explore 23 curated modern and historical script presets in <b>CE Code Writer</b> at <b>wnsp.io/ce-code-writer</b>:",
      "• <b>Exact round-trip coordinates:</b> Reversible Unicode-to-wavelength encoding while preserving all legacy addresses.",
      "• <b>Honest boundary:</b> Documented Unicode assignments and reversible encoding only — not translation or decipherment.",
      "",
      "👉 https://wnsp.io/ce-code-writer",
      "#NexusOS #Unicode #WavelengthScript",
    ].join("\n"),
    nostrText: [
      "🌍 NexusOS Development Highlight — 23 Curated Multilingual & Historical Script Presets in CE Code Writer",
      "",
      "• Exact, reversible Unicode-to-wavelength encoding without touching legacy addresses.",
      "• Honest boundary: documented Unicode assignments & reversible encoding only — not translation or decipherment.",
      "",
      "https://wnsp.io/ce-code-writer #NexusOS #Unicode #WavelengthScript",
    ].join("\n"),
    redditTitle: "Reversible Unicode-to-wavelength encoding across 23 modern & historical script presets on wnsp.io/ce-code-writer",
    redditMarkdown: [
      "In **CE Code Writer (`wnsp.io/ce-code-writer`)**, we expanded coordinate encoding to 23 curated modern and historical script presets:",
      "",
      "- **Lossless round-trip:** Every Unicode character maps reversibly to a deterministic wavelength coordinate while preserving existing legacy account and ledger addresses.",
      "- **Clear scope:** This is documented Unicode assignment and reversible encoding — never claimed as language translation or historical decipherment.",
      "",
      "Try it at https://wnsp.io/ce-code-writer",
    ].join("\n"),
    quoraAnswer: [
      "NexusOS CE Code Writer (https://wnsp.io/ce-code-writer) provides reversible Unicode-to-wavelength encoding across 23 curated modern and historical script presets. It strictly relies on documented Unicode codepoint assignments for lossless round-trip encoding rather than claiming translation or decipherment.",
    ].join("\n"),
  },
  {
    id: "photonic-ledger-proofs",
    title: "Photonic Ledger Signed .wlsproof Receipts & Independent History Checker",
    url: "https://wnsp.io/ledger",
    tags: ["NexusOS", "PostQuantum", "Cryptography", "Ledger"],
    discordContent: [
      "**NexusOS Development Highlight — Photonic Ledger Signed Receipts & History Checks**",
      "",
      "Transparency and verifiability are built straight into the **Photonic Ledger** on **wnsp.io/ledger**:",
      "• **Signed `.wlsproof` receipts:** Every recorded entry can be downloaded as a post-quantum signed proof (`ML-DSA-65` + `SHA-256`) and checked offline at **wls-verify.live**.",
      "• **Separate history checker:** Verifies internal chain consistency independently — while honestly noting that internal consistency alone is not external authority.",
      "• **Privacy-conscious records:** Public financial views link wallet addresses only — never personal names, emails, or private identities.",
      "",
      "Inspect the ledger: https://wnsp.io/ledger",
    ].join("\n"),
    telegramHtml: [
      "📜 <b>NexusOS Development Highlight — Photonic Ledger Signed Receipts &amp; History Checks</b>",
      "",
      "Inspect verifiable records on <b>wnsp.io/ledger</b>:",
      "• <b>Signed <code>.wlsproof</code> receipts:</b> ML-DSA-65 + SHA-256 proofs you can verify offline at <b>wls-verify.live</b>.",
      "• <b>Independent history checker:</b> Checks chain consistency separately without conflating consistency with external authority.",
      "• <b>Privacy-conscious:</b> Public ledger records use wallet addresses only — never names or private emails.",
      "",
      "👉 https://wnsp.io/ledger",
      "#NexusOS #PostQuantum #Cryptography #Ledger",
    ].join("\n"),
    nostrText: [
      "📜 NexusOS Development Highlight — Photonic Ledger Signed .wlsproof Receipts on wnsp.io/ledger",
      "",
      "• Download ML-DSA-65 + SHA-256 .wlsproof receipts and verify offline at wls-verify.live.",
      "• Separate history checker verifies chain consistency independently.",
      "• Public records link wallet addresses only — never personal names or emails.",
      "",
      "https://wnsp.io/ledger #NexusOS #PostQuantum #Ledger",
    ].join("\n"),
    redditTitle: "Signed post-quantum .wlsproof ledger receipts + independent history checker on wnsp.io/ledger",
    redditMarkdown: [
      "On **wnsp.io/ledger**, we paired our Photonic Ledger with downloadable `.wlsproof` receipts and a separate history checker:",
      "",
      "- **Post-quantum receipts:** Every receipt carries an `ML-DSA-65` signature over its `SHA-256` payload digest and can be verified offline at `https://wls-verify.live`.",
      "- **Separate history checker:** Independently checks hash linkage and sequence integrity (and explicitly distinguishes internal consistency from external authority).",
      "- **Wallet-only transparency:** Public financial entries never expose personal names or private email addresses.",
      "",
      "Live at https://wnsp.io/ledger",
    ].join("\n"),
    quoraAnswer: [
      "The NexusOS Photonic Ledger (https://wnsp.io/ledger) issues downloadable .wlsproof receipts signed with ML-DSA-65 over SHA-256 payload digests so anyone can check them offline at https://wls-verify.live, alongside an independent history checker and wallet-only public records that omit personal identities.",
    ].join("\n"),
  },
  plainDispatch("public-test-records", "How we test NexusOS, including what fails",
    "https://github.com/nexusosdaily-code/NexusOS/tree/main/docs/test-disclosures", ["NexusOS", "OpenSource", "Testing"], [
    "We publish test records on GitHub.",
    "They say what was run, what passed or failed, and what was not checked.",
    "A test-machine result is not the same as proof on the live website.",
  ]),
  plainDispatch("public-source", "Read the NexusOS code yourself",
    "https://github.com/nexusosdaily-code/NexusOS", ["NexusOS", "OpenSource", "WavelengthScript"], [
    "Our code is public on GitHub.",
    "You do not have to take our word for how something works: read it, test it and tell us what you find.",
    "Public code is not the same as an independent security review.",
  ]),
  plainDispatch("live-privacy-limits", "What our live calls and broadcasts do not hide",
    "https://wnsp.io/live-guide", ["NexusOS", "Privacy", "WebRTC"], [
    "Live video is encrypted in transit and is not recorded automatically.",
    "We still keep account, invitation and participation records, and security logs that include IP and browser details.",
    "Other participants may see your network address and can record what they receive.",
  ]),
] as const;

export function getDevUpdateDispatch(id: string): DevUpdateDispatch | undefined {
  return DEV_UPDATE_DISPATCHES.find((d) => d.id === id);
}

export function loadPersistedState(statePath = STATE_FILE): DevUpdatesPersistedState {
  try {
    if (fs.existsSync(statePath)) {
      const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const nextIndex = Number.isInteger(parsed?.nextIndex)
        ? ((parsed.nextIndex % DEV_UPDATE_DISPATCHES.length) + DEV_UPDATE_DISPATCHES.length) % DEV_UPDATE_DISPATCHES.length
        : 0;
      const lastPostedAt = typeof parsed?.lastPostedAt === "string" ? parsed.lastPostedAt : null;
      const history = Array.isArray(parsed?.history) ? parsed.history.slice(0, 20) : [];
      return { nextIndex, lastPostedAt, history };
    }
  } catch {
    // Fall back to clean initial state if state file is absent or unreadable.
  }
  return { nextIndex: 0, lastPostedAt: null, history: [] };
}

export function savePersistedState(state: DevUpdatesPersistedState, statePath = STATE_FILE): void {
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), "utf8");
  } catch (err: any) {
    console.error(`${TAG} Failed to persist state:`, err?.message ?? err);
  }
}

export async function sendDiscordDevUpdate(content: string): Promise<ChannelPublishResult> {
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL?.trim() ?? "";
  if (!isValidDiscordWebhookUrl(webhookUrl)) {
    return { ok: false, error: "DISCORD_WEBHOOK_URL is missing or not a valid Discord webhook URL" };
  }
  const url = webhookUrl.includes("?") ? `${webhookUrl}&wait=true` : `${webhookUrl}?wait=true`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "NexusOS Dev Updates",
        content: content.slice(0, 1990),
      }),
    });
    if (!res.ok) {
      return { ok: false, error: `Discord webhook HTTP ${res.status}` };
    }
    const data: any = await res.json().catch(() => ({}));
    return { ok: true, id: typeof data?.id === "string" ? data.id : "sent" };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? "Discord webhook request failed" };
  }
}

export async function sendTelegramDevUpdate(html: string): Promise<ChannelPublishResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  if (!token) {
    return { ok: false, error: "TELEGRAM_BOT_TOKEN is not configured" };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TELEGRAM_COMMUNITY_CHAT_ID,
        text: html.slice(0, 4096),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.description ?? `Telegram HTTP ${res.status}` };
    }
    return { ok: true, id: String(data.result?.message_id ?? "sent") };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? "Telegram request failed" };
  }
}

export async function sendNostrDevUpdate(
  text: string,
  tags: readonly string[],
): Promise<ChannelPublishResult> {
  if (!process.env.NOSTR_NSEC?.trim()) {
    return { ok: false, error: "NOSTR_NSEC is not configured" };
  }
  try {
    const result = await publishToNostr({
      kind: "note",
      content: text,
      tags: tags.map((t) => ["t", t.toLowerCase()]),
    });
    const relays = Array.isArray((result as any)?.relays) ? (result as any).relays.length : undefined;
    return { ok: true, id: result.id, relays };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? "Nostr publish failed" };
  }
}

export async function publishDevUpdate(options: {
  dispatchId: string;
  channels: readonly ("discord" | "telegram" | "nostr")[];
}): Promise<DevUpdatePublishReport> {
  const dispatch = getDevUpdateDispatch(options.dispatchId);
  if (!dispatch) {
    throw new Error(`Unknown development update dispatch: ${options.dispatchId}`);
  }
  const report: DevUpdatePublishReport = {
    dispatchId: dispatch.id,
    postedAt: new Date().toISOString(),
  };
  const tasks: Promise<void>[] = [];
  if (options.channels.includes("discord")) {
    tasks.push(sendDiscordDevUpdate(dispatch.discordContent).then((r) => { report.discord = r; }));
  }
  if (options.channels.includes("telegram")) {
    tasks.push(sendTelegramDevUpdate(dispatch.telegramHtml).then((r) => { report.telegram = r; }));
  }
  if (options.channels.includes("nostr")) {
    tasks.push(sendNostrDevUpdate(dispatch.nostrText, dispatch.tags).then((r) => { report.nostr = r; }));
  }
  await Promise.all(tasks);
  return report;
}

// ── Rotating Periodic Scheduler (Discord · Telegram · Nostr) ──────────────────
let _timer: ReturnType<typeof setInterval> | null = null;
let _running = false;
let _intervalMs = DEFAULT_INTERVAL_HOURS * 60 * 60 * 1000;
let _nextFireAt: string | null = null;
let _inFlight = false;

function configuredChannels(): ("discord" | "telegram" | "nostr")[] {
  const out: ("discord" | "telegram" | "nostr")[] = [];
  if (isValidDiscordWebhookUrl(process.env.DISCORD_WEBHOOK_URL)) out.push("discord");
  if (process.env.TELEGRAM_BOT_TOKEN?.trim()) out.push("telegram");
  if (process.env.NOSTR_NSEC?.trim()) out.push("nostr");
  return out;
}

export async function fireNextScheduledDevUpdate(statePath = STATE_FILE): Promise<DevUpdatePublishReport | null> {
  if (_inFlight) return null;
  const channels = configuredChannels();
  if (!channels.length) return null;
  _inFlight = true;
  try {
    const persisted = loadPersistedState(statePath);
    const dispatch = DEV_UPDATE_DISPATCHES[persisted.nextIndex % DEV_UPDATE_DISPATCHES.length];
    const report = await publishDevUpdate({ dispatchId: dispatch.id, channels });
    const anyOk = Boolean(report.discord?.ok || report.telegram?.ok || report.nostr?.ok);
    const updated: DevUpdatesPersistedState = {
      nextIndex: anyOk ? (persisted.nextIndex + 1) % DEV_UPDATE_DISPATCHES.length : persisted.nextIndex,
      lastPostedAt: anyOk ? report.postedAt : persisted.lastPostedAt,
      history: [report, ...persisted.history].slice(0, 20),
    };
    savePersistedState(updated, statePath);
    const fmtErr = (res?: ChannelPublishResult): string => {
      if (!res || res.ok || !res.error) return "";
      const safe = res.error
        .replace(/\/bot[^/\s]+/gi, "/bot[REDACTED]")
        .replace(/\/webhooks\/[^/\s]+\/[^/\s]+/gi, "/webhooks/[REDACTED]")
        .slice(0, 180);
      return ` (${safe})`;
    };
    console.log(
      `${TAG} Dispatched ${dispatch.id} — discord:${report.discord?.ok ?? "skip"}${fmtErr(report.discord)} tg:${report.telegram?.ok ?? "skip"}${fmtErr(report.telegram)} nostr:${report.nostr?.ok ?? "skip"}${fmtErr(report.nostr)}`,
    );
    return report;
  } finally {
    _inFlight = false;
  }
}

export function startDevUpdatesScheduler(intervalMs?: number): void {
  if (_running) return;
  if (process.env.DEV_UPDATES_DISABLED === "true") {
    console.log(`${TAG} Disabled by DEV_UPDATES_DISABLED=true`);
    return;
  }
  const channels = configuredChannels();
  if (!channels.length) {
    console.log(`${TAG} Skipping — no Discord/Telegram/Nostr credentials configured`);
    return;
  }
  const envHours = Number(process.env.DEV_UPDATES_INTERVAL_HOURS);
  const resolvedHours = Number.isFinite(envHours) && envHours >= 1 ? envHours : DEFAULT_INTERVAL_HOURS;
  _intervalMs = intervalMs ?? resolvedHours * 60 * 60 * 1000;
  _running = true;

  const scheduleNext = () => {
    _nextFireAt = new Date(Date.now() + _intervalMs).toISOString();
  };
  scheduleNext();

  console.log(
    `${TAG} Started — rotating ${DEV_UPDATE_DISPATCHES.length} grounded updates every ${(_intervalMs / 3_600_000).toFixed(1)}h across [${channels.join(", ")}]`,
  );

  _timer = setInterval(() => {
    scheduleNext();
    fireNextScheduledDevUpdate().catch((e) => console.error(`${TAG} Scheduled tick failed:`, e?.message ?? e));
  }, _intervalMs);
}

export function stopDevUpdatesScheduler(): void {
  _running = false;
  _nextFireAt = null;
  if (_timer) {
    clearInterval(_timer);
    _timer = null;
  }
}

export function getDevUpdatesSchedulerState(statePath = STATE_FILE): DevUpdatesSchedulerState {
  const persisted = loadPersistedState(statePath);
  return {
    ...persisted,
    running: _running,
    intervalMs: _intervalMs,
    nextFireAt: _nextFireAt,
    totalDispatches: DEV_UPDATE_DISPATCHES.length,
    channels: {
      discord: isValidDiscordWebhookUrl(process.env.DISCORD_WEBHOOK_URL),
      telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
      nostr: Boolean(process.env.NOSTR_NSEC?.trim()),
    },
  };
}
