/**
 * NXT Campaign Agent
 * ==================
 * Sends rotating educational/marketing messages about NXT, staking,
 * and WNUSD to Telegram channel + Nostr on a configurable schedule.
 *
 * Default: every 4 hours. Overridden by NXT_CAMPAIGN_INTERVAL_MS env var.
 * Channels: TELEGRAM_CHANNEL_ID (or TELEGRAM_ADMIN_ID fallback) + Nostr.
 * Disable: set NXT_CAMPAIGN_DISABLED=true
 */

import { db } from "./db";
import { campaignLog } from "@shared/schema";
import { desc } from "drizzle-orm";
import { publishToNostr } from "./nostr-service";
import { PRIOR_ART_CAMPAIGN_SLOTS, BREAKTHROUGH_CAMPAIGN_SLOTS } from "./prior-art-campaign";
import { OWNER_CAMPAIGN_SLOTS, OWNER_CAMPAIGN_SLOT_IDS, buildOwnerCampaignSlots } from "./owner-campaign";
import { getOwnerRegister } from "./founding-owner-service";
import { pool } from "./db";
import { HARDWARE_REVIEW_HOLD, promotionsArePaused } from "@shared/hardware-readiness";
import { encodeCampaignPosition, resolveCampaignPosition } from "./campaign-position";

const TAG = "[NxtCampaign]";
const DEFAULT_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours

// ── Campaign state (exported for API) ────────────────────────────────────────
export interface CampaignState {
  running:      boolean;
  intervalMs:   number;
  nextFireAt:   number | null;
  slotIndex:    number;
  totalFired:   number;
  lastFireAt:   number | null;
  lastStatus:   string;
  channels:     string[];
}

let _state: CampaignState = {
  running:    false,
  intervalMs: DEFAULT_INTERVAL_MS,
  nextFireAt: null,
  slotIndex:  0,
  totalFired: 0,
  lastFireAt: null,
  lastStatus: "not started",
  channels:   [],
};

let _timer: ReturnType<typeof setInterval> | null = null;

export function getCampaignState(): CampaignState & { paused: boolean; pauseReason: string | null } {
  return { ..._state, paused: promotionsArePaused(), pauseReason: promotionsArePaused() ? HARDWARE_REVIEW_HOLD.reason : null };
}

// ── Message slots ─────────────────────────────────────────────────────────────
interface Slot {
  id: number;
  label: string;
  emoji: string;
  telegram: string;  // Telegram HTML
  nostr:    string;  // plain text / Nostr markdown
  tags:     string[];
}

export const SLOTS: Slot[] = [
  {
    id: 0, label: "BTC dip → NXT opportunity", emoji: "⚡",
    telegram: `⚡ <b>BTC is down. That's your signal.</b>

When Bitcoin dips, most people panic. Smart builders do the opposite — they <b>buy NXT</b>.

Why?

🔶 NXT is the <b>native token of NexusOS</b> — a hosted software system with wavelength models and a proposed photonic hardware roadmap. Cryptographic protections remain part of the system.
⚡ 1,000 sats = 1 NXT. Buy dips. Stack physics.
🔒 Stake NXT and earn up to <b>420% APY</b>.
💎 Staking auto-mints <b>WNUSD</b> — a sats-backed stablecoin that funds hardware production.
🪙 Two live Bitcoin Runes: NEXUS•WAVELENGTH (952596:379) + WNSP•BTC (952733:1958)

This isn't speculation. Every NXT funds the Kardashev Type I hardware roadmap.

👉 wnsp.io — buy NXT, stake, earn WNUSD.
#NXT #NexusOS #Bitcoin #WNUSD #Stake`,
    nostr: `⚡ BTC is down. That's your signal.

When Bitcoin dips, smart builders buy NXT — the native token of NexusOS, a physics-based civilization OS.

1,000 sats = 1 NXT
Stake NXT → earn up to 420% APY
Staking auto-mints WNUSD (sats-backed stablecoin)
WNUSD funds real hardware production
Two live Bitcoin Runes on mainnet

Every NXT = a piece of the Kardashev Type I roadmap.

wnsp.io #NXT #NexusOS #Bitcoin #WNUSD`,
    tags: ["NXT","NexusOS","Bitcoin","WNUSD","Stake"],
  },
  {
    id: 1, label: "Staking yields explained", emoji: "🔒",
    telegram: `🔒 <b>NXT Staking — Real Yield, Physics-Backed</b>

Six lock periods. Six yield tiers defined by staking policy; physics does not guarantee investment returns.

<pre>
 Period   APY     WNUSD Auto-Minted
──────────────────────────────────
  7 days  5%      ✅ yes
 14 days  12%     ✅ yes
 30 days  28%     ✅ yes
 90 days  90%     ✅ yes
180 days  200%    ✅ yes
365 days  420%    ✅ yes
</pre>

💡 Every stake auto-mints <b>WNUSD</b> at 1:1 against your sats collateral.
🏭 WNUSD is spent on NexusOS <b>photonic hardware</b> production.
📐 <b>E=hf</b> supports spectral energy calculations, not a physical derivation or guarantee of staking yield.

Stake via Nostr DM: just send <code>!stake 10000 30</code> to the NexusOS bot.

👉 wnsp.io/lightning-wallet
#NXT #Staking #WNUSD #NexusOS #DeFi`,
    nostr: `🔒 NXT Staking — Real Yield, Physics-Backed

Six lock periods. Six yield tiers.

 7 days  →  5% APY
14 days  → 12% APY
30 days  → 28% APY
90 days  → 90% APY
180 days → 200% APY
365 days → 420% APY

Every stake auto-mints WNUSD at 1:1 against sats collateral.
WNUSD funds photonic hardware production.
Yield follows staking policy; E=hf describes photon energy, not investment returns.

DM bot: !stake 10000 30

wnsp.io #NXT #Staking #WNUSD #NexusOS`,
    tags: ["NXT","Staking","WNUSD","NexusOS","DeFi"],
  },
  {
    id: 2, label: "WNUSD stablecoin hardware funding", emoji: "💎",
    telegram: `💎 <b>WNUSD — The Stablecoin That Builds Hardware</b>

Most stablecoins sit idle. <b>WNUSD is different.</b>

🔹 1 WNUSD = 1 sat of real Bitcoin collateral
🔹 Auto-minted when you stake NXT
🔹 Auto-redeemed when you unstake
🔹 Collateral never moves without your approval

<b>What WNUSD funds:</b>
🏭 SNIC — Spectral Node Integration Circuit
📡 PHR-1 — Photonic Harmonic Resonator-1
🌐 Spectral Relay Mesh v1
🔧 WavelengthScript Compiler α

This is a <b>crowdfunded photonic computing roadmap</b> targeting integration around 2032. The VM runs in software today; native chip execution, optical interfaces and end-to-end performance still require development and validation.

👉 Stake NXT. Mint WNUSD. Build the future.
wnsp.io
#WNUSD #NXT #PhotonicComputing #NexusOS #Hardware`,
    nostr: `💎 WNUSD — The Stablecoin That Builds Hardware

1 WNUSD = 1 sat of real Bitcoin collateral
Auto-minted when you stake NXT
Auto-redeemed when you unstake

WNUSD funds:
• SNIC — Spectral Node Integration Circuit
• PHR-1 — Photonic Harmonic Resonator-1
• Spectral Relay Mesh v1
• WavelengthScript Compiler α

Photonic integration target: ~2032, not a guaranteed release. The current VM is software; the hardware interface and native execution require validation.

Stake NXT → Mint WNUSD → Build the future.

wnsp.io #WNUSD #NXT #PhotonicComputing #NexusOS`,
    tags: ["WNUSD","NXT","PhotonicComputing","NexusOS","Hardware"],
  },
  {
    id: 3, label: "Physics-based blockchain intro", emoji: "📐",
    telegram: `📐 <b>WNSP Spectral Models and Software Integrity</b>

Traditional blockchains use SHA-256 — an arbitrary math function.

NexusOS models spectral coordinates using physical equations while retaining cryptographic integrity and server-side authorisation.

⚡ Every address is a wavelength (380–780nm)
📡 Spectral consistency checks do not replace signatures, hashes or sender authorisation
🌈 51,200 configured coordinate combinations — measured optical isolation and capacity remain hardware acceptance requirements
💫 Fee formula: E = hf (Planck's equation — real photon energy)

This isn't a gimmick. When photonic ASICs arrive (~2032), NexusOS nodes run on actual light — not transistors.

<b>NXT is the token of this network.</b> 1,000 sats = 1 NXT.
Two live Bitcoin Runes on mainnet: NEXUS•WAVELENGTH + WNSP•BTC

👉 Read the spec: wnsp.io/hardware-spec
#NexusOS #NXT #WNSP #Physics #Bitcoin`,
    nostr: `📐 WNSP spectral models and software integrity

Traditional blockchains: SHA-256 (arbitrary math)
NexusOS: spectral calculations alongside cryptographic integrity and authorisation

Every address = a wavelength (380–780nm)
Spectral consistency alone does not authenticate a transaction
51,200 configured coordinate combinations, not measured optical capacity
Fee = E=hf (real photon energy)

When photonic ASICs arrive (~2032), NexusOS nodes run on actual light.

NXT is the token of this network.
1,000 sats = 1 NXT
Two live Bitcoin Runes: NEXUS•WAVELENGTH + WNSP•BTC

wnsp.io/hardware-spec #NexusOS #NXT #WNSP #Physics`,
    tags: ["NexusOS","NXT","WNSP","Physics","Bitcoin"],
  },
  {
    id: 4, label: "Nostr DM bot — wallet in your pocket", emoji: "🤖",
    telegram: `🤖 <b>Control Your NexusOS Wallet From Nostr DMs</b>

No app needed. No browser. Just Nostr.

Link your npub at wnsp.io/nostr-bridge, then DM the NexusOS bot:

<code>!balance</code>    — sats + NXT balance
<code>!invoice 50000</code>  — Lightning deposit invoice
<code>!buynxt 10000</code>   — swap sats → NXT
<code>!stake 10000 30</code> — stake for 28% APY + WNUSD

Works on Damus, Amethyst, Snort — any NIP-04 compatible client.

⚡ Physics-based wallet. Censorship-proof addressing. Real yield.

👉 wnsp.io/nostr-bridge
#NXT #Nostr #Lightning #Bitcoin #NexusOS`,
    nostr: `🤖 Control your NexusOS wallet from Nostr DMs

Link your npub → wnsp.io/nostr-bridge
Then DM the bot:

!balance        → sats + NXT
!invoice 50000  → Lightning invoice
!buynxt 10000   → sats → NXT
!stake 10000 30 → 28% APY + WNUSD

Works on Damus, Amethyst, Snort.

Physics-based wallet. Censorship-proof. Real yield.

wnsp.io/nostr-bridge #NXT #Nostr #Lightning #NexusOS`,
    tags: ["NXT","Nostr","Lightning","Bitcoin","NexusOS"],
  },
  {
    id: 5, label: "Kardashev Type I mission", emoji: "🚀",
    telegram: `🚀 <b>NexusOS — Blueprint for a Kardashev Type I Civilisation</b>

Kardashev Type I: a civilisation that harnesses the full energy output of its home planet.

NexusOS is the operating system for that transition.

🌐 WNSP Protocol — wavelength-based addressing (no DNS, no IP)
🔆 51,200 photonic channels — ready for optical hardware
💰 NXT token — physics-priced, sats-settled
💎 WNUSD — stablecoin funding the hardware stack
🪙 Two live Bitcoin Runes: NEXUS•WAVELENGTH (952596:379) + WNSP•BTC (952733:1958)
🤖 AI Kernel — 6-phase boot, spectral authority bands
📡 Photonic computing roadmap — ~2032 hardware target

<b>Every NXT you hold is a stake in this mission.</b>

Buy NXT when BTC dips. Stake for yield. Fund hardware. Build civilisation.

👉 wnsp.io
#NexusOS #NXT #KardashevTypeI #WNUSD #Photonics #Bitcoin`,
    nostr: `🚀 NexusOS — Blueprint for a Kardashev Type I Civilisation

Kardashev Type I: full planetary energy harnessing.

NexusOS is the OS for that transition:

• WNSP — wavelength-based addressing (no DNS/IP)
• 51,200 photonic channels
• NXT — physics-priced, sats-settled
• WNUSD — stablecoin → hardware funding
• Bitcoin Runes: NEXUS•WAVELENGTH + WNSP•BTC (mainnet)
• AI Kernel — spectral authority bands
• Photonic hardware target ~2032

Every NXT = a stake in this mission.

Buy the dip. Stake. Fund hardware. Build civilisation.

wnsp.io #NexusOS #NXT #KardashevTypeI #WNUSD #Photonics`,
    tags: ["NexusOS","NXT","KardashevTypeI","WNUSD","Photonics","Bitcoin"],
  },
  {
    id: 6, label: "Ordinals — WNSP inscribed on Bitcoin", emoji: "🪬",
    telegram: `🪬 <b>NexusOS Physics — Permanently Inscribed on Bitcoin</b>

Every Bitcoin block is a permanent ledger. Every Ordinal inscription is immutable data — forever.

NexusOS has inscribed its core specifications onto the Bitcoin base layer via Ordinals:

📜 <b>WNSP Protocol spec</b> — wavelength-based addressing
🔮 <b>WavelengthScript Compiler α</b> — the language of photonic hardware
🌈 <b>51,200 Ψ channel map</b> — the Hilbert space routing table
🔬 <b>Compression State Theory</b> — the physics underpinning it all

<b>Why Ordinals?</b> The physics spec must outlast any server. Inscribed on Bitcoin it cannot be censored, altered, or deleted — guaranteed by proof-of-work.

NXT is the token that funds expansion of this inscribed civilisation OS.
1,000 sats = 1 NXT. Stack physics.

👉 wnsp.io/hardware-spec
#Ordinals #Bitcoin #NXT #NexusOS #WNSP #Inscription`,
    nostr: `🪬 NexusOS physics — permanently inscribed on Bitcoin via Ordinals

Every Ordinal is immutable data, secured by proof-of-work forever.

Inscribed:
• WNSP Protocol spec — wavelength-based addressing
• WavelengthScript Compiler α
• 51,200 Ψ channel map (Hilbert space routing)
• Compression State Theory

Why inscribe? Physics specs must outlast any server. Bitcoin makes them uncensorable, unalterable, permanent.

NXT funds the expansion of this inscribed civilisation OS.
1,000 sats = 1 NXT

wnsp.io/hardware-spec #Ordinals #Bitcoin #NXT #NexusOS #WNSP`,
    tags: ["Ordinals","Bitcoin","NXT","NexusOS","WNSP","Inscription"],
  },
  {
    id: 7, label: "Two live Bitcoin Runes", emoji: "🌈",
    telegram: `🌈 <b>NexusOS Has Two Live Bitcoin Runes on Mainnet</b>

Not one. Two. Both etched. Both permanent.

🔶 <b>NEXUS•WAVELENGTH</b> — Rune ID 952596:379
Open mint · 21 trillion total supply · 1,000 Ψ per mint · 100 NXT mint cost
The spectral wavelength token of the NexusOS ecosystem.

⚡ <b>WNSP•BTC</b> — Rune ID 952733:1958
100% premined · 21 billion supply · mirrors NXT exactly
The on-chain Bitcoin counterpart to the NXT physics token.

<b>Why Runes and not BRC-20?</b>
Runes live in Bitcoin's UTXO set — no inscription indexer, no ord node, no side-chain.
Every token is secured directly by Bitcoin proof-of-work. PSBT-compatible. Atomic-swap ready.

Both are AGPL-3.0. Both are live on Bitcoin mainnet.

Mint NEXUS•WAVELENGTH → wnsp.io/rune-mint
Full spec → wnsp.io/rune-etching

1,000 sats = 1 NXT · Stack physics.
#NexusWavelength #WnspBTC #Runes #Bitcoin #NXT #NexusOS`,
    nostr: `🌈 NexusOS has two live Bitcoin Runes on mainnet

NEXUS•WAVELENGTH — Rune ID 952596:379
Open mint · 21T supply · 1,000 Ψ per mint · 100 NXT cost

WNSP•BTC — Rune ID 952733:1958
100% premined · 21B supply · mirrors NXT exactly

Why Runes (not BRC-20)?
Runes live in Bitcoin's UTXO set — no side-chain, no indexer.
Every token secured by proof-of-work. PSBT + atomic-swap ready.

Both AGPL-3.0. Both live on mainnet.

Mint → wnsp.io/rune-mint

#NexusWavelength #WnspBTC #Runes #Bitcoin #NXT #NexusOS`,
    tags: ["NexusWavelength","WnspBTC","Runes","Bitcoin","NXT","NexusOS"],
  },
  {
    id: 8, label: "Developer API — build on the physics web", emoji: "🛠️",
    telegram: `🛠️ <b>Build on the Physics Web — NexusOS Developer API</b>

NexusOS now has a public developer API. Every call has a real wavelength, energy cost, and spectral address.

<b>What you can build:</b>
📡 CE-encode any text to a spectral fingerprint (λ, Ψ, energy)
🌈 Resolve spectral channels for any user — Ψ(wdm, oam, pol)
💰 Query physics-priced fee schedules — E=hf governs every action
📨 Send WNSP messages between spectral addresses
🪙 Query live rune metadata — NEXUS•WAVELENGTH + WNSP•BTC

<b>Install the SDK:</b>
<code>npm install nexusos-ce-encoder</code>
<code>pip install git+https://github.com/nexusosdaily-code/NexusOS#subdirectory=packages/ce-encoder-py</code>

Both packages published. Bit-identical output. AGPL-3.0.

API key: 5,000 sats flat fee · no monthly subscription · pay per action with physics fees.

👉 wnsp.io/developer
#NexusOS #NXT #WNSP #API #Developer #Bitcoin`,
    nostr: `🛠️ Build on the Physics Web — NexusOS Developer API is live

Every API call has a real wavelength, energy cost, and spectral address.

Endpoints:
• GET /api/dev/ce-encode?text=… — spectral fingerprint for any text
• GET /api/dev/physics/:user — Ψ channel + fee schedule
• GET /api/dev/wallet — balance + transactions
• GET /api/dev/rune — live rune metadata
• POST /api/dev/message — send between spectral addresses

Install:
npm install nexusos-ce-encoder
pip install git+https://github.com/nexusosdaily-code/NexusOS#subdirectory=packages/ce-encoder-py

API key: 5,000 sats flat fee. No subscription.

wnsp.io/developer #NexusOS #NXT #WNSP #API #Developer`,
    tags: ["NexusOS","NXT","WNSP","API","Developer","Bitcoin"],
  },
  {
    id: 10, label: "P2P transmission how-to", emoji: "📡",
    telegram: `📡 <b>How to Transmit Data Over the WNSP Spectral Network</b>

NexusOS has a working P2P data layer — no cloud, no DNS, no middlemen. Just physics.

<b>Step 1 — Go to the Transmission Console</b>
👉 wnsp.io/transmission

<b>Step 2 — Compose your payload</b>
Type any text or upload a file (video, image, binary).
NexusOS automatically CE-encodes your content to a unique wavelength λ and Ψ channel based on the actual data.

<b>Step 3 — Inspect the spectral analysis</b>
📊 Wavelength distribution (which λ bands your content occupies)
⚡ Total energy in Joules (E=hf per character)
💰 Estimated NXT cost (fee = base × E_sender / E_ref)

<b>Step 4 — Transmit</b>
Click <b>Transmit</b>. Watch your data propagate as photons through the simulated fibre channel.
On completion you receive a <b>Spectral Receipt</b> — a permanent on-chain ordinal recording your Ψ address, λ, timestamp, and content hash.

<b>Step 5 — Find your data</b>
Go to wnsp.io/spectral-workspace, tune to your wavelength, and retrieve it.
Anyone with the λ address can find your transmission. No account required to read.

This is not a simulation of what's coming — it's the architecture running today on silicon, ready to migrate to photonic hardware in ~2032. No rewrite needed.

👉 wnsp.io/transmission
#NexusOS #P2P #WNSP #Photonics #Transmission #Bitcoin`,
    nostr: `📡 How to transmit data over the WNSP spectral network — step by step

NexusOS has a working P2P data layer. No cloud. No DNS. No middlemen.

Step 1 → wnsp.io/transmission
Step 2 → Type text or upload a file. NexusOS CE-encodes it to a unique wavelength λ and Ψ(wdm,oam,pol) channel.
Step 3 → Inspect the spectral analysis: wavelength distribution, total energy E=hf, estimated NXT fee.
Step 4 → Click Transmit. Your data propagates as photons. On completion: Spectral Receipt — permanent on-chain ordinal with your λ, Ψ, and content hash.
Step 5 → Retrieve at wnsp.io/spectral-workspace — tune to your wavelength.

51,200 orthogonal channels. Physics addressing. No account required to read.

This architecture runs on silicon today. Migrates to photonic hardware ~2032. Zero rewrite.

wnsp.io/transmission #NexusOS #P2P #WNSP #Photonics`,
    tags: ["NexusOS","P2P","WNSP","Photonics","Transmission","Bitcoin"],
  },
  {
    id: 11, label: "Blockchain owner recruitment", emoji: "🏗️",
    telegram: `🏗️ <b>Blockchain Developer-Owners Wanted — NexusOS</b>

Owners, not employees. The blockchain is live. The hardware spec is published (AGPL-3.0).

<b>Try the encoder first — see that the physics is real:</b>
<code>npm install nexusos-ce-encoder</code>

Then tweet it. Every install helps Google index the project.

🌐 Language spec: wavelengthscript.dev
📄 Hardware spec: wnsp.io/hardware-spec
🔗 Live system: wnsp.io

<b>What you'd own:</b>
• WNSP physics-based consensus layer (wavelength-validated blocks, not hash-based)
• NXT token economics (21 billion supply, 8 decimals, physics-fee model)
• Wallet + governance infrastructure (11 live protocol parameters, spectral authority bands)
• P2P mesh networking layer

<b>What ownership means:</b>
• Protocol revenue share — not a salary
• Token allocation from orbital treasury
• Full architectural authority over the chain
• Your name on a spec running on photonic hardware ~2032

<b>The loop:</b> blockchain liquidity → platform revenue → hardware manufacturing → photonic validation → network value. Circular.

💬 DM: @wnsptech on X

If you want to build something that outlasts every software system alive today — this is it.

#NexusOS #Blockchain #Bitcoin #OpenSource #Photonics #Hiring`,
    nostr: `🏗️ Blockchain developer-owners wanted — NexusOS.

Owners, not employees. The blockchain is live. The physics is real.

Try the encoder first:
npm install nexusos-ce-encoder

Then tweet it. Every install helps Google index the project.

Language spec → wavelengthscript.dev
Hardware spec → wnsp.io/hardware-spec

What you'd own:
→ WNSP physics-based consensus layer (wavelength-validated blocks, not hash)
→ NXT token economics (21B supply, 8 decimals, physics-fee model)
→ Wallet + governance infrastructure
→ P2P mesh networking layer

What ownership means:
→ Protocol revenue share (not a salary)
→ Token allocation from orbital treasury
→ Full architectural authority over the chain
→ Your name on a spec running on photonic hardware ~2032

The loop: blockchain liquidity → platform revenue → hardware manufacturing → photonic validation → network value.

DM: @wnsptech on X

#NexusOS #Blockchain #Bitcoin #OpenSource #Photonics`,
    tags: ["NexusOS","Blockchain","Bitcoin","OpenSource","Photonics","Hiring"],
  },
  {
    id: 12, label: "WavelengthScript live — compile in your browser", emoji: "⚙️",
    telegram: `⚙️ <b>WavelengthScript — Compile and Run in Your Browser Right Now</b>

No install. No setup. Just open the page and run physics-native code.

<code>// Every function lives at a wavelength
@emit(547.3nm, Ψ(53,12,H))
fn greet(name: @495nm String) {
  let f = C / (547.3 * 1e-9);  // Hz
  let e = H * f;                // J = hf
  transmit(e, to: name.channel);
}</code>

What happens when you compile this?
⚡ Each function gets a spectral address — derived from E=hf, not assigned arbitrarily
📡 Each variable lives at a wavelength band (AUTH=437nm, LOGIC=540nm, EVENT=612nm)
🌈 The bytecode is a sequence of photon-energy instructions — PUSH, EMIT, RECV, HALT
🖥️ The WNSP VM executes it step-by-step with Ψ registers as spectral memory

<b>Try it:</b> wnsp.io/ce-se-pipeline
<b>Run bytecode:</b> wnsp.io/wnsp-vm
<b>Language spec:</b> wavelengthscript.dev

Zero account needed. Open source. AGPL-3.0.

#WavelengthScript #NexusOS #WNSP #Physics #Developer #OpenSource`,
    nostr: `⚙️ WavelengthScript — compile and run in your browser right now

No install. No setup.

@emit(547.3nm, Ψ(53,12,H))
fn greet(name: @495nm String) {
  let f = C / (547.3 * 1e-9);
  let e = H * f;
  transmit(e, to: name.channel);
}

What happens when you compile this:
→ Functions get deterministic software spectral addresses using a versioned encoding profile
→ Variables use spectral labels: AUTH=470nm, LOGIC=540nm, EVENT=612nm
→ Bytecode = photon-energy instructions: PUSH, EMIT, RECV, HALT
→ WNSP VM executes step-by-step with Ψ registers as spectral memory

Try: wnsp.io/ce-se-pipeline
VM:  wnsp.io/wnsp-vm
Spec: wavelengthscript.dev

No account. Open source. AGPL-3.0.

#WavelengthScript #NexusOS #WNSP #Physics #Developer`,
    tags: ["WavelengthScript","NexusOS","WNSP","Physics","Developer","OpenSource"],
  },
  {
    id: 13, label: "One curl — no account, no key", emoji: "🔌",
    telegram: `🔌 <b>CE-Encode Anything — No Account, No API Key, One curl</b>

NexusOS has a public endpoint. No registration required.

<code>curl "https://wnsp.io/api/dev/public/ce-encode?text=hello"</code>

Returns:
<code>{
  "summary": {
    "avgWavelength": 534.7,
    "avgBand": "LOGIC",
    "avgPsiChannel": "Ψ(49,18,V)",
    "totalEnergy": 1.86e-18,
    "charCount": 5
  },
  "chars": [
    { "char": "h", "wavelength": 508.9, "band": "STREAM", "psiChannel": "Ψ(41,5,H)" },
    ...
  ]
}</code>

20 requests/hour free. Need more? API key = 5,000 sats flat, no subscription.

<b>What this is useful for:</b>
🔍 Spectral fingerprinting for any text, file name, or identifier
📡 Generating deterministic Ψ channel addresses from content
⚡ Physics-priced routing — know the energy cost before you send
🧪 Testing your WavelengthScript programs without a full account

Install the SDK locally: <code>npm install nexusos-ce-encoder</code>

👉 wnsp.io/developer
#NexusOS #WNSP #API #Developer #Bitcoin #Physics`,
    nostr: `🔌 CE-encode anything — no account, no key, one curl

curl "https://wnsp.io/api/dev/public/ce-encode?text=hello"

→ avgWavelength: 534.7 nm
→ avgBand: LOGIC
→ avgPsiChannel: Ψ(49,18,V)
→ totalEnergy: 1.86e-18 J

20 requests/hour free.
API key = 5,000 sats flat for unlimited access.

Useful for:
• Spectral fingerprinting any text or identifier
• Generating deterministic Ψ channel addresses from content
• Knowing the physics energy cost before you transmit
• Testing WavelengthScript programs

SDK: npm install nexusos-ce-encoder

wnsp.io/developer #NexusOS #WNSP #API #Developer #Physics`,
    tags: ["NexusOS","WNSP","API","Developer","Bitcoin","Physics"],
  },
  {
    id: 14, label: "What is Ψ(52,3,V)?", emoji: "🌈",
    telegram: `🌈 <b>What Is Ψ(52,3,V)?</b>

Every NexusOS address looks like this: <code>Ψ(wdm, oam, pol)</code>

This isn't random. It's a coordinate in a 51,200-channel Hilbert space.

🔵 <b>WDM (wavelength-division multiplexing)</b> — which colour of light: 1–128 bands, 380–780nm
🔁 <b>OAM (orbital angular momentum)</b> — which spin mode: 1–100 twists
↕️ <b>Pol (polarisation)</b> — which orientation: H (horizontal) or V (vertical)

<b>Total channels: 256 × 50 × 2 × 2 = 51,200</b>

Why does this matter?
⟨Ψᵢ|Ψⱼ⟩ = 0 — every channel is <b>orthogonal by quantum mechanics</b>. Not by software. Two transmissions on different channels cannot interfere — guaranteed by physics, not policy.

<b>How your Ψ channel is derived:</b>
<code>wdm = hash(username) → nm band
oam = hash(username) → spin mode  
pol = hash(username) % 2 → H or V</code>

Your Ψ channel is your physics identity. It determines your fee multiplier, your authority band, and your address on the network.

Find yours: wnsp.io (login → profile)

#NexusOS #WNSP #Physics #Photonics #Quantum #Bitcoin`,
    nostr: `🌈 What is Ψ(52,3,V)?

Every NexusOS address = Ψ(wdm, oam, pol)

WDM  = wavelength-division: which colour of light (1–128, 380–780nm)
OAM  = orbital angular momentum: which spin mode (1–100)
Pol  = polarisation: H (horizontal) or V (vertical)

Total channels: 256 × 50 × 2 × 2 = 51,200

⟨Ψᵢ|Ψⱼ⟩ = 0
Every channel is orthogonal by quantum mechanics — not software.
Two transmissions on different channels cannot interfere.
Guaranteed by physics, not policy.

Your Ψ channel is derived from your username via CE hash:
→ wdm = nm band from CE(username)
→ oam = spin from char sum % 100
→ pol = char count even/odd

It's your physics identity. Determines fee, authority, address.

wnsp.io → profile to see yours

#NexusOS #WNSP #Physics #Photonics #Quantum`,
    tags: ["NexusOS","WNSP","Physics","Photonics","Quantum","Bitcoin"],
  },
  {
    id: 15, label: "CE→SE→Bytecode→Execute — the full pipeline", emoji: "🔬",
    telegram: `🔬 <b>The Full Pipeline: Any Language → WavelengthScript → Bytecode → Execute</b>

NexusOS has a 4-stage pipeline that runs in your browser:

<b>Stage 1 — Paste any code</b>
Python, JavaScript, Rust — doesn't matter. Paste it in.

<b>Stage 2 — CE Transpile → WavelengthScript</b>
Each function, variable, and class gets its physics address computed.
<code>def compute(x):  →  @emit(547.3nm, Ψ(53,12,H)) fn compute(@534nm x)</code>

<b>Stage 3 — Compile → Bytecode</b>
WavelengthScript compiles to WNSP bytecode: energy-stamped instructions.
<code>PUSH_WAVELENGTH 547.3
CALL_CHANNEL Ψ(53,12,H)
EMIT_PHOTON 3.63e-19</code>

<b>Stage 4 — Execute in WNSP VM</b>
The browser-native VM steps through each instruction. Ψ registers hold state. Every operation has a measurable energy cost in Joules.

This is not a simulation of some future system. This is the architecture that will migrate directly to photonic ASICs ~2032. No rewrite needed — it already speaks the language of light.

👉 wnsp.io/ce-se-pipeline — try it now, no account needed

#NexusOS #WNSP #WavelengthScript #Physics #Developer #Photonics`,
    nostr: `🔬 The full pipeline: any language → WavelengthScript → bytecode → execute

4 stages, runs in your browser:

Stage 1: paste Python / JS / Rust
Stage 2: CE transpile → WavelengthScript
  def compute(x) → @emit(547.3nm, Ψ(53,12,H)) fn compute(@534nm x)
Stage 3: compile → WNSP bytecode
  PUSH_WAVELENGTH 547.3
  CALL_CHANNEL Ψ(53,12,H)
  EMIT_PHOTON 3.63e-19
Stage 4: execute in WNSP VM
  Ψ registers hold state. Every op has a Joule cost.

Not a simulation. This architecture migrates to photonic ASICs ~2032 with zero rewrite. It already speaks in light.

Try now: wnsp.io/ce-se-pipeline

#NexusOS #WNSP #WavelengthScript #Physics #Developer #Photonics`,
    tags: ["NexusOS","WNSP","WavelengthScript","Physics","Developer","Photonics"],
  },
  {
    id: 16, label: "PHR-1 hardware milestone — Coiltek prototypes", emoji: "🛠",
    telegram: `🛠 <b>NexusOS hardware milestone: PHR-1 prototypes built</b>

Our first physical PHR-1 bifilar toroid coils are real. Coiltek Pty Ltd in South Australia manufactured and electrically tested <b>three NEX-0589-PROTO-001 units</b> on 27 July 2026. <b>All three passed</b> the reported electrical checks.

Measured at 1 kHz / 1.0 V: average inductance approximately <b>62.2 μH</b>, with DC resistance approximately <b>295 mΩ</b>. This is a manufactured and tested coil prototype — not a claim that the full photonic hardware or proposed ZERO-G behavior has been demonstrated.

The PHR-1 resonator is one step in our hardware build, alongside the planned Syncbox controller and future photonic components. See the prototype record, drawing and test results:

👉 https://wnsp.io/hardware-spec#proto001

#NexusOS #PHR1 #Hardware #Coiltek #WNSP`,
    nostr: `🛠 NexusOS hardware milestone: PHR-1 prototypes built

Coiltek Pty Ltd in South Australia manufactured and electrically tested three NEX-0589-PROTO-001 bifilar toroid coils on 27 July 2026. All three passed the reported electrical checks.

At 1 kHz / 1.0 V: average inductance ~62.2 μH; DC resistance ~295 mΩ.

This is a tested coil prototype, not a demonstration of the full photonic hardware or proposed ZERO-G behavior. Next steps include the Syncbox controller and future photonic components.

Prototype record, drawing and test results: https://wnsp.io/hardware-spec#proto001

#NexusOS #PHR1 #Hardware #Coiltek #WNSP`,
    tags: ["NexusOS", "PHR1", "Hardware", "Coiltek", "WNSP"],
  },
  ...PRIOR_ART_CAMPAIGN_SLOTS,
  ...BREAKTHROUGH_CAMPAIGN_SLOTS,
  ...OWNER_CAMPAIGN_SLOTS,
];

// Resolve owner names from the committed transfer, never from a pending request.
export async function resolveCampaignSlot(slot: Slot): Promise<Slot> {
  if (!(OWNER_CAMPAIGN_SLOT_IDS as readonly number[]).includes(slot.id)) return slot;
  const register = await getOwnerRegister(pool);
  return buildOwnerCampaignSlots(register).find((entry) => entry.id === slot.id)!;
}

// ── Telegram channel sender ───────────────────────────────────────────────────
async function sendTelegram(text: string): Promise<{ ok: boolean; messageId?: number; error?: string }> {
  if (promotionsArePaused()) return { ok: false, error: HARDWARE_REVIEW_HOLD.reason };
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, error: "TELEGRAM_BOT_TOKEN not set" };

  // @troglodytememe (wnsp.io channel) — confirmed numeric ID
  const chatId = "-1002572762871";

  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: false }),
    });
    const d = await r.json();
    if (!r.ok) return { ok: false, error: d.description ?? `HTTP ${r.status}` };
    return { ok: true, messageId: d.result?.message_id };
  } catch (e: any) {
    return { ok: false, error: e.message };
  }
}

// ── Discord webhook sender ────────────────────────────────────────────────────
async function sendDiscord(text: string): Promise<{ ok: boolean; error?: string }> {
  if (promotionsArePaused()) return { ok: false, error: HARDWARE_REVIEW_HOLD.reason };
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return { ok: false, error: "DISCORD_WEBHOOK_URL not set" };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "NexusOS",
        avatar_url: "https://wnsp.io/nexusos-icon.png",
        content: text.replace(/<b>(.*?)<\/b>/g, "**$1**").replace(/<[^>]+>/g, ""),
      }),
    });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e.message };
  }
}

// ── Nostr sender ─────────────────────────────────────────────────────────────
async function sendNostr(slot: Slot): Promise<{ ok: boolean; eventId?: string; relays?: string[]; error?: string }> {
  if (promotionsArePaused()) return { ok: false, error: HARDWARE_REVIEW_HOLD.reason };
  try {
    const result = await publishToNostr({
      kind:    "note",
      content: slot.nostr,
      tags:    slot.tags.map(t => ["t", t]),
    });
    if (result.relays.length === 0) {
      return { ok: false, eventId: result.id, relays: [], error: "0 relays accepted — event not propagated" };
    }
    return { ok: true, eventId: result.id, relays: result.relays };
  } catch (e: any) {
    return { ok: false, error: e.message };
  }
}

// ── Fire one campaign tick ───────────────────────────────────────────────────
// ── Event-driven broadcast (fires immediately, not on schedule) ───────────────
export async function fireEventBroadcast(opts: {
  emoji:     string;
  title:     string;
  body:      string;
  hashtags:  string[];
}): Promise<{ tg: any; nostr: any; discord: any }> {
  if (promotionsArePaused()) {
    const blocked = { ok: false, error: HARDWARE_REVIEW_HOLD.reason };
    return { tg: blocked, nostr: blocked, discord: blocked };
  }
  const tags = opts.hashtags.map(t => `#${t}`).join(" ");
  const tgText      = `${opts.emoji} <b>${opts.title}</b>\n\n${opts.body}\n\n${tags}`;
  const nostrText   = `${opts.emoji} ${opts.title}\n\n${opts.body}\n\n${tags}`;
  const discordText = `${opts.emoji} **${opts.title}**\n\n${opts.body}\n\n${tags}`;

  const slot: Slot = {
    id: -1, label: opts.title, emoji: opts.emoji,
    telegram: tgText, nostr: nostrText, tags: opts.hashtags,
  };

  const [tgRes, nsRes, dcRes] = await Promise.allSettled([
    sendTelegram(tgText),
    sendNostr(slot),
    sendDiscord(discordText),
  ]);

  const tg      = tgRes.status === "fulfilled" ? tgRes.value : { ok: false, error: String((tgRes as any).reason) };
  const nostr   = nsRes.status === "fulfilled" ? nsRes.value : { ok: false, error: String((nsRes as any).reason) };
  const discord = dcRes.status === "fulfilled" ? dcRes.value : { ok: false, error: String((dcRes as any).reason) };

  console.log(`${TAG} EventBroadcast "${opts.title}" — tg:${tg.ok} nostr:${nostr.ok} discord:${discord.ok}`);
  return { tg, nostr, discord };
}

export async function fireCampaignSlot(slotIndex?: number): Promise<{ slot: Slot; tg: any; nostr: any }> {
  if (promotionsArePaused()) throw new Error(HARDWARE_REVIEW_HOLD.reason);
  let slot: Slot;
  let idx: number;

  if (slotIndex !== undefined) {
    // Frontend passes slot.id (the id property), not an array index
    const found = SLOTS.findIndex(s => s.id === slotIndex);
    if (found === -1) throw new Error(`Slot id ${slotIndex} not found in SLOTS`);
    idx  = found;
    slot = SLOTS[found];
  } else {
    idx  = _state.slotIndex % SLOTS.length;
    slot = SLOTS[idx];
  }

  if ((OWNER_CAMPAIGN_SLOT_IDS as readonly number[]).includes(slot.id)) {
    const register = await getOwnerRegister(pool);
    if (!register.replacementComplete) {
      if (slotIndex !== undefined) throw new Error("Owner announcements await the completed seat 1 transfer");
      // A pending gift must not stop the rest of the scheduled campaign.
      _state.slotIndex = idx + 1;
      console.log(`${TAG} Skipping owner announcement — seat 1 transfer is pending`);
      return { slot, tg: { ok: false, error: "Owner transfer pending" }, nostr: { ok: false, error: "Owner transfer pending" } };
    }
    slot = buildOwnerCampaignSlots(register).find((entry) => entry.id === slot.id)!;
  }
  console.log(`${TAG} Firing slot id=${slot.id} [arr:${idx}] — "${slot.label}"`);

  const discordText = `${slot.emoji} **${slot.label}**\n\n${slot.telegram.replace(/<b>(.*?)<\/b>/g, "**$1**").replace(/<[^>]+>/g, "")}`;

  const [tg, ns, dc] = await Promise.allSettled([
    sendTelegram(slot.telegram),
    sendNostr(slot),
    sendDiscord(discordText),
  ]);

  const tgRes    = tg.status === "fulfilled" ? tg.value : { ok: false, error: String(tg.reason) };
  const nsRes    = ns.status === "fulfilled" ? ns.value : { ok: false, error: String(ns.reason) };
  const dcRes    = dc.status === "fulfilled" ? dc.value : { ok: false, error: String(dc.reason) };
  const anyOk    = tgRes.ok || nsRes.ok || dcRes.ok;
  const channel  = tgRes.ok && nsRes.ok ? "both" : tgRes.ok ? "telegram" : nsRes.ok ? "nostr" : "none";
  const errMsg   = [!tgRes.ok && `TG: ${tgRes.error}`, !nsRes.ok && `Nostr: ${nsRes.error}`].filter(Boolean).join(" | ") || undefined;

  // Persist log
  try {
    await db.insert(campaignLog).values({
      slot:        encodeCampaignPosition(slot.id),
      channel,
      status:      anyOk ? "ok" : "error",
      errorMsg:    errMsg ?? null,
      nostrEventId: nsRes.eventId ?? null,
      telegramMsgId: tgRes.messageId ?? null,
    });
  } catch (e: any) { console.warn(`${TAG} log insert failed:`, e.message); }

  // Advance slot pointer
  if (slotIndex === undefined) _state.slotIndex = (idx + 1) % SLOTS.length;
  _state.totalFired++;
  _state.lastFireAt  = Date.now();
  _state.lastStatus  = anyOk ? `ok — slot ${idx} "${slot.label}"` : `error — ${errMsg}`;

  console.log(`${TAG} Slot ${idx} done — TG:${tgRes.ok ? "✓" : "✗"} Nostr:${nsRes.ok ? "✓" : "✗"} Discord:${dcRes.ok ? "✓" : "✗"}`);
  return { slot, tg: tgRes, nostr: nsRes, discord: dcRes } as any;
}

// ── Start / stop ─────────────────────────────────────────────────────────────

/** Resume after the saved identity; non-negative historical rows remain indices. */
async function resumeSlotIndex(): Promise<void> {
  try {
    const rows = await db.select({ slot: campaignLog.slot })
      .from(campaignLog)
      .orderBy(desc(campaignLog.sentAt), desc(campaignLog.id))
      .limit(1);
    if (rows.length > 0) {
      const lastSlot = rows[0].slot;
      const lastIndex = resolveCampaignPosition(lastSlot, SLOTS);
      // Removed/invalid identities cannot be inferred: restart at the beginning.
      _state.slotIndex = lastIndex < 0 ? 0 : (lastIndex + 1) % SLOTS.length;
      if (lastIndex < 0) console.warn(`${TAG} Saved campaign position ${lastSlot} is no longer in the catalogue; restarting at slot 0`);
      console.log(`${TAG} Resuming from slot ${_state.slotIndex} (last sent: ${lastSlot})`);
    }
  } catch (e: any) {
    console.warn(`${TAG} Could not resume slot index:`, e.message);
  }
}

export function startNxtCampaignAgent(intervalMs?: number) {
  if (promotionsArePaused()) {
    stopNxtCampaignAgent();
    _state.lastStatus = HARDWARE_REVIEW_HOLD.reason;
    return;
  }
  if (_timer) return;
  if (process.env.NXT_CAMPAIGN_DISABLED === "true") {
    console.log(`${TAG} Disabled via NXT_CAMPAIGN_DISABLED=true`);
    return;
  }

  const parsedMs = parseInt(process.env.NXT_CAMPAIGN_INTERVAL_MS ?? "0") || 0;
  const ms = intervalMs ?? (parsedMs > 0 ? parsedMs : DEFAULT_INTERVAL_MS);
  _state.intervalMs = ms;

  const nostrOk = !!process.env.NOSTR_NSEC;
  _state.channels = [
    process.env.TELEGRAM_BOT_TOKEN ? `Telegram → @troglodytememe (wnsp.io)` : null,
    nostrOk ? "Nostr" : null,
  ].filter(Boolean) as string[];

  _state.running    = true;
  _state.nextFireAt = Date.now() + ms;

  // Restore slot position from DB before starting the timer
  resumeSlotIndex().then(() => {
    console.log(`${TAG} Started — interval ${ms / 60000}min · next slot: ${_state.slotIndex} · channels: ${_state.channels.join(", ")}`);
  });

  _timer = setInterval(async () => {
    _state.nextFireAt = Date.now() + ms;
    await fireCampaignSlot().catch(e => console.error(`${TAG} tick error:`, e.message));
  }, ms);
}

export function stopNxtCampaignAgent() {
  if (_timer) { clearInterval(_timer); _timer = null; }
  _state.running   = false;
  _state.nextFireAt = null;
  console.log(`${TAG} Stopped`);
}

export async function getCampaignHistory(limit = 30) {
  try {
    const rows = await db.select().from(campaignLog)
      .orderBy(desc(campaignLog.sentAt), desc(campaignLog.id)).limit(limit);
    // The admin UI and existing API callers still consume slot as an array index.
    return rows.map(row => ({ ...row, slot: resolveCampaignPosition(row.slot, SLOTS) }));
  } catch { return []; }
}
