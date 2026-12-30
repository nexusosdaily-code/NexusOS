/**
 * SEO metadata injection for NexusOS
 *
 * Injects host-aware and route-aware metadata into the static HTML shell
 * so crawlers that do not execute JavaScript receive correct titles,
 * descriptions, canonicals, Open Graph, Twitter Card, and JSON-LD data.
 */

/** Canonical Ψ channel count: 256 WDM × 50 OAM × 2 POL × 2 DIR = 51,200.
 *  Update this constant when the channel model changes — it is the single
 *  source of truth for all server-injected metadata and fallback HTML. */
import { LIVE_ACT_ROUTES, RESEARCH_EVIDENCE } from "@shared/research-evidence";
import { WLS_PIPELINE_META } from "@shared/wls-pipeline-meta";
import verifierDisclosure from "@shared/nexusos-verifier-disclosure.json";
import { LIVE_DEVICE_FIELD_TESTS as fieldTests } from "@shared/live-device-field-tests";
import { LIVE_BROADCAST_HISTORY as broadcastHistory } from "@shared/live-broadcast-history";
import { HARDWARE_STATUS } from "@shared/wnsp-model";
import { RESEARCH_PAGE_META, researchPageMeta } from "@shared/research-page-meta";
import { HARDWARE_REFERENCE_SYSTEM, HARDWARE_RELEASE_GATES, HARDWARE_EVIDENCE_CORRECTION } from "@shared/hardware-readiness";
import { PROJECT_DISTINCTION, PRIORITY_BOUNDARY, RELATED_WORK, PROJECT_FOCUS, PROJECT_HORIZON, PROJECT_EVIDENCE_PRINCIPLE } from "@shared/research-positioning";
import { WLS_PROTOCOL_DISCLOSURE } from "@shared/wls-protocol-disclosure";
import { SPECTRAL_GAP_PREPRINT, SPECTRAL_GAP_ESTABLISHED_LAYERS, SPECTRAL_GAP_BOUNDARIES, SPECTRAL_GAP_DIRECTIONS } from "@shared/wls-spectral-gap-research-record";
const PSI_CHANNELS = "51,200";
const PSI_CHANNEL_FORMULA = "256 WDM × 50 OAM × 2 POL × 2 DIR";

interface PageMeta {
  title: string;
  description: string;
  canonical: string;
  ogTitle?: string;
  ogDescription?: string;
  ogSiteName?: string;
  /** Domain-specific Open Graph / Twitter image URL. Falls back to the NexusOS base image. */
  ogImage?: string;
  /**
   * Open Graph type for this page. Defaults to "website".
   * Use "article" for theory, proof, and documentation pages.
   * Use "product" for hardware product pages (SNIC, PHR-1, etc.).
   */
  ogType?: string;
  twitterTitle?: string;
  twitterDescription?: string;
  /** Twitter/X account handle for this brand (e.g. "@NexusOS_io"). Falls back to "@NexusOS_io". */
  twitterSite?: string;
  jsonLd?: object | object[];
  /** Static above-the-fold HTML for non-JS crawlers (injected in a <noscript> block before #root). */
  bodyHtml?: string;
}

const BASE = "https://wnsp.io";

function softwareApp(overrides: Partial<{ url: string; name: string; description: string }> = {}): object {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "name": overrides.name ?? "NexusOS",
    "applicationCategory": "DeveloperApplication",
    "operatingSystem": "Web",
    "url": overrides.url ?? `${BASE}/`,
    "description": overrides.description ?? "Open-source physics-based OS kernel for a Kardashev Type I civilization.",
    "license": "AGPL-3.0",
    "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
  };
}

function webSite(overrides: Partial<{ url: string; name: string; description: string; searchAction?: boolean }> = {}): object {
  const base: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "name": overrides.name ?? "NexusOS",
    "url": overrides.url ?? `${BASE}/`,
    "description": overrides.description ?? "The foundational blueprint for a Kardashev Type I civilization.",
    "license": "https://www.gnu.org/licenses/agpl-3.0.en.html",
    "creator": { "@type": "Organization", "name": overrides.name ?? "NexusOS", "url": overrides.url ?? `${BASE}/` },
  };
  if (overrides.searchAction !== false && (overrides.url === undefined || overrides.url === `${BASE}/`)) {
    base["potentialAction"] = {
      "@type": "SearchAction",
      "target": {
        "@type": "EntryPoint",
        "urlTemplate": `${BASE}/spectral-search?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    };
  }
  return base;
}

function hardwareProduct(opts: { name: string; url: string; description: string; image?: string; releaseDate?: string }): object {
  const product: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    "name": opts.name,
    "url": opts.url,
    "description": opts.description,
    "image": opts.image ?? "https://wnsp.io/opengraph.jpg",
    "brand": { "@type": "Organization", "name": "NexusOS" },
    "license": "AGPL-3.0",
  };
  if (opts.releaseDate) product["releaseDate"] = opts.releaseDate;
  return product;
}

const SNIC_IMAGE = "https://wnsp.io/snic-og.png";
const PHR1_IMAGE = "https://wnsp.io/phr1-og.png";

function techArticle(opts: { url: string; name: string; description: string; about: string; datePublished?: string; dateModified?: string }): object {
  const article: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    "headline": opts.name,
    "name": opts.name,
    "url": opts.url,
    "description": opts.description,
    "about": opts.about,
    "mainEntityOfPage": { "@type": "WebPage", "@id": opts.url },
    "author": { "@type": "Organization", "name": "NexusOS", "url": BASE },
    "publisher": {
      "@type": "Organization",
      "name": "NexusOS",
      "url": BASE,
      "logo": { "@type": "ImageObject", "url": "https://wnsp.io/opengraph.jpg" },
    },
    "image": { "@type": "ImageObject", "url": "https://wnsp.io/opengraph.jpg" },
    "inLanguage": "en",
    "license": "https://www.gnu.org/licenses/agpl-3.0.en.html",
  };
  if (opts.datePublished) article["datePublished"] = opts.datePublished;
  if (opts.dateModified) article["dateModified"] = opts.dateModified;
  return article;
}

function breadcrumbList(items: Array<{ name: string; item: string }>): object {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": items.map((it, i) => ({
      "@type": "ListItem",
      "position": i + 1,
      "name": it.name,
      "item": it.item,
    })),
  };
}

// ── Custom domain metadata ────────────────────────────────────────────────────
export const DOMAIN_META: Record<string, PageMeta> = {
  "wnsp.dev": {
    title: "WNSP Developer Portal — Build on the Wavelength of Light",
    description: "NexusOS adds wavelength addressing and physics-derived fees on top of standard cryptography. Addresses are wavelengths. Fees are photon energies. Install the CE encoder and start building.",
    canonical: "https://wnsp.io/developer",
    ogTitle: "WNSP Developer Portal — Build on the Wavelength of Light",
    ogDescription: "Install nexusos-ce-encoder (npm/pip). Physics-native addresses, fees, and communication. WNSP VM, WavelengthScript compiler, CE→SE pipeline. AGPL-3.0.",
    ogSiteName: "wnsp.dev",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "WNSP Developer Portal — Build on the Wavelength of Light",
    twitterDescription: "Physics-native computing: addresses are wavelengths, fees are photon energies. CE encoder available on npm and pip. AGPL-3.0.",
    jsonLd: [
      webSite({ url: "https://wnsp.io/developer", name: "wnsp.dev", description: "WNSP Protocol developer portal. Build physics-native applications using the CE encoder, WavelengthScript, and the WNSP VM." }),
      softwareApp({ url: "https://wnsp.io/developer", name: "nexusos-ce-encoder", description: "Character Encoding library mapping text to electromagnetic wavelengths. Available on npm and pip." }),
    ],
    bodyHtml: `<h1>WNSP Developer Portal — Build on the Wavelength of Light</h1><p>NexusOS adds wavelength addressing and physics-derived fees on top of standard cryptography. Your addresses are wavelengths. Your fees are photon energies.</p><nav><ul><li><a href="https://wnsp.io/wavelength-lang">WavelengthScript Language</a></li><li><a href="https://wnsp.io/wnsp-vm">WNSP Virtual Machine</a></li><li><a href="https://wnsp.io/ce-se-pipeline">CE→SE Pipeline</a></li></ul></nav><p>Install: <code>npm install nexusos-ce-encoder</code> · <code>pip install git+https://github.com/nexusosdaily-code/NexusOS#subdirectory=packages/ce-encoder-py</code></p>`,
  },
  "wnsp.blog": {
    title: "NexusOS Build Log — Building a Type I Civilisation",
    description: "Physics updates, protocol milestones, and hardware development notes from the NexusOS core team. Follow the construction of a Kardashev Type I civilization OS.",
    canonical: "https://wnsp.io/",
    ogTitle: "NexusOS Build Log — Building a Type I Civilisation",
    ogDescription: "Protocol milestones, hardware notes, and physics updates. PHR-1 hardware spec, NEXUS•WAVELENGTH Rune etching, WASCII v2.0, WNSP AI Kernel v1.0.0.",
    ogSiteName: "wnsp.blog",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "NexusOS Build Log",
    twitterDescription: "Building a Type I civilisation. One block at a time. PHR-1 hardware, WNSP protocol milestones, physics updates.",
    jsonLd: webSite({ url: "https://wnsp.io/", name: "NexusOS Build Log", description: "Development blog and build log for NexusOS — the physics-based civilization OS." }),
    bodyHtml: `<h1>NexusOS Build Log — Building a Type I Civilisation</h1><p>Physics updates, protocol milestones, and hardware development notes from the NexusOS core team.</p><nav><ul><li><a href="https://wnsp.io/hardware-spec">Hardware Specification</a></li><li><a href="https://wnsp.io/oscillating-quanta">Theory of Compression States</a></li></ul></nav>`,
  },
  "snic.io": {
    title: "SNIC — Spectral Network Interface Card | The Photonic NIC of 2032",
    description: `${PSI_CHANNELS} orthogonal channels mapped to physical hardware lanes. CE lookups execute as physical wavelength selections in photonic waveguides. AGPL-3.0.`,
    canonical: "https://wnsp.io/hardware-spec",
    ogType: "product",
    ogTitle: "SNIC — The Photonic NIC of 2032",
    ogDescription: `${PSI_CHANNEL_FORMULA} = ${PSI_CHANNELS} orthogonal hardware lanes. ⟨Ψᵢ|Ψⱼ⟩ = 0 by quantum mechanics, not software policy. No driver rewrite when photonic ASICs arrive.`,
    ogSiteName: "snic.io",
    ogImage: SNIC_IMAGE,
    twitterTitle: "SNIC — The Photonic NIC of 2032",
    twitterDescription: `${PSI_CHANNELS} orthogonal photonic channels. CE lookups as physical wavelength selections. First public disclosure 2026-05-16. AGPL-3.0.`,
    jsonLd: hardwareProduct({ name: "SNIC — Spectral Network Interface Card", url: "https://wnsp.io/hardware-spec", description: `Photonic network interface card with ${PSI_CHANNELS} orthogonal channels (${PSI_CHANNEL_FORMULA}). First public disclosure 2026-05-16. AGPL-3.0.`, image: SNIC_IMAGE, releaseDate: "2026-05-16" }),
    bodyHtml: `<h1>SNIC — Spectral Network Interface Card</h1><p>The Photonic NIC of 2032. ${PSI_CHANNELS} orthogonal channels (${PSI_CHANNEL_FORMULA}) mapped to physical hardware lanes. CE lookups execute as physical wavelength selections in photonic waveguides. Orthogonality guaranteed by quantum mechanics — ⟨Ψᵢ|Ψⱼ⟩ = 0 by physics, not software policy.</p><nav><ul><li><a href="https://wnsp.io/hardware-spec">Hardware Specification (AGPL-3.0)</a></li><li><a href="https://wnsp.io/crowdfund">Hardware Founder Slots</a></li><li><a href="https://wnsp.io/compression-explorer">Compression Explorer</a></li></ul></nav><p>First public disclosure: 2026-05-16. License: AGPL-3.0.</p>`,
  },
  "spectralmirror.io": {
    title: "Spectral Mirror — The First Electromagnetic Archive | NexusOS",
    description: "Live archive of every WNSP transmission by wavelength since 2 May 2026. CE-encoded, Ψ-addressed, permanent. This genesis cannot be recreated.",
    canonical: "https://wnsp.io/spectral-mirror",
    ogType: "website",
    ogTitle: "Spectral Mirror — The First Electromagnetic Archive",
    ogDescription: "Every WNSP transmission archived by wavelength since 2 May 2026. CE-encoded. Ψ-addressed. The genesis date cannot be recreated. This is a once-only feature.",
    ogSiteName: "spectralmirror.io",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "Spectral Mirror — Live Electromagnetic Archive",
    twitterDescription: "Recording every WNSP transmission by wavelength since 2 May 2026. CE-encoded, Ψ-addressed, permanent. This genesis date cannot be recreated.",
    jsonLd: techArticle({ url: "https://wnsp.io/spectral-mirror", name: "Spectral Mirror — Electromagnetic Archive", description: "Live archive of every WNSP transmission CE-encoded by wavelength. Records map to Ψ channels in the 380–780 nm visible spectrum. Recording began 2 May 2026.", about: "WNSP protocol, CE encoding, spectral archive, electromagnetic spectrum", datePublished: "2026-05-02", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>Spectral Mirror — The First Electromagnetic Archive</h1><p>Every message and P2P transmission that passes through the WNSP layer is CE-encoded and permanently stored by its address in the visible light spectrum. Recording began 2 May 2026.</p><p>This archive is a once-only feature. The genesis date of 2 May 2026 cannot be recreated — it is the first and only continuous electromagnetic archive at these coordinates in history.</p><h2>How it works</h2><ul><li>Each character maps to a wavelength: λ = 380 + (charCode % 128) × 3.125 nm</li><li>The Ψ channel address Ψ(wdm, oam, pol) is derived from the content itself</li><li>Authority bands: SYSTEM (380–480 nm), KERNEL (480–495 nm), USER (495–620 nm), GUEST (620–780 nm)</li></ul><nav><ul><li><a href="https://wnsp.io/spectral-mirror">Full Archive on NexusOS</a></li><li><a href="https://wnsp.io/ce-se-pipeline">CE→SE Pipeline</a></li><li><a href="https://wnsp.io/oscillating-quanta">Theory of Compression States</a></li></ul></nav>`,
  },
  "www.spectralmirror.io": {
    title: "Spectral Mirror — The First Electromagnetic Archive | NexusOS",
    description: "Live archive of every WNSP transmission by wavelength since 2 May 2026. CE-encoded, Ψ-addressed, permanent.",
    canonical: "https://wnsp.io/spectral-mirror",
    ogType: "website",
    ogTitle: "Spectral Mirror — The First Electromagnetic Archive",
    ogDescription: "Every WNSP transmission archived by wavelength since 2 May 2026. CE-encoded. Ψ-addressed. The genesis date cannot be recreated.",
    ogSiteName: "spectralmirror.io",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "Spectral Mirror — Live Electromagnetic Archive",
    twitterDescription: "Recording every WNSP transmission by wavelength since 2 May 2026. CE-encoded, Ψ-addressed, permanent.",
    jsonLd: techArticle({ url: "https://wnsp.io/spectral-mirror", name: "Spectral Mirror — Electromagnetic Archive", description: "Live archive of every WNSP transmission CE-encoded by wavelength. Recording began 2 May 2026.", about: "WNSP protocol, CE encoding, spectral archive, electromagnetic spectrum", datePublished: "2026-05-02", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>Spectral Mirror — The First Electromagnetic Archive</h1><p>Recording every WNSP transmission by wavelength since 2 May 2026. CE-encoded, Ψ-addressed, permanent.</p><nav><ul><li><a href="https://wnsp.io/spectral-mirror">Full Archive</a></li></ul></nav>`,
  },
  "phr1.io": {
    title: "PHR-1 — The First ZERO-G State Device",
    description: "PHR-1: first resonator implementing the ZERO-G state. Gravitational de-correlation via phase alignment of a 144-turn bifilar coil. 25 Hardware Founder slots.",
    canonical: "https://wnsp.io/hardware-spec",
    ogType: "product",
    ogTitle: "PHR-1 — The First ZERO-G State Device",
    ogDescription: "144-turn bifilar coil. Syncbox Controller firmware. ZERO-G gravitational de-correlation. First batch: 25 units. Hardware Founder tier: 100,000 NXT / 100M sats.",
    ogSiteName: "phr1.io",
    ogImage: PHR1_IMAGE,
    twitterTitle: "PHR-1 — The First ZERO-G State Device",
    twitterDescription: "Gravitational de-correlation through phase alignment. 144-turn bifilar coil. 25 production slots. AGPL-3.0, disclosed 2026-05-16.",
    jsonLd: hardwareProduct({ name: "PHR-1 Resonator", url: "https://wnsp.io/hardware-spec", description: "First physical implementation of the ZERO-G state. 144-turn bifilar coil, Syncbox Controller, WavelengthScript v1.0 API. AGPL-3.0.", image: PHR1_IMAGE, releaseDate: "2026-05-16" }),
    bodyHtml: `<h1>PHR-1 — The First ZERO-G State Device</h1><p>The PHR-1 is the first physical resonator implementing the ZERO-G state. Gravitational de-correlation is achieved through phase alignment of a 144-turn bifilar coil at Lambda Gate resonance frequency.</p><ul><li>144-turn bifilar coil</li><li>Syncbox Controller firmware</li><li>WavelengthScript v1.0 API</li><li>First batch: 25 units</li></ul><nav><ul><li><a href="https://wnsp.io/crowdfund">Hardware Founder Slots (25 available)</a></li><li><a href="https://wnsp.io/hardware-spec">Technical Specification (AGPL-3.0)</a></li><li><a href="https://wnsp.io/hardware-lab">Hardware Lab</a></li></ul></nav><p>First public disclosure: 2026-05-16. License: AGPL-3.0. Hardware Founder tier: 100,000 NXT / 100M sats.</p>`,
  },
  "lambdagate.io": {
    title: "Lambda Gate — Λ=hf/c² | The Compression Equation of the Universe",
    description: "Every photon has a compression state. Every wavelength is an address. The Lambda Gate Substrate unifies computation, communication, and gravity under Λ=hf/c².",
    canonical: "https://wnsp.io/compression-explorer",
    ogType: "article",
    ogTitle: "Lambda Gate — Λ=hf/c²",
    ogDescription: `The compression equation that describes the universe. ${PSI_CHANNELS} Ψ channels live now. PHR-1 hardware layer 2026–2028. Photonic gate array ~2032. NexusOS already speaks this language.`,
    ogSiteName: "lambdagate.io",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "Lambda Gate — Λ=hf/c²",
    twitterDescription: "The compression equation: Λ=hf/c². Every photon is an address. NexusOS is the digital substrate. PHR-1 is the physical proof.",
    jsonLd: techArticle({ url: "https://wnsp.io/compression-explorer", name: "Lambda Gate Substrate", description: "The physical and theoretical basis for the Lambda Gate: Λ=hf/c² compression equation unifying computation, communication, and gravity.", about: "Theory of Compression States, photonic computing, WNSP protocol", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>Lambda Gate — Λ=hf/c²</h1><p>The compression equation that describes the universe. Every photon has a compression state. Every compression state has a wavelength. Every wavelength is an address.</p><p>The Lambda Gate Substrate unifies computation, communication, and gravity under one equation: <strong>Λ = hf/c²</strong></p><nav><ul><li><a href="https://wnsp.io/oscillating-quanta">Theory of Compression States</a></li><li><a href="https://wnsp.io/compression-explorer">Interactive Λ=hf/c² Curve</a></li></ul></nav>`,
  },
  "wavelengthscript.dev": {
    title: "WavelengthScript — The Language the Universe Runs On",
    description: "WavelengthScript: agents at spectral addresses, messages are photon packets, costs from E=hf. Compiles to WNSP bytecode. Runs in the browser WNSP VM. AGPL-3.0.",
    canonical: "https://wnsp.io/wavelength-lang",
    ogTitle: "WavelengthScript — Physics-Native Programming Language",
    ogDescription: "Addresses are wavelengths. Messages are photons. Fees are energies. Compiles to WNSP bytecode. Step-debug in the browser-native WNSP VM. AGPL-3.0.",
    ogSiteName: "wavelengthscript.dev",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "WavelengthScript v1.0",
    twitterDescription: "The language the universe runs on. Physics-native: agents at spectral addresses, photon packets, E=hf computation costs. WNSP bytecode. AGPL-3.0.",
    jsonLd: [
      softwareApp({ url: "https://wnsp.io/wavelength-lang", name: "WavelengthScript", description: "Physics-native programming language. Agents live at spectral Ψ addresses. Messages are photon packets. Fees derived from E=hf. Compiles to WNSP bytecode." }),
      techArticle({ url: "https://wnsp.io/wavelength-lang", name: "WavelengthScript Language Specification", description: "Formal specification of WavelengthScript v1.0 — a physics-native language for the WNSP protocol.", about: "WNSP protocol, photonic computing, spectral communication", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    ],
    bodyHtml: `<h1>WavelengthScript — The Language the Universe Runs On</h1><p>A physics-native programming language where agents live at spectral Ψ addresses, messages are photon packets, and computation costs are derived from E=hf. Compiles to WNSP bytecode. Runs in the browser-native WNSP VM.</p><ul><li>Spectral Ψ addressing — agents at wavelength positions</li><li>Photon packet messaging — E=hf computation costs</li><li>WNSP bytecode compilation</li><li>Step-debug in the browser WNSP VM</li></ul><nav><ul><li><a href="https://wnsp.io/wavelength-lang">Language Specification</a></li><li><a href="https://wnsp.io/wnsp-vm">WNSP Virtual Machine</a></li><li><a href="https://wnsp.io/ce-se-pipeline">CE→SE Pipeline</a></li></ul></nav>`,
  },
  "zerogstate.io": {
    title: "ZERO-G State — Gravitational De-correlation via Phase Alignment",
    description: "ZERO-G state via phase alignment of a 144-turn bifilar coil at Lambda Gate resonance. When phase coherence is reached, gravitational coupling measurably drops.",
    canonical: "https://wnsp.io/hardware-spec",
    ogType: "article",
    ogTitle: "ZERO-G State — Gravitational De-correlation",
    ogDescription: "Phase coherence at Ψ(wdm,oam,pol) resonance. 144-turn bifilar coil. Measurable reduction in local gravitational coupling. PHR-1 hardware. AGPL-3.0, disclosed 2026-05-16.",
    ogSiteName: "zerogstate.io",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "ZERO-G State — Gravitational De-correlation",
    twitterDescription: "Λ=hf/c² phase coherence → measurable gravitational de-correlation. PHR-1 is the first hardware proof. 25 production slots.",
    jsonLd: techArticle({ url: "https://wnsp.io/hardware-spec", name: "ZERO-G State", description: "Gravitational de-correlation through phase alignment of a 144-turn bifilar coil at Lambda Gate resonance frequency. Implemented in PHR-1 hardware.", about: "Physics, gravitational physics, bifilar coil, Lambda Gate", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>ZERO-G State — Gravitational De-correlation</h1><p>The ZERO-G state is achieved through phase alignment of a 144-turn bifilar coil at Lambda Gate resonance frequency. When phase coherence is reached, local gravitational coupling is measurably reduced.</p><p>PHR-1 is the first hardware implementation of the ZERO-G state. First public disclosure: 2026-05-16. License: AGPL-3.0.</p><nav><ul><li><a href="https://wnsp.io/hardware-spec">Technical Specification</a></li><li><a href="https://wnsp.io/crowdfund">Hardware Founder Slots</a></li></ul></nav>`,
  },
  "wascii.io": {
    title: "WASCII v2.0 — Every Character Has a Wavelength",
    description: "WASCII maps every character to a compression state in the EM spectrum. 128 bands, 380–780nm, 3.125nm/band. Bit-identical across npm and pip. Open standard.",
    canonical: "https://wnsp.io/ce-code-writer",
    ogTitle: "WASCII v2.0 — Wave Density Spectral Vector Encoding",
    ogDescription: `CE (Character Encoding) → SE (Spectral Encoding): every character gets a wavelength. 128 spectral bands. OAM + polarisation → ${PSI_CHANNELS} orthogonal Ψ channels. npm + pip. AGPL-3.0.`,
    ogSiteName: "wascii.io",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "WASCII v2.0 — Every Character Has a Wavelength",
    twitterDescription: `CE_TABLE[charCode % 128] maps any character to a visible-light frequency. Bit-identical across npm and pip. ${PSI_CHANNELS} orthogonal Ψ channels. AGPL-3.0.`,
    jsonLd: [
      softwareApp({ url: "https://wnsp.io/ce-code-writer", name: "WASCII v2.0", description: "Wave Density Spectral Vector encoding standard. Maps every character to a unique visible-light wavelength across 128 spectral bands." }),
      techArticle({ url: "https://wnsp.io/ce-code-writer", name: "WASCII v2.0 Encoding Standard", description: "Open encoding standard mapping characters to electromagnetic spectrum positions. 128 bands, 380–780nm, deterministic and cross-platform.", about: "CE encoding, spectral encoding, photonic computing", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    ],
    bodyHtml: `<h1>WASCII v2.0 — Every Character Has a Wavelength</h1><p>WASCII (Wave Density Spectral Vector) maps every character to a unique compression state in the electromagnetic spectrum. 128 spectral bands, 380–780nm, 3.125nm per band. Bit-identical output across npm and pip.</p><p>Algorithm: <code>CE_TABLE[charCode % 128]</code> — deterministic, cross-platform, open standard.</p><nav><ul><li><a href="https://wnsp.io/ce-code-writer">Live CE Encoder</a></li><li><a href="https://wnsp.io/ce-se-pipeline">CE→SE Pipeline</a></li><li><a href="https://wnsp.io/compression-explorer">Compression Explorer</a></li></ul></nav><p>Install: <code>npm install nexusos-ce-encoder</code>. License: AGPL-3.0.</p>`,
  },
  "orbitaltreasury.io": {
    title: "Orbital Treasury — Every Satoshi Accounted for On-Chain",
    description: "All NXT fees flow to the Orbital Treasury across five buckets: Maintenance 35%, Deliverables 25%, Research 20%, Agent Rewards 10%, Charitable 10%. Never burned.",
    canonical: "https://wnsp.io/orbital-treasury",
    ogTitle: "Orbital Treasury — NXT Circular Economy",
    ogDescription: "All NXT protocol fees flow to the Orbital Treasury — never burned. Five distribution buckets. Physics-enforced governance. 100% on-chain transparency.",
    ogSiteName: "orbitaltreasury.io",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "Orbital Treasury — NXT Circular Economy",
    twitterDescription: "NXT fees never burned — always returned to the treasury. Five distribution buckets. On-chain governance. Full transparency.",
    jsonLd: techArticle({ url: "https://wnsp.io/orbital-treasury", name: "Orbital Treasury", description: "NexusOS economic engine. All NXT protocol fees collected here and distributed across five governance-controlled buckets. NXT supply is indestructible.", about: "NXT token, circular economy, on-chain governance, treasury", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>Orbital Treasury — Every Satoshi Accounted for On-Chain</h1><p>The Orbital Treasury is the economic core of NexusOS. All NXT transaction fees flow here — never burned. Five distribution buckets, governed on-chain.</p><ul><li>Maintenance: 35%</li><li>Deliverables: 25%</li><li>Research: 20%</li><li>Agent Rewards: 10%</li><li>Nexus Charitable Trust: 10%</li></ul><nav><ul><li><a href="https://wnsp.io/nxt-campaign">NXT Token — NEXUS•WAVELENGTH</a></li><li><a href="https://wnsp.io/blockchain">Block Explorer</a></li><li><a href="https://wnsp.io/open">Governance</a></li></ul></nav>`,
  },
  "555thz.io": {
    title: "555 THz — The First Unobserved Oscillation",
    description: "555 THz is green light — the first unobserved oscillation, the moment Λ transitioned from unformed to formed. The origin of the Theory of Compression States.",
    canonical: "https://wnsp.io/oscillating-quanta",
    ogType: "article",
    ogTitle: "555 THz — The First Unobserved Oscillation",
    ogDescription: "The universe's first compression event occurred at the centre of the visible spectrum: 555 THz. Green. λ ≈ 540nm. The origin point of the Theory of Compression States and everything NexusOS is built on.",
    ogSiteName: "555thz.io",
    ogImage: "https://wnsp.io/opengraph.jpg",
    twitterTitle: "555 THz — The First Unobserved Oscillation",
    twitterDescription: "555 THz: green light, the centre of the visible spectrum, the first compression event. The Theory of Compression States begins here.",
    jsonLd: techArticle({ url: "https://wnsp.io/oscillating-quanta", name: "555 THz — The First Frequency", description: "555 THz — centre of the visible spectrum and the first frequency in the Theory of Compression States. The origin event from which NexusOS's physics is derived.", about: "Theory of Compression States, 555 THz, photonic physics", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>555 THz — The First Unobserved Oscillation</h1><p>555 THz is green light. The first unobserved oscillation — the moment Λ transitioned from unformed to formed. The origin event that the Theory of Compression States describes.</p><p>The universe's first compression event occurred at the centre of the visible spectrum: 555 THz. Green. λ ≈ 540nm. NexusOS is built on what happened next.</p><nav><ul><li><a href="https://wnsp.io/oscillating-quanta">Theory of Compression States</a></li><li><a href="https://wnsp.io/compression-explorer">Interactive Compression Curve</a></li></ul></nav>`,
  },
};

// Canonical www aliases share the same metadata
for (const [host, meta] of Object.entries(DOMAIN_META)) {
  DOMAIN_META[`www.${host}`] = { ...meta };
}

// ── Per-route metadata (for wnsp.io and custom domains with paths) ─
const pipelinePageMeta: PageMeta = {
  ...WLS_PIPELINE_META,
  canonical: `${BASE}/ce-se-pipeline`,
  ogType: "website",
  jsonLd: softwareApp({ url: `${BASE}/ce-se-pipeline`, name: WLS_PIPELINE_META.title, description: WLS_PIPELINE_META.description }),
  bodyHtml: `<h1>${esc(WLS_PIPELINE_META.title)}</h1><p>${esc(WLS_PIPELINE_META.description)}</p><ol><li>Enter source from the supported Python subset.</li><li>Translate and review the WavelengthScript program.</li><li>Compile the program into instructions.</li><li>Run in the bounded virtual machine. Recording a build is a separate, authorised action.</li></ol><nav><ul><li><a href="${BASE}/wnsp-vm">WNSP Virtual Machine</a></li><li><a href="${BASE}/wavelength-lang">WavelengthScript Language Spec</a></li><li><a href="${BASE}/ce-code-writer">CE Code Writer</a></li></ul></nav>`,
};

export const ROUTE_META: Record<string, PageMeta> = {
  "/development-record": {
    title: "NexusOS Development Record and WLS Verifier Disclosure",
    description: verifierDisclosure.summary,
    canonical: `${BASE}/development-record`,
    ogType: "article",
    bodyHtml: `<section><h2>${esc(verifierDisclosure.title)}</h2><p>${esc(verifierDisclosure.summary)}</p>${
      verifierDisclosure.sections.map(section =>
        `<h3>${esc(section.title)}</h3>` +
        (section.steps ? `<ol>${section.steps.map(step => `<li>${esc(step)}</li>`).join("")}</ol>` : "") +
        section.paragraphs.map(paragraph => `<p>${esc(paragraph)}</p>`).join("")).join("")
    }</section>`,
  },
  "/live-guide": {
    title: "How to Go Live — NexusOS",
    description: "Step-by-step private live broadcasting with wave-address invitations, receiver playback, and an honest record of tested browsers and current limitations.",
    canonical: `${BASE}/live-guide`,
    ogType: "article",
    bodyHtml: `<h1>How to go live with Spectral Broadcast</h1>
      <h2>${broadcastHistory.title}</h2>
      <p>${broadcastHistory.sameWifi}</p>
      <p>${broadcastHistory.crossNetwork}</p>
      <p>${broadcastHistory.safari}</p>
      <p>${broadcastHistory.compatibility}</p>
      <h2>${fieldTests.title} — <time datetime="${fieldTests.date}">${fieldTests.displayDate}</time></h2>
      <p>${fieldTests.result.summary}</p>
      <ul>
        ${fieldTests.tests.map(test => `<li>${fieldTests.result.label}: ${test.setup}. ${test.network} ${test.evidence}</li>`).join("\n")}
      </ul>
      <p>${fieldTests.limitations}</p>
      <p>${fieldTests.history}</p>
      <ol><li>Sign in on each device using separate accounts and registered wave addresses.</li>
      <li>Open Live broadcasts from Wave Vault, or Start a stream from P2P. Choose Go Live, enter a title and use Camera for the first mobile test.</li>
      <li>Choose private access. Add your recipient through Browse directory or their exact registered wave address, then create the room.</li>
      <li>Press Go Live, allow camera and microphone access, and keep the sender page in the foreground.</li>
      <li>The recipient opens Browse Live, finds the invitation under Addressed to you, and selects Join live. Invitations may take about ten seconds to appear.</li>
      <li>Video starts muted. Select Enable sound for audio or Play video if playback requires a gesture. Confirm connected transport and increasing received video frames.</li></ol>
      <p>During a camera-only broadcast, the broadcaster can use Switch camera to change between front and rear cameras while retaining the microphone and room. A brief picture pause is possible. Stop recording before switching; this control is not available in Screen or Both mode. Physical camera-switching compatibility still requires device testing.</p>
      <p>Wave Vault file grants and live-room invitations are separate permissions. Live broadcasts are not automatically filed or recorded. End the broadcast when finished; manage live invitations through P2P.</p>
      <p>If delivery fails, select Retry broadcast connection when available, or leave and rejoin. Video goes directly between devices where possible, with a Cloudflare relay as a fallback; a connection can still fail even on the same Wi-Fi. These passed setups do not guarantee every browser, carrier or network. Mobile screen sharing, physical camera switching and the selected network route were not separately established. No guaranteed emergency or background delivery.</p>
      <p>${fieldTests.privacy} Platform access is free; mobile-data and internet-provider charges may apply. Participants may record what they receive.</p>
      <a href="${BASE}/streaming">Open Spectral Broadcast</a>`,
  },
  "/": {
    title: "NexusOS — Physics-Based Civilization OS",
    description: "NexusOS is the foundational blueprint for a Kardashev Type I civilization. Physics-based blockchain, WNSP protocol, WavelengthScript, and a CE-SE pipeline.",
    canonical: `${BASE}/`,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        "@id": `${BASE}/#organization`,
        "name": "NexusOS",
        "url": `${BASE}/`,
        "logo": { "@type": "ImageObject", "url": "https://wnsp.io/opengraph.jpg" },
        "description": "Open-source physics-based OS kernel for a Kardashev Type I civilization. WNSP protocol, WavelengthScript, CE-SE pipeline, NXT token. AGPL-3.0.",
        "sameAs": [
          "https://github.com/nexusosdaily-code/NexusOS",
          "https://t.me/nexusosdaily",
        ],
        "founder": { "@type": "Person", "name": "Te Rata Pou" },
      },
      webSite(),
      softwareApp(),
    ],
    bodyHtml: `<h1>NexusOS — Physics-Based Civilization OS</h1><p>NexusOS is the foundational blueprint for a Kardashev Type I civilization. It adds wavelength addressing and physics-derived fees on top of standard cryptography: your addresses are wavelengths, your fees are photon energies, and every character maps to a visible-light frequency.</p><ul><li>WNSP spectral communication protocol — ${PSI_CHANNELS} orthogonal Ψ channels</li><li>WavelengthScript — physics-native programming language</li><li>CE→SE pipeline — any language to spectral bytecode</li><li>NXT token — 21 billion supply on Bitcoin Runes, never burned</li><li>PHR-1 resonator &amp; SNIC photonic NIC — hardware layer 2026–2032</li></ul><nav><ul><li><a href="${BASE}/oscillating-quanta">Theory of Compression States</a></li><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline</a></li><li><a href="${BASE}/hardware-spec">Hardware Specification</a></li><li><a href="${BASE}/crowdfund">Crowdfund</a></li></ul></nav>`,
  },
  "/auth": {
    title: "Sign In — NexusOS",
    description: "Sign in to NexusOS with your phone number to access your spectral wallet, WNSP channels, and physics-based OS kernel.",
    canonical: `${BASE}/auth`,
    ogTitle: "Sign In — NexusOS",
    ogDescription: "Sign in to NexusOS to access your spectral wallet, WNSP channels, and the physics-based OS kernel.",
    twitterTitle: "Sign In — NexusOS",
    twitterDescription: "Sign in to NexusOS with your phone number.",
    jsonLd: softwareApp({ url: `${BASE}/auth`, name: "NexusOS Sign In", description: "Phone-based sign-in for the NexusOS physics OS. Access your spectral wallet, NXT tokens, and WNSP channels." }),
    bodyHtml: `<h1>Sign In to NexusOS</h1><p>Sign in with your phone number to access your NexusOS account — spectral wallet, NXT tokens, WNSP Ψ channel, and the physics-based OS kernel.</p><nav><ul><li><a href="${BASE}/">NexusOS Home</a></li></ul></nav>`,
  },
  "/crowdfund": {
    title: "Crowdfund NexusOS — Hardware Founder & NXT Supporter Tiers",
    description: "Fund the PHR-1 resonator, SNIC photonic NIC, and WavelengthScript compiler. 25 Hardware Founder slots, NXT Supporter packs, and Spectral Bundles.",
    canonical: `${BASE}/crowdfund`,
    ogTitle: "Crowdfund NexusOS Hardware — PHR-1 & SNIC",
    ogDescription: "25 Hardware Founder slots. PHR-1 resonator, SNIC photonic NIC. Fund the world's first physics-based computing hardware. 100M sats / 100,000 NXT per slot.",
    ogImage: "https://wnsp.io/crowdfund-og.jpg",
    twitterTitle: "Crowdfund NexusOS — Hardware Founder Slots Open",
    twitterDescription: "PHR-1 resonator. SNIC photonic NIC. 25 Hardware Founder slots. Fund physics-based computing.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "Product",
      "name": "NexusOS Hardware Crowdfund — PHR-1 & SNIC",
      "url": `${BASE}/crowdfund`,
      "description": "Crowdfunding campaign for PHR-1 resonator and SNIC photonic NIC hardware development. Hardware Founder tier: 25 slots at 100M sats / 100,000 NXT each.",
      "brand": { "@type": "Organization", "name": "NexusOS" },
      "offers": {
        "@type": "Offer",
        "price": "100000",
        "priceCurrency": "NXT",
        "availability": "https://schema.org/LimitedAvailability",
        "seller": { "@type": "Organization", "name": "NexusOS" },
      },
    },
    bodyHtml: `<h1>Crowdfund NexusOS — Hardware Founder &amp; NXT Supporter Tiers</h1><p>NexusOS is building the world's first physics-based computing hardware. The crowdfund directly funds production of the PHR-1 resonator, SNIC photonic NIC, and WavelengthScript compiler toolchain. Three tiers are available to backers.</p><h2>Funding Tiers</h2><ul><li><strong>Hardware Founder</strong> — 100M sats / 100,000 NXT: One of 25 first-production PHR-1 units. KERNEL-band spectral authority. Hardware Founder Rune badge. Name in the genesis block.</li><li><strong>NXT Supporter</strong> — Various sats amounts: NXT token allocation from the Orbital Treasury. USER-band spectral authority. Early access to WavelengthScript tooling and documentation.</li><li><strong>Spectral Bundle</strong>: CE encoder package, documentation set, and a reserved Ψ channel address in the NexusOS network.</li></ul><p>All hardware is AGPL-3.0 licensed — open forever. Any improvements made to PHR-1 or SNIC by backers must be contributed back to the community.</p><nav><ul><li><a href="${BASE}/hardware-spec">Full Hardware Specification (AGPL-3.0)</a></li><li><a href="${BASE}/nxt-campaign">NXT Token — NEXUS•WAVELENGTH</a></li></ul></nav>`,
  },
  "/fund": {
    title: "Crowdfund NexusOS — Hardware Founder & NXT Supporter Tiers",
    description: "Fund the PHR-1 resonator, SNIC photonic NIC, and WavelengthScript compiler. Hardware Founder slots (25 units), NXT Supporter packs, and Spectral Bundles.",
    canonical: `${BASE}/crowdfund`,
    ogTitle: "Crowdfund NexusOS Hardware — PHR-1 & SNIC",
    ogDescription: "25 Hardware Founder slots. PHR-1 resonator, SNIC photonic NIC. Fund the world's first physics-based computing hardware.",
    ogImage: "https://wnsp.io/crowdfund-og.jpg",
    twitterTitle: "Crowdfund NexusOS — Hardware Founder Slots Open",
    twitterDescription: "PHR-1 resonator. SNIC photonic NIC. 25 Hardware Founder slots.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "Product",
      "name": "NexusOS Hardware Crowdfund — PHR-1 & SNIC",
      "url": `${BASE}/crowdfund`,
      "description": "Crowdfunding campaign for PHR-1 resonator and SNIC photonic NIC hardware development. Hardware Founder tier: 25 slots at 100M sats / 100,000 NXT each.",
      "brand": { "@type": "Organization", "name": "NexusOS" },
      "offers": {
        "@type": "Offer",
        "price": "100000",
        "priceCurrency": "NXT",
        "availability": "https://schema.org/LimitedAvailability",
        "seller": { "@type": "Organization", "name": "NexusOS" },
      },
    },
    bodyHtml: `<h1>Crowdfund NexusOS — Hardware Founder &amp; NXT Supporter Tiers</h1><p>Fund the world's first physics-based computing hardware: the PHR-1 resonator, SNIC photonic NIC, and WavelengthScript compiler. Three tiers available.</p><ul><li><strong>Hardware Founder</strong> — 100M sats / 100,000 NXT: One of 25 PHR-1 units, KERNEL-band authority, Founder Rune badge.</li><li><strong>NXT Supporter</strong> — NXT token allocation, USER-band authority, early tooling access.</li><li><strong>Spectral Bundle</strong> — CE encoder package, documentation, reserved Ψ channel address.</li></ul><nav><ul><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li></ul></nav>`,
  },
  "/wnsp": {
    title: "WNSP — Wavelength-Native Spectral Protocol",
    description: `WNSP adds wavelength addressing on top of standard cryptography. Wavelength addressing, Maxwell validation, E=hf fees, and ${PSI_CHANNELS} orthogonal channels.`,
    canonical: `${BASE}/wnsp`,
    ogTitle: "WNSP — Wavelength-Native Spectral Protocol",
    ogDescription: `Physics-native communication: wavelength addressing, Maxwell validation, E=hf fees, ${PSI_CHANNELS} Ψ channels. WNSP-CE v1.0, WNSP-SE v1.0, WNSP-URI v1.0.`,
    twitterTitle: "WNSP — Wavelength-Native Spectral Protocol",
    twitterDescription: `Replace hashing with physics. Wavelength addressing, Maxwell validation, photon energy fees. ${PSI_CHANNELS} orthogonal channels.`,
    ogType: "article",
    jsonLd: techArticle({ url: `${BASE}/wnsp`, name: "WNSP Protocol", description: "Wavelength-Native Spectral Protocol — wavelength-based addressing, communication channels and fee calculation, used alongside standard cryptography.", about: "spectral communication, WNSP, photonic computing", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>WNSP — Wavelength-Native Spectral Protocol</h1><p>WNSP adds wavelength addressing on top of standard cryptography; it does not replace cryptographic hashing. Addresses are wavelengths. Fees are photon energies. Communication channels are orthogonal quantum states — guaranteed by physics, not software policy.</p><ul><li><strong>WNSP-CE v1.0</strong> — Character Encoding: maps every symbol to a visible-light wavelength</li><li><strong>WNSP-SE v1.0</strong> — Spectral Encoding: maps data to physical wave frames</li><li><strong>WNSP-URI v1.0</strong> — Deterministic, censorship-proof addressing via <code>wnsp://Ψ(wdm,oam,pol)/path</code></li><li><strong>Hilbert Space Channel Model</strong> — ${PSI_CHANNELS} orthogonal Ψ channels (${PSI_CHANNEL_FORMULA})</li><li>Maxwell equation validation on every transaction</li><li>Physics-derived fees: E=hf</li></ul><nav><ul><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline (live demo)</a></li><li><a href="${BASE}/wavelength-lang">WavelengthScript Language</a></li><li><a href="${BASE}/wnsp-vm">WNSP Virtual Machine</a></li><li><a href="${BASE}/hardware-spec">Full Protocol Reference</a></li></ul></nav>`,
  },
  "/oscillating-quanta": {
    title: "Theory of Compression States — First Principles of NexusOS",
    description: `The universe evolves from the first unobserved oscillation at 555 THz. Every state is a compression in the EM spectrum. ${PSI_CHANNELS} orthogonal Ψ channels.`,
    canonical: `${BASE}/oscillating-quanta`,
    ogTitle: "Theory of Compression States — First Principles",
    ogDescription: `The first unobserved oscillation at 555 THz. Λ=hf/c² compression law. ${PSI_CHANNELS} orthogonal Ψ channels. The physics foundation of NexusOS.`,
    ogType: "article",
    twitterTitle: "Theory of Compression States",
    twitterDescription: `Λ=hf/c². The universe evolves from the first unobserved oscillation. ${PSI_CHANNELS} orthogonal Ψ channels represent the full addressable state space.`,
    jsonLd: [
      techArticle({ url: `${BASE}/oscillating-quanta`, name: "Theory of Compression States", description: "First principles of the NexusOS physics stack: the universe evolves from the first unobserved oscillation at 555 THz. Λ=hf/c² is the governing compression law.", about: "Theory of Compression States, 555 THz, Λ=hf/c², photonic physics", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
      breadcrumbList([
        { name: "NexusOS", item: `${BASE}/` },
        { name: "Physics Sequence", item: `${BASE}/oscillating-quanta` },
        { name: "Act 1 — Theory of Compression States", item: `${BASE}/oscillating-quanta` },
      ]),
    ],
    bodyHtml: `<h1>Theory of Compression States — First Principles</h1><p>The universe evolves from the first unobserved oscillation at 555 THz — the centre of the visible spectrum, the moment Λ transitioned from unformed to formed. Each subsequent state is a compression of the previous one, encoded in the electromagnetic spectrum.</p><p>The governing compression law: <strong>Λ = hf/c²</strong> — where h is Planck's constant, f is frequency, and c is the speed of light. This single equation unifies computation, communication, and gravity.</p><ul><li>First oscillation: 555 THz (green light, λ ≈ 540nm)</li><li>${PSI_CHANNELS} orthogonal Ψ channels (${PSI_CHANNEL_FORMULA}) — the full addressable state space</li><li>Authority bands: SYSTEM → KERNEL → USER → GUEST (shorter λ = higher authority)</li><li>Every NexusOS address, fee, and channel derived from this first principle</li></ul><nav><ul><li><a href="${BASE}/compression-explorer">Interactive Λ=hf/c² Compression Curve</a></li><li><a href="${BASE}/wnsp">WNSP Protocol</a></li></ul></nav>`,
  },
  "/wavelength-lang": {
    title: "WavelengthScript — Physics-Native Programming Language",
    description: "WavelengthScript: agents at spectral Ψ addresses, messages are photon packets, fees from E=hf. Compiles to WNSP bytecode. Step-debug in the browser WNSP VM.",
    canonical: `${BASE}/wavelength-lang`,
    ogTitle: "WavelengthScript — The Language the Universe Runs On",
    ogDescription: "Physics-native language: spectral addresses, photon packets, E=hf fees. Compiles to WNSP bytecode. Browser-native WNSP VM. CE→SE pipeline. AGPL-3.0.",
    twitterTitle: "WavelengthScript v1.0",
    twitterDescription: "The language the universe runs on. Agents at spectral addresses. Photon packets. E=hf computation costs. WNSP bytecode.",
    jsonLd: softwareApp({ url: `${BASE}/wavelength-lang`, name: "WavelengthScript", description: "Physics-native programming language. Agents at spectral Ψ addresses. Messages are photon packets. Fees derived from E=hf. Compiles to WNSP bytecode." }),
    bodyHtml: `<h1>WavelengthScript — The Language the Universe Runs On</h1><p>WavelengthScript is a physics-native programming language where agents live at spectral Ψ addresses, messages are photon packets, and computation costs are derived from E=hf. It compiles to WNSP bytecode and runs in the browser-native WNSP VM. No installation required.</p><ul><li>Spectral Ψ addressing — agents positioned at wavelength coordinates</li><li>Photon packet messaging — every send has a physics-derived energy cost</li><li>E=hf computation fees — shorter wavelength = higher authority = higher cost</li><li>Compiles to WNSP bytecode</li><li>Step-debug in the browser WNSP VM</li><li>AGPL-3.0 licensed</li></ul><p>WavelengthScript is written in the language of photonic hardware. When photonic ASICs arrive (~2032), no rewrite is needed — the architecture already speaks in wavelengths.</p><nav><ul><li><a href="${BASE}/wnsp-vm">WNSP Virtual Machine (run bytecode)</a></li><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline (compile &amp; run)</a></li><li><a href="${BASE}/ce-code-writer">CE Code Writer</a></li></ul></nav>`,
  },
  "/wnsp-vm": {
    title: "WNSP Virtual Machine — Browser-Native Bytecode Interpreter",
    description: "Browser-native bytecode interpreter for WavelengthScript. Execute instructions step-by-step with Ψ channel registers. No installation required.",
    canonical: `${BASE}/wnsp-vm`,
    ogTitle: "WNSP VM — Browser-Native Bytecode Interpreter",
    ogDescription: "Step-through WavelengthScript bytecode in your browser. Ψ channel registers. Physics-enforced execution. Run CE→SE pipeline output directly.",
    twitterTitle: "WNSP Virtual Machine",
    twitterDescription: "Browser-native WNSP bytecode interpreter. Ψ registers. Step-debug WavelengthScript programs. No install.",
    jsonLd: softwareApp({ url: `${BASE}/wnsp-vm`, name: "WNSP Virtual Machine", description: "Browser-native bytecode interpreter for WavelengthScript. Each Ψ channel acts as a spectral register. Step-by-step execution with full register inspection." }),
    bodyHtml: `<h1>WNSP Virtual Machine — Browser-Native Bytecode Interpreter</h1><p>The WNSP VM is a browser-native bytecode interpreter for WavelengthScript programs. Execute instructions step-by-step with each Ψ channel acting as a spectral register. No installation required — runs entirely in your browser.</p><ul><li>Step-by-step bytecode execution with full register inspection</li><li>Each Ψ channel is a spectral register (${PSI_CHANNEL_FORMULA})</li><li>Physics-enforced execution — fees computed from E=hf</li><li>Accepts bytecode output directly from the CE→SE pipeline</li><li>Run, pause, and step through WavelengthScript programs</li></ul><nav><ul><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline — compile to bytecode</a></li><li><a href="${BASE}/wavelength-lang">WavelengthScript Language Specification</a></li></ul></nav>`,
  },
  "/ce-se-pipeline": pipelinePageMeta,
  "/learn": { ...pipelinePageMeta },
  "/hardware-spec": {
    title: "NexusOS Hardware Spec — SNIC, PHR-1 & Relay Mesh (AGPL-3.0)",
    description: "Formal specification of SNIC, PHR-1 bifilar resonator, Spectral Relay Mesh v1, and WavelengthScript Compiler α. Silicon nitride (SiN) LPCVD substrate — 500–2500 nm transparency window, 51,200 channels. First public disclosure 2026-05-16. AGPL-3.0.",
    canonical: `${BASE}/hardware-spec`,
    ogTitle: "NexusOS Hardware Specification — AGPL-3.0",
    ogDescription: "SNIC, PHR-1, Spectral Relay Mesh v1, WavelengthScript Compiler α. First public disclosure 2026-05-16. AGPL-3.0. Open forever — improvements must be contributed back.",
    ogType: "product",
    twitterTitle: "NexusOS Hardware Specification",
    twitterDescription: "SNIC photonic NIC, PHR-1 resonator, Spectral Relay Mesh. First disclosed 2026-05-16. AGPL-3.0.",
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "name": "NexusOS Hardware Specification",
        "url": `${BASE}/hardware-spec`,
        "description": "Formal specification for SNIC, PHR-1, Spectral Relay Mesh v1, and WavelengthScript Compiler α. First public disclosure 2026-05-16. AGPL-3.0.",
        "publisher": { "@type": "Organization", "name": "NexusOS", "url": BASE },
        "license": "https://www.gnu.org/licenses/agpl-3.0.en.html",
        "datePublished": "2026-05-16",
      },
      hardwareProduct({ name: "SNIC — Spectral Network Interface Card", url: `${BASE}/hardware-spec`, description: `${PSI_CHANNELS} Ψ channels (${PSI_CHANNEL_FORMULA}). CE lookups execute as physical wavelength selections in photonic waveguides. AGPL-3.0.`, image: SNIC_IMAGE }),
      hardwareProduct({ name: "PHR-1 — Physical Resonator", url: `${BASE}/hardware-spec`, description: "144-turn bifilar coil, Syncbox Controller firmware, WavelengthScript v1.0 API. First implementation of the ZERO-G state. First batch: 25 units. AGPL-3.0.", image: PHR1_IMAGE }),
    ],
    bodyHtml: `<h1>NexusOS Hardware Specification — AGPL-3.0</h1><p>The formal, AGPL-3.0-protected specification for the NexusOS hardware layer. First public disclosure: 2026-05-16. Open forever — any improvements must be contributed back to the community.</p><h2>Specifications Covered</h2><ul><li><strong>SNIC — Spectral Network Interface Card</strong>: ${PSI_CHANNELS} orthogonal channels (${PSI_CHANNEL_FORMULA}). CE lookups execute as physical wavelength selections in photonic waveguides. ⟨Ψᵢ|Ψⱼ⟩ = 0 by quantum mechanics.</li><li><strong>PHR-1 — Physical Resonator</strong>: 144-turn bifilar coil, Syncbox Controller firmware, WavelengthScript v1.0 API. First implementation of the ZERO-G state. First batch: 25 units.</li><li><strong>Spectral Relay Mesh v1</strong>: multi-hop WNSP packet routing across physical nodes using Ψ channel addressing.</li><li><strong>WavelengthScript Compiler α</strong>: source-to-bytecode compiler specification.</li><li><strong>Silicon Nitride (SiN) Substrate</strong>: LPCVD fabrication basis. Transparency window ~500–2500 nm covers the full NexusOS CE visible band (380–780 nm). ~10× lower propagation loss than silicon (~0.1 dB/cm), ~100× better power handling. Kerr nonlinearity supports OAM mode generation (null-core r_null = lλ/2π) and Ghost Node ZPE channels (α = 0 at integer octave resonance). Hybrid SiN + thin-film LiNbO₃ path for coherent frequency combs (~2030). Independently validated 2026-07-17. Note: correct channel count is 51,200 (256×50×2×2), not 51,600.</li></ul><p>License: AGPL-3.0. First public disclosure: 2026-05-16. All hardware improvements must be open-sourced.</p><nav><ul><li><a href="${BASE}/crowdfund">Hardware Founder Slots (25 available)</a></li><li><a href="${BASE}/hardware-lab">Hardware Lab</a></li><li><a href="${BASE}/resonance-cavity">Act 9 — Resonance Cavity &amp; OAM Physics</a></li><li><a href="${BASE}/oscillating-quanta">Theory of Compression States</a></li></ul></nav>`,
  },
  "/hardware-lab": {
    title: "NexusOS Hardware Lab — Physics Calibration & Live Spectrometer",
    description: "Interactive physics calibration verifier and live spectrometer for NexusOS hardware. Test CE encoding, verify wavelengths, calibrate SNIC channel mappings.",
    canonical: `${BASE}/hardware-lab`,
    ogTitle: "NexusOS Hardware Lab — Live Spectrometer",
    ogDescription: "Physics calibration verifier and live spectrometer. Test CE encoding accuracy, verify wavelength→Ψ channel mappings, and validate SNIC hardware integration.",
    twitterTitle: "NexusOS Hardware Lab",
    twitterDescription: "Live physics calibration. CE encoding verifier. SNIC channel mapping tester. Spectrometer interface.",
    jsonLd: softwareApp({ url: `${BASE}/hardware-lab`, name: "NexusOS Hardware Lab", description: "Interactive physics calibration verifier and live spectrometer for SNIC and PHR-1 hardware. Tests CE encoding accuracy and wavelength-to-Ψ channel mappings." }),
    bodyHtml: `<h1>NexusOS Hardware Lab — Physics Calibration &amp; Live Spectrometer</h1><p>The Hardware Lab provides an interactive physics calibration verifier and live spectrometer for NexusOS hardware integration. Test CE encoding accuracy, verify wavelength-to-Ψ channel mappings, and validate SNIC hardware integration — all in the browser.</p><ul><li>CE encoding verifier — confirm CE_TABLE[charCode % 128] output against reference values</li><li>Wavelength→Ψ channel mapping checker (${PSI_CHANNEL_FORMULA})</li><li>Live spectrometer interface for connected hardware</li><li>Physics calibration suite for PHR-1 and SNIC integration</li></ul><nav><ul><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li><li><a href="${BASE}/compression-explorer">Compression Explorer</a></li><li><a href="${BASE}/ce-code-writer">CE Code Writer</a></li></ul></nav>`,
  },
  "/compression-explorer": {
    title: "Compression Explorer — Interactive Λ=hf/c² Curve Visualisation",
    description: "Interactive Λ=hf/c² compression curve with authority band overlays, photon energy, compression mass, fee multiplier, normalized Λ, and Boltzmann entropy.",
    canonical: `${BASE}/compression-explorer`,
    ogTitle: "Compression Explorer — Λ=hf/c² Visualisation",
    ogDescription: "Interactive compression curve: authority bands, photon energy, Boltzmann entropy, fee multipliers. The physics of NexusOS, rendered across 380–780nm.",
    twitterTitle: "Compression Explorer — Λ=hf/c² Live",
    twitterDescription: "Interactive Λ=hf/c² compression curve. Authority bands, photon energies, fee multipliers. NexusOS physics, live.",
    ogType: "article",
    jsonLd: techArticle({ url: `${BASE}/compression-explorer`, name: "Compression Explorer — Λ=hf/c² Curve", description: "Interactive Λ=hf/c² compression curve. Authority band overlays, photon energy, Boltzmann entropy, and fee multipliers across the visible spectrum.", about: "Theory of Compression States, Λ=hf/c², photonic physics", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>Compression Explorer — Interactive Λ=hf/c² Curve</h1><p>An interactive SVG visualisation of the Λ=hf/c² compression curve across the full visible spectrum (380–780nm). Explore how authority, energy, fees, and entropy vary with wavelength — the physics foundation of every NexusOS address and transaction.</p><ul><li><strong>Authority bands</strong>: SYSTEM (shortest λ, highest energy) → KERNEL → USER → GUEST</li><li><strong>Photon energy</strong>: E=hf — computed live for each wavelength position</li><li><strong>Compression mass</strong>: Λ=hf/c² — the compression state at each frequency</li><li><strong>Fee multiplier</strong>: derived from compression state, enforced by the physics engine</li><li><strong>Normalized Λ</strong>: relative compression across the visible spectrum</li><li><strong>Boltzmann entropy</strong>: statistical entropy at each spectral position</li></ul><nav><ul><li><a href="${BASE}/oscillating-quanta">Theory of Compression States</a></li><li><a href="${BASE}/hardware-spec">Hardware Specification</a></li></ul></nav>`,
  },
  "/ce-code-writer": {
    title: "CE Code Writer — Human First Contact Spectral Encoder",
    description: "Live CE encoder with character chip visualisation, Code Builder, Integration Kit (Node.js/Python/Browser JS), and Spectral Linter. Map text to wavelengths.",
    canonical: `${BASE}/ce-code-writer`,
    ogTitle: "CE Code Writer — Spectral Encoder & Integration Kit",
    ogDescription: "Live CE encoding with character wavelength chips. Code Builder for app scaffolds. Integration snippets for Node.js, Python, and Browser JS. Spectral Linter coherence scoring.",
    twitterTitle: "CE Code Writer — Spectral Encoder",
    twitterDescription: "Map text to light frequencies. Live character chips, app scaffolds, integration kit, spectral linter.",
    jsonLd: softwareApp({ url: `${BASE}/ce-code-writer`, name: "CE Code Writer", description: "Live CE/SE encoding tool with character visualisation, code builder, and integration snippets for Node.js, Python, and browser JavaScript." }),
    bodyHtml: `<h1>CE Code Writer — Human First Contact Spectral Encoder</h1><p>The CE Code Writer is the Human First Contact interface for CE-SE encoding. Map any text to its electromagnetic spectral fingerprint — each character resolved to a visible-light wavelength using CE_TABLE[charCode % 128].</p><h2>Four Tabs</h2><ul><li><strong>Live Encode</strong>: paste any text and see each character rendered as a wavelength chip (380–780nm). Save encoded strings to the Spectral DB.</li><li><strong>Code Builder</strong>: generate single-component or full application scaffold code using CE encoding.</li><li><strong>Integration Kit</strong>: self-contained code snippets for Node.js, Python, and Browser JS. Includes sync verification and install commands.</li><li><strong>Spectral Linter</strong>: coherence scoring for CE-encoded data — check the spectral quality of your encoding.</li></ul><p>Algorithm: <code>CE_TABLE[charCode % 128]</code> — 128 bands, 380–780nm, 3.125nm per band. Install: <code>npm install nexusos-ce-encoder</code></p><nav><ul><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline</a></li><li><a href="${BASE}/compression-explorer">Compression Explorer</a></li></ul></nav>`,
  },
  "/ecosystem": {
    title: "NexusOS Ecosystem — Protocol, Hardware, and Token Network",
    description: "NexusOS ecosystem: WNSP protocol domains, hardware projects (SNIC, PHR-1), encoding standards (WASCII), and the NXT circular economy via the Orbital Treasury.",
    canonical: `${BASE}/ecosystem`,
    ogTitle: "NexusOS Ecosystem Overview",
    ogDescription: "10 ecosystem domains. WNSP protocol. SNIC photonic NIC. PHR-1 resonator. WASCII encoding. WavelengthScript. Orbital Treasury. NXT token. All connected by Λ=hf/c².",
    twitterTitle: "NexusOS Ecosystem",
    twitterDescription: "Protocol, hardware, encoding, and token — all unified by Λ=hf/c². 10 ecosystem domains.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      "name": "NexusOS Ecosystem",
      "url": `${BASE}/ecosystem`,
      "description": "The NexusOS ecosystem: WNSP protocol, SNIC photonic NIC, PHR-1 resonator, WASCII encoding, WavelengthScript, Orbital Treasury, and the NXT token. All unified by Λ=hf/c².",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
    },
    bodyHtml: `<h1>NexusOS Ecosystem — Protocol, Hardware, and Token Network</h1><p>The NexusOS ecosystem is a network of interconnected domains, hardware projects, encoding standards, and token infrastructure — all unified by the single equation Λ=hf/c².</p><h2>Protocol Layer</h2><ul><li><strong><a href="https://wnsp.dev">wnsp.dev</a></strong> — Developer portal for building physics-native applications on the WNSP protocol</li><li><strong><a href="https://wnsp.blog">wnsp.blog</a></strong> — Build log and protocol milestone updates</li><li><strong><a href="https://wascii.io">wascii.io</a></strong> — WASCII v2.0 encoding standard: every character has a wavelength</li><li><strong><a href="https://wavelengthscript.dev">wavelengthscript.dev</a></strong> — WavelengthScript language portal</li></ul><h2>Hardware Layer</h2><ul><li><strong><a href="https://snic.io">snic.io</a></strong> — SNIC photonic NIC: ${PSI_CHANNELS} orthogonal physical channels (~2032)</li><li><strong><a href="https://phr1.io">phr1.io</a></strong> — PHR-1 resonator: first ZERO-G state device (144-turn bifilar coil)</li><li><strong><a href="https://lambdagate.io">lambdagate.io</a></strong> — Lambda Gate substrate: Λ=hf/c² as physical computing layer</li><li><strong><a href="https://zerogstate.io">zerogstate.io</a></strong> — ZERO-G state physics and gravitational de-correlation research</li></ul><h2>Token &amp; Economic Layer</h2><ul><li><strong><a href="https://orbitaltreasury.io">orbitaltreasury.io</a></strong> — NXT circular economy: all fees governed on-chain, never burned</li><li><strong>NEXUS•WAVELENGTH (NXT)</strong> — 21 billion supply on Bitcoin Runes, etched at block 952596:379</li></ul><nav><ul><li><a href="${BASE}/wnsp">WNSP Protocol</a></li><li><a href="${BASE}/nxt-campaign">NXT Token Campaign</a></li><li><a href="${BASE}/crowdfund">Hardware Crowdfund</a></li></ul></nav>`,
  },
  "/network": {
    title: "NexusOS Spectral Network — Node Distribution by Authority Band",
    description: "Visualise node distribution across SYSTEM, KERNEL, USER, and GUEST authority bands. See spectral proximity, Ψ channel assignments, and live network topology.",
    canonical: `${BASE}/network`,
    ogTitle: "NexusOS Spectral Network",
    ogDescription: "Node distribution by authority band. SYSTEM, KERNEL, USER, GUEST bands. Spectral proximity visualisation. Real-time Ψ channel topology.",
    twitterTitle: "NexusOS Spectral Network",
    twitterDescription: "Spectral node map. Authority bands. Ψ channel topology. Real-time.",
    jsonLd: softwareApp({ url: `${BASE}/network`, name: "NexusOS Spectral Network", description: "Real-time visualisation of NexusOS node distribution across SYSTEM, KERNEL, USER, and GUEST authority bands. Shows Ψ channel assignments and spectral proximity." }),
    bodyHtml: `<h1>NexusOS Spectral Network — Node Distribution by Authority Band</h1><p>Visualise the live NexusOS node network organised by spectral authority band. Every node occupies a deterministic Ψ channel derived from its wavelength position. Spectral proximity determines routing efficiency — closer wavelengths route with lower energy cost.</p><ul><li><strong>SYSTEM band</strong>: shortest wavelength, highest energy, maximum authority</li><li><strong>KERNEL band</strong>: governance-capable nodes, can submit and vote on protocol proposals</li><li><strong>USER band</strong>: standard participant nodes</li><li><strong>GUEST band</strong>: longest wavelength, lowest energy, read-access nodes</li></ul><p>Each node's Ψ channel is derived from its spectral address using the WNSP Hilbert Space Channel Model: ${PSI_CHANNEL_FORMULA} = ${PSI_CHANNELS} orthogonal channels.</p><nav><ul><li><a href="${BASE}/wnsp">WNSP Protocol</a></li><li><a href="${BASE}/oscillating-quanta">Theory of Compression States</a></li><li><a href="${BASE}/compression-explorer">Compression Explorer</a></li></ul></nav>`,
  },
  "/open": {
    title: "NexusOS Open Charter — AGPL-3.0 and Open Science",
    description: "NexusOS is open under AGPL-3.0. All hardware specs, protocol standards, and software are open forever. Improvements must be contributed back.",
    canonical: `${BASE}/open`,
    ogTitle: "NexusOS Open Charter",
    ogDescription: "AGPL-3.0. All specs, protocols, and software open forever. Improvements must be returned to the community. Open science, open hardware.",
    twitterTitle: "NexusOS Open Charter",
    twitterDescription: "AGPL-3.0. Open hardware. Open protocol. Open forever.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "AboutPage",
      "name": "NexusOS Open Charter",
      "url": `${BASE}/open`,
      "description": "NexusOS is licensed under AGPL-3.0. All hardware specifications, protocol standards, and software are open forever. All improvements must be contributed back to the community.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
      "license": "https://www.gnu.org/licenses/agpl-3.0.en.html",
    },
    bodyHtml: `<h1>NexusOS Open Charter — AGPL-3.0 and Open Science</h1><p>NexusOS is committed to permanent openness. Every hardware specification, protocol standard, software library, and research finding is released under AGPL-3.0 — the strongest copyleft licence available. Open forever means open forever.</p><h2>What the Charter Covers</h2><ul><li><strong>Hardware specifications</strong>: SNIC, PHR-1, Spectral Relay Mesh v1, and WavelengthScript Compiler α are AGPL-3.0. Any manufacturer who improves these designs must release those improvements.</li><li><strong>Protocol standards</strong>: WNSP-CE v1.0, WNSP-SE v1.0, WNSP-URI v1.0, and the Hilbert Space Channel Model are open standards. No patents, no proprietary forks.</li><li><strong>Software</strong>: The NexusOS codebase, CE encoder packages (npm + pip), WNSP VM, and WavelengthScript compiler are all AGPL-3.0.</li><li><strong>Research</strong>: The Theory of Compression States and all derived physics proofs are public domain. Build on them freely.</li></ul><p>First public disclosure of hardware specifications: 2026-05-16. From that date forward, all NexusOS IP is irrevocably open.</p><nav><ul><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li><li><a href="${BASE}/constitution">NexusOS Constitution</a></li></ul></nav>`,
  },
  "/charter": {
    title: "NexusOS Open Charter — AGPL-3.0 and Open Science",
    description: "NexusOS is open under AGPL-3.0. All hardware specs, protocol standards, and software are open forever. Improvements must be contributed back.",
    canonical: `${BASE}/open`,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "AboutPage",
      "name": "NexusOS Open Charter",
      "url": `${BASE}/open`,
      "description": "NexusOS is licensed under AGPL-3.0. All hardware specifications, protocol standards, and software are open forever. All improvements must be contributed back to the community.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
      "license": "https://www.gnu.org/licenses/agpl-3.0.en.html",
    },
    bodyHtml: `<h1>NexusOS Open Charter — AGPL-3.0 and Open Science</h1><p>NexusOS is permanently open under AGPL-3.0. Every hardware specification, protocol standard, software library, and research finding is released under the strongest copyleft licence available. Open forever means open forever.</p><nav><ul><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li><li><a href="${BASE}/constitution">NexusOS Constitution</a></li></ul></nav>`,
  },
  "/encode": {
    title: "Live CE Encoder — Map Text to Electromagnetic Wavelengths",
    description: "Paste any text or code and instantly map each character to its visible-light wavelength. CE encoding: 128 bands, 380–780nm, 3.125nm per band. No login required.",
    canonical: `${BASE}/encode`,
    ogTitle: "Live CE Encoder — Text to Wavelength",
    ogDescription: "Paste code. Get its wavelength. 128 spectral bands. Instant physics-based encoding. No login.",
    twitterTitle: "Live CE Encoder",
    twitterDescription: "Map any text to visible-light wavelengths. 128 bands, 380–780nm. Instant, no login.",
    jsonLd: softwareApp({ url: `${BASE}/encode`, name: "NexusOS Live CE Encoder", description: "Live CE encoder mapping any text to visible-light wavelengths. 128 spectral bands, 380–780nm, 3.125nm per band. Instant, no login required." }),
    bodyHtml: `<h1>Live CE Encoder — Map Text to Electromagnetic Wavelengths</h1><p>Paste any text or code and instantly see each character mapped to its position in the visible light spectrum. The CE encoder uses the CE_TABLE algorithm: <code>nm = 380 + (charCode % 128) × 3.125</code> — 128 spectral bands across 380–780nm at 3.125nm per band.</p><p>No login required. Output includes wavelength (nm), Ψ channel coordinates (WDM, OAM, polarisation), authority band, and photon energy (E=hf).</p><nav><ul><li><a href="${BASE}/ce-code-writer">CE Code Writer — full encoder with integration snippets</a></li><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline — full 4-stage spectral compiler</a></li><li><a href="${BASE}/spectral-db">Spectral DB — save encoded fingerprints</a></li></ul></nav>`,
  },
  "/spectral-search": {
    title: "Spectral Search — Physics-Based Cross-Layer Search",
    description: "Search nodes, agents, users, documents, and channels by spectral proximity. Queries CE-encoded to λ; results ranked by EM proximity and Shannon coherence.",
    canonical: `${BASE}/spectral-search`,
    ogTitle: "Spectral Search — CE-Encoded Cross-Layer Search",
    ogDescription: "Queries encoded to wavelength. Results ranked by EM proximity and Shannon coherence. Search nodes, agents, users, channels, and documents.",
    twitterTitle: "NexusOS Spectral Search",
    twitterDescription: "Physics-based search. CE-encoded queries. EM proximity ranking.",
    jsonLd: softwareApp({ url: `${BASE}/spectral-search`, name: "NexusOS Spectral Search", description: "NexusOS cross-layer search. Queries CE-encoded to wavelengths, results ranked by EM proximity and Shannon coherence across nodes, agents, and documents." }),
    bodyHtml: `<h1>Spectral Search — Physics-Based Cross-Layer Search</h1><p>NexusOS Spectral Search is a cross-layer search engine that treats every query as a physical signal. Your search terms are CE-encoded to a wavelength position, and results are ranked by their electromagnetic proximity to that position combined with Shannon channel coherence scoring.</p><p>This means similar concepts naturally cluster near each other in the spectral address space — not because of keyword matching, but because their CE-encoded representations occupy nearby Ψ channels.</p><ul><li><strong>Query encoding</strong>: input text → CE_TABLE[charCode % 128] → wavelength position</li><li><strong>EM proximity ranking</strong>: results closest in wavelength to the query rank highest</li><li><strong>Shannon coherence</strong>: channel signal-to-noise quality incorporated in result scoring</li><li><strong>Cross-layer</strong>: searches nodes, agents, users, documents, and Ψ channels simultaneously</li></ul><nav><ul><li><a href="${BASE}/ce-code-writer">CE Code Writer — encode your own queries</a></li><li><a href="${BASE}/spectral-db">Spectral DB — indexed fingerprint database</a></li><li><a href="${BASE}/network">Spectral Network</a></li></ul></nav>`,
  },
  "/blockchain": {
    title: "NexusOS Blockchain — Physics-Based Block Explorer",
    description: "The NexusOS blockchain uses standard SHA-256 hashing with spectral addresses and physics-derived fees. Browse blocks, transactions, and spectral addresses anchored to WNSP Ψ channels.",
    canonical: `${BASE}/blockchain`,
    ogTitle: "NexusOS Blockchain — Physics-Based Block Explorer",
    ogDescription: "Browse NexusOS blocks and transactions. Spectral addresses. Physics-derived fees. WNSP Ψ channel anchoring. Standard SHA-256 hashing.",
    twitterTitle: "NexusOS Blockchain",
    twitterDescription: "Blockchain with spectral addresses, physics-derived fees and standard SHA-256 hashing. WNSP Ψ channel anchoring.",
    jsonLd: softwareApp({ url: `${BASE}/blockchain`, name: "NexusOS Block Explorer", description: "NexusOS block explorer. Browse blocks, transactions, and spectral address assignments. Blocks anchored to WNSP Ψ channels; fees derived from E=hf." }),
    bodyHtml: `<h1>NexusOS Blockchain — Physics-Based Block Explorer</h1><p>The NexusOS blockchain records blocks with standard SHA-256 hashing and adds spectral addresses and physics-derived fees. Each block is anchored to a WNSP Ψ channel. Transaction fees are derived from E=hf — the photon energy at the sender's spectral address. There are no proof-of-work puzzles; blocks are linked and checked with SHA-256 hashes.</p><h2>What Makes It Different</h2><ul><li><strong>Standard hashing</strong>: blocks are linked with SHA-256; there is no proof-of-work</li><li><strong>Spectral addresses</strong>: every participant has a deterministic Ψ channel address derived from their wavelength position</li><li><strong>Physics-derived fees</strong>: transaction cost = E=hf at the sender's spectral address — shorter wavelength = higher energy = higher fee</li><li><strong>WNSP Ψ channel anchoring</strong>: each block is labelled with a spectral channel position</li><li><strong>Blockchain auditor</strong>: the WNSP AI OS Kernel includes a built-in blockchain audit process that monitors chain consistency</li></ul><nav><ul><li><a href="${BASE}/wnsp">WNSP Protocol</a></li><li><a href="${BASE}/nxt-campaign">NXT Token — NEXUS•WAVELENGTH</a></li><li><a href="${BASE}/constitution">NexusOS Constitution (governance)</a></li></ul></nav>`,
  },
  "/indiegogo": {
    title: "NexusOS on Indiegogo — Fund Physics-Based Computing Hardware",
    description: "Fund the PHR-1 resonator, SNIC photonic NIC, and WavelengthScript compiler. Join the physics-computing revolution — AGPL-3.0, open hardware, open protocol.",
    canonical: `${BASE}/indiegogo`,
    ogTitle: "NexusOS Indiegogo Campaign",
    ogDescription: "Fund PHR-1 and SNIC hardware development. Physics-based computing. AGPL-3.0. Support the Kardashev Type I roadmap.",
    ogImage: "https://wnsp.io/crowdfund-og.jpg",
    twitterTitle: "NexusOS on Indiegogo",
    twitterDescription: "Fund physics-based computing hardware. PHR-1 resonator. SNIC photonic NIC. AGPL-3.0.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "Product",
      "name": "NexusOS Indiegogo Campaign — PHR-1 & SNIC",
      "url": `${BASE}/indiegogo`,
      "description": "Indiegogo crowdfunding campaign to fund development of the PHR-1 resonator, SNIC photonic NIC, and WavelengthScript compiler. Support the Kardashev Type I roadmap.",
      "brand": { "@type": "Organization", "name": "NexusOS" },
      "offers": {
        "@type": "Offer",
        "price": "100000",
        "priceCurrency": "NXT",
        "availability": "https://schema.org/LimitedAvailability",
        "seller": { "@type": "Organization", "name": "NexusOS" },
      },
    },
    bodyHtml: `<h1>NexusOS on Indiegogo — Fund Physics-Based Computing Hardware</h1><p>NexusOS is raising funds on Indiegogo to build the world's first physics-based computing hardware: the PHR-1 resonator and SNIC photonic NIC. Every contribution helps bring Λ=hf/c² from an equation to a physical device.</p><p>The NexusOS hardware stack is designed for a world where computation is not performed by logic gates, but by wavelength selections in photonic waveguides. Silicon is the bridge — photonics is the destination.</p><ul><li>PHR-1 resonator — first implementation of the ZERO-G state (144-turn bifilar coil)</li><li>SNIC photonic NIC — ${PSI_CHANNELS} orthogonal physical channels (~2032)</li><li>WavelengthScript compiler α — physics-native language toolchain</li><li>All hardware AGPL-3.0 — open forever, improvements must be returned</li></ul><nav><ul><li><a href="${BASE}/crowdfund">Full Crowdfund Details &amp; Tiers</a></li><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li></ul></nav>`,
  },
  "/nxt-campaign": {
    title: "NXT Token Campaign — NEXUS•WAVELENGTH on Bitcoin Runes",
    description: "NXT: 21 billion supply, 8 decimals, etched on Bitcoin at block 952596:379. All fees flow to the Orbital Treasury — never burned. Physics-enforced economy.",
    canonical: `${BASE}/nxt-campaign`,
    ogTitle: "NXT Token — NEXUS•WAVELENGTH on Bitcoin Runes",
    ogDescription: "21B supply. 8 decimals. Etched on Bitcoin at block 952596:379. Orbital Treasury. Never burned. Physics-enforced governance.",
    twitterTitle: "NXT Token — NEXUS•WAVELENGTH",
    twitterDescription: "21B supply on Bitcoin Runes. Orbital Treasury circular economy. Never burned.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "name": "NXT Token — NEXUS•WAVELENGTH on Bitcoin Runes",
      "url": `${BASE}/nxt-campaign`,
      "description": "NXT (NEXUS•WAVELENGTH) is the NexusOS utility token: 21 billion supply, 8 decimals, permanently etched on Bitcoin via the Runes protocol at block 952596:379. All protocol fees flow to the Orbital Treasury — never burned.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
    },
    bodyHtml: `<h1>NXT Token Campaign — NEXUS•WAVELENGTH on Bitcoin Runes</h1><p>NXT (NEXUS•WAVELENGTH) is the NexusOS utility token. It is permanently and irrevocably etched on Bitcoin as a Rune at block 952596:379. The supply is fixed. The fees are never burned. The circular economy is physics-enforced.</p><h2>Token Parameters</h2><ul><li><strong>Name</strong>: NEXUS•WAVELENGTH (NXT)</li><li><strong>Supply</strong>: 21,000,000,000 (21 billion)</li><li><strong>Decimals</strong>: 8</li><li><strong>Protocol</strong>: Bitcoin Runes</li><li><strong>Etched at</strong>: block 952596:379</li><li><strong>Fees</strong>: never burned — 100% to Orbital Treasury</li></ul><h2>How NXT Is Used</h2><ul><li>Transaction fees on the NexusOS physics blockchain</li><li>Governance voting (weighted by spectral authority band)</li><li>Hardware Founder crowdfund: 100,000 NXT per slot</li><li>Developer API key creation fee</li><li>Staking for WNUSD auto-collateral</li></ul><h2>The Orbital Treasury</h2><p>Every NXT fee collected goes to the Orbital Treasury, never burned. Five distribution buckets: Maintenance (35%), Deliverables (25%), Research (20%), Agent Rewards (10%), Nexus Charitable Trust (10%). Governed on-chain.</p><nav><ul><li><a href="${BASE}/orbital-treasury">Orbital Treasury</a></li><li><a href="${BASE}/crowdfund">Hardware Founder Slots</a></li><li><a href="${BASE}/constitution">NexusOS Constitution (governance)</a></li></ul></nav>`,
  },
  "/nostr": {
    title: "NexusOS Nostr Relay — Spectral-Verified Social Protocol",
    description: "NexusOS Nostr relay with spectral verification. Connect your Nostr client and publish notes anchored to WNSP Ψ channels. Physics-native social communication.",
    canonical: `${BASE}/nostr`,
    ogTitle: "NexusOS Nostr Relay",
    ogDescription: "Nostr relay with WNSP spectral verification. Publish notes anchored to Ψ channels. Physics-native social layer.",
    twitterTitle: "NexusOS Nostr Relay",
    twitterDescription: "Nostr + WNSP spectral anchoring. Physics-native social protocol.",
    jsonLd: softwareApp({ url: `${BASE}/nostr`, name: "NexusOS Nostr Relay", description: "Nostr relay with WNSP spectral verification. Notes anchored to WNSP Ψ channels for physics-native social communication with deterministic addressing." }),
    bodyHtml: `<h1>NexusOS Nostr Relay — Spectral-Verified Social Protocol</h1><p>The NexusOS Nostr relay extends the Nostr protocol with WNSP spectral verification. Every note published through the relay is anchored to a WNSP Ψ channel derived from the author's spectral address. This makes social communication physics-native — identities are wavelengths, not random key pairs.</p><h2>How to Connect</h2><p>Point any Nostr client at the NexusOS relay endpoint. Notes will be stored with their Ψ channel anchor, enabling spectral proximity sorting and physics-consistent identity resolution. Standard Nostr NIP compliance is maintained — existing clients work without modification.</p><h2>Spectral Verification Layer</h2><ul><li>Author identity anchored to a WNSP Ψ channel (wavelength, OAM mode, polarisation)</li><li>Notes indexed by spectral proximity for physics-consistent feed ordering</li><li>CE-encoded content fingerprints stored in Spectral DB</li><li>Maxwell equation consistency checked on relay-to-relay propagation</li></ul><nav><ul><li><a href="${BASE}/spectral-search">Spectral Search — find notes by wavelength proximity</a></li><li><a href="${BASE}/wnsp">WNSP Protocol Specification</a></li><li><a href="${BASE}/network">NexusOS Spectral Network</a></li></ul></nav>`,
  },

  // ── Alias paths pointing to canonical pages ───────────────────────────────
  "/wnsp/bridge": {
    title: "WNSP Bridge — TCP/IP Overlay for wnsp:// URIs",
    description: "TCP/IP overlay mapping wnsp:// URIs to HTTP resources via the wnsp_registry. Route spectral addresses from existing web infrastructure — no migration needed.",
    canonical: `${BASE}/wnsp-bridge`,
    jsonLd: softwareApp({ url: `${BASE}/wnsp-bridge`, name: "WNSP Bridge", description: "TCP/IP overlay that maps wnsp:// URIs to HTTP resources via the wnsp_registry." }),
    bodyHtml: `<h1>WNSP Bridge — TCP/IP Overlay for wnsp:// URIs</h1><p>The WNSP Bridge lets existing HTTP infrastructure understand <code>wnsp://</code> URIs without a full protocol migration. It maps each spectral address to a registered HTTP endpoint via the <code>wnsp_registry</code> database table, so any standard web client can reach WNSP-addressed resources today.</p><h2>How It Works</h2><ol><li>A <code>wnsp://Ψ(wdm,oam,pol)/path</code> URI is submitted to the bridge.</li><li>The bridge resolves the Ψ channel against the <code>wnsp_registry</code> to find the mapped HTTP URL.</li><li>The request is proxied to the HTTP target, and the response is returned with WNSP spectral headers attached.</li></ol><h2>Why This Matters</h2><p>WNSP addressing is deterministic and censorship-proof — derived from Maxwell equations, not DNS. The bridge layer is the transition tool: it makes WNSP-native resources reachable from today's web while the photonic hardware layer matures (~2032).</p><nav><ul><li><a href="${BASE}/wnsp-bridge">WNSP Bridge Tool</a></li><li><a href="${BASE}/spectral-router">Spectral Router — DNS-free packet routing</a></li><li><a href="${BASE}/wnsp">WNSP Protocol Specification</a></li></ul></nav>`,
  },
  "/nexus-spectral": {
    title: "NexusOS Spectral DB — CE-Encoded Spectral Fingerprint Database",
    description: "CE-encoded spectral fingerprint database. Save, search, and retrieve text, documents, and code by their electromagnetic signature using WASCII v2.0.",
    canonical: `${BASE}/spectral-db`,
    jsonLd: softwareApp({ url: `${BASE}/spectral-db`, name: "NexusOS Spectral DB", description: "Database for CE-encoded WASCII v2.0 spectral fingerprints. Supports spectral proximity search." }),
    bodyHtml: `<h1>NexusOS Spectral DB — CE-Encoded Spectral Fingerprint Database</h1><p>The Spectral DB is the NexusOS persistent store for CE-encoded spectral fingerprints. Every piece of text, document, or code saved here is converted to a WASCII v2.0 spectral vector — a unique electromagnetic signature derived from the visible-light frequency of each character. Content can be retrieved by exact match or by spectral proximity.</p><h2>What Gets Stored</h2><ul><li>CE-encoded character-level spectral fingerprints (wavelength, OAM mode, polarisation)</li><li>WASCII v2.0 spectral histograms for full documents and code snippets</li><li>Ψ channel anchors for Nostr notes and on-chain content</li><li>Media chunk manifests for P2P spectral media sharing</li></ul><h2>Spectral Proximity Search</h2><p>Queries are CE-encoded to a wavelength λ. Results are ranked by electromagnetic distance from λ, using Shannon channel coherence as a secondary signal. This enables semantic-like search without any language model — just physics.</p><nav><ul><li><a href="${BASE}/spectral-db">Open Spectral DB</a></li><li><a href="${BASE}/spectral-search">Spectral Search</a></li><li><a href="${BASE}/ce-code-writer">CE Code Writer — Live Encode</a></li></ul></nav>`,
  },
  "/nostr-relay": {
    title: "NexusOS Nostr Relay — Spectral-Verified Social Protocol",
    description: "NexusOS Nostr relay with spectral verification. Connect your Nostr client and publish notes anchored to WNSP Ψ channels.",
    canonical: `${BASE}/nostr`,
    jsonLd: softwareApp({ url: `${BASE}/nostr`, name: "NexusOS Nostr Relay", description: "Nostr relay with WNSP spectral verification. Notes anchored to WNSP Ψ channels." }),
    bodyHtml: `<h1>NexusOS Nostr Relay — Spectral-Verified Social Protocol</h1><p>The NexusOS Nostr relay is a standard Nostr protocol relay extended with WNSP spectral verification. Notes published here are anchored to the author's WNSP Ψ channel — their identity is a wavelength, not a random key pair.</p><h2>Connect Your Client</h2><p>Point any NIP-compliant Nostr client at the NexusOS relay endpoint. Existing clients work without modification. Spectral anchoring is layered on top of the standard Nostr event structure.</p><h2>Spectral Anchoring</h2><ul><li>Author public key → Ψ channel derivation via CE encoding</li><li>Notes indexed by spectral proximity for physics-consistent feed ordering</li><li>CE-encoded content fingerprints stored in the Spectral DB</li><li>Maxwell equation consistency checked on relay-to-relay propagation</li></ul><nav><ul><li><a href="${BASE}/nostr">Open Nostr Relay</a></li><li><a href="${BASE}/spectral-search">Spectral Search</a></li><li><a href="${BASE}/network">NexusOS Spectral Network</a></li></ul></nav>`,
  },
  "/research-presentation/developer-matrix": {
    title: "NexusOS Developer Matrix — Research & Integration Reference",
    description: "Full API surface, SDK reference, CE encoder packages (npm + pip), WavelengthScript toolchain, and developer key tiers. NexusOS Developer Matrix.",
    canonical: `${BASE}/developer-matrix`,
    ogType: "article",
    jsonLd: techArticle({ url: `${BASE}/developer-matrix`, name: "NexusOS Developer Matrix", description: "Full API surface, CE encoder (npm + pip), WavelengthScript toolchain, SDK reference, integration patterns.", about: "WNSP, WavelengthScript, CE encoding, developer API", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>NexusOS Developer Matrix — Research & Integration Reference</h1><p>The Developer Matrix is the consolidated integration reference for the NexusOS physics stack. It maps every entry point — REST endpoints, SDK packages, WNSP protocol hooks, WavelengthScript toolchain — to the underlying physics primitive it exposes.</p><h2>CE Encoder Packages</h2><ul><li><strong>npm</strong>: <code>npm install nexusos-ce-encoder</code> — CJS + ESM, TypeScript types, <code>ceEncode(text) → &#123; wavelength, band, psiChannel, energy &#125;</code></li><li><strong>pip</strong>: <code>pip install git+https://github.com/nexusosdaily-code/NexusOS#subdirectory=packages/ce-encoder-py</code> — bit-identical output, Python 3.8+</li></ul><h2>Integration Patterns</h2><ul><li><strong>Spectral addressing</strong>: CE-encode a resource name or user handle to derive its Ψ channel for routing and identity</li><li><strong>Physics-based fees</strong>: use <code>E = hf</code> where f = c / λ (λ from CE encoding) to calculate transaction costs deterministically</li><li><strong>WNSP VM execution</strong>: compile WavelengthScript programs and submit bytecode to the VM; read Ψ register state after halt</li><li><strong>Spectral DB writes</strong>: save CE fingerprints from any language using the REST API or SDK</li></ul><h2>Authority Bands</h2><p>Access tiers map to spectral authority bands: SYSTEM (ultraviolet, highest energy), KERNEL, USER, GUEST (infrared, lowest energy). Higher authority → shorter wavelength → higher fee.</p><nav><ul><li><a href="${BASE}/developer-matrix">Open Developer Matrix</a></li><li><a href="${BASE}/developer">Developer Portal</a></li></ul></nav>`,
  },
  // ── High-value public landing pages missing ROUTE_META ────────────────────
  "/developer": {
    title: "NexusOS Developer Portal — Build Physics-Native Applications",
    description: "Build on NexusOS: install the CE encoder (npm/pip), explore WavelengthScript, run the CE→SE pipeline, and access the full developer API. AGPL-3.0.",
    canonical: `${BASE}/developer`,
    ogTitle: "NexusOS Developer Portal — Build on the Wavelength of Light",
    ogDescription: "Install nexusos-ce-encoder. Build physics-native apps. WNSP VM, WavelengthScript, CE→SE pipeline, REST API. AGPL-3.0.",
    twitterTitle: "NexusOS Developer Portal",
    twitterDescription: "Physics-native computing: addresses are wavelengths, fees are photon energies. CE encoder on npm and pip.",
    jsonLd: [
      softwareApp({ url: `${BASE}/developer`, name: "NexusOS Developer Platform", description: "Developer portal for building physics-native applications on NexusOS: CE encoder, WNSP protocol, WavelengthScript, WNSP VM." }),
    ],
    bodyHtml: `<h1>NexusOS Developer Portal — Build on the Wavelength of Light</h1><p>NexusOS adds wavelength addressing and physics-derived fees on top of standard cryptography. Your addresses are wavelengths. Your fees are photon energies. Every character maps to a visible-light frequency via CE encoding. Start building in 5 minutes.</p><h2>Quick Start</h2><pre><code>npm install nexusos-ce-encoder</code></pre><pre><code>pip install git+https://github.com/nexusosdaily-code/NexusOS#subdirectory=packages/ce-encoder-py</code></pre><h2>Core Tools</h2><ul><li><strong><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline</a></strong>: any language to spectral bytecode in the browser</li><li><strong><a href="${BASE}/wnsp-vm">WNSP VM</a></strong>: browser-native bytecode interpreter with Ψ register inspection</li><li><strong><a href="${BASE}/wavelength-lang">WavelengthScript</a></strong>: physics-native programming language</li><li><strong><a href="${BASE}/ce-code-writer">CE Code Writer</a></strong>: live encoder with Node.js/Python/browser integration snippets</li></ul>`,
  },
  "/orbital-treasury": {
    title: "Orbital Treasury — NXT Circular Economy | NexusOS",
    description: "The Orbital Treasury is the economic core of NexusOS. All NXT protocol fees flow here — never burned. Five governance-controlled distribution buckets on-chain.",
    canonical: `${BASE}/orbital-treasury`,
    ogTitle: "Orbital Treasury — NXT Circular Economy",
    ogDescription: "All NXT fees flow to the Orbital Treasury — never burned. Five distribution buckets. Physics-enforced governance. 100% on-chain transparency.",
    ogType: "article",
    twitterTitle: "Orbital Treasury — NXT Circular Economy",
    twitterDescription: "NXT fees never burned. Five distribution buckets. On-chain governance. Full transparency.",
    jsonLd: techArticle({ url: `${BASE}/orbital-treasury`, name: "Orbital Treasury", description: "NexusOS economic engine. All NXT protocol fees collected here and distributed across five governance-controlled buckets. NXT supply is indestructible.", about: "NXT token, circular economy, on-chain governance, treasury", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>Orbital Treasury — NXT Circular Economy</h1><p>The Orbital Treasury is the economic core of NexusOS. Every NXT transaction fee flows here — never burned. The treasury distributes to five governance-controlled buckets, enforced on-chain by spectral authority weighting.</p><h2>Distribution Buckets</h2><ul><li><strong>Maintenance</strong>: 35% — infrastructure and codebase upkeep</li><li><strong>Deliverables</strong>: 25% — funded milestones and hardware builds</li><li><strong>Research</strong>: 20% — physics research and protocol development</li><li><strong>Agent Rewards</strong>: 10% — AI agent and contributor incentives</li><li><strong>Nexus Charitable Trust</strong>: 10% — in perpetuity, cannot be changed</li></ul><p>These ratios are governance parameters. KERNEL-band holders can propose changes via on-chain proposals, subject to vote weight thresholds. The Nexus Charitable Trust allocation is permanently locked — not a governance parameter.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token — NEXUS•WAVELENGTH</a></li><li><a href="${BASE}/constitution">NexusOS Constitution (governance)</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/build": {
    title: "Build With NexusOS — Contribute to Physics-Based Computing",
    description: "Build physics-native applications, contribute hardware research, join the spectral network, and help construct a Kardashev Type I civilization OS. AGPL-3.0.",
    canonical: `${BASE}/build`,
    ogTitle: "Build With NexusOS — Contribute to Physics-Based Computing",
    ogDescription: "Build apps on WNSP. Contribute hardware research. Join the spectral network. Help construct a Kardashev Type I civilization OS. AGPL-3.0.",
    twitterTitle: "Build With NexusOS",
    twitterDescription: "Physics-native apps, hardware research, spectral network. Build a Type I civilization OS. AGPL-3.0.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "AboutPage",
      "name": "Build With NexusOS",
      "url": `${BASE}/build`,
      "description": "Contribution guide for NexusOS: building applications on WNSP, contributing hardware research, joining the spectral network, and developing the physics stack. AGPL-3.0.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
    },
    bodyHtml: `<h1>Build With NexusOS — Contribute to Physics-Based Computing</h1><p>NexusOS is AGPL-3.0 and open for contributions at every layer: software, hardware, protocol, and research. Building on the physics stack means your code will still work when photonic ASICs arrive (~2032) — no rewrite required.</p><h2>Ways to Build</h2><ul><li><strong>Software applications</strong>: use the CE encoder (npm/pip), WNSP protocol, and WavelengthScript to build physics-native apps</li><li><strong>Hardware research</strong>: contribute to PHR-1 resonator and SNIC optical demonstrator builds — hardware specs are AGPL-3.0, improvements must be open-sourced</li><li><strong>Protocol development</strong>: propose improvements to WNSP via the on-chain governance system (KERNEL-band required)</li><li><strong>Physics research</strong>: contribute to the Theory of Compression States — all research is public domain</li></ul><nav><ul><li><a href="${BASE}/developer">Developer Portal</a></li><li><a href="${BASE}/open">Open Charter (AGPL-3.0)</a></li></ul></nav>`,
  },
  "/shareholders": {
    title: "NexusOS Shareholders — Founding Equity and Governance Rights",
    description: "NexusOS founding equity: Hardware Founder tier (25 slots), NXT Supporter tier, and the Nexus Charitable Trust (10% in perpetuity). Physics-weighted governance.",
    canonical: `${BASE}/shareholders`,
    ogTitle: "NexusOS Shareholders — Founding Equity",
    ogDescription: "25 Hardware Founder slots. NXT Supporter tier. Nexus Charitable Trust: 10% in perpetuity. Physics-weighted governance. AGPL-3.0 protects IP.",
    twitterTitle: "NexusOS Shareholders",
    twitterDescription: "25 Hardware Founder slots. NXT Supporter tier. Physics-weighted governance rights.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "name": "NexusOS Shareholders",
      "url": `${BASE}/shareholders`,
      "description": "NexusOS founding equity structure, governance rights, and the Nexus Charitable Trust. Hardware Founder and NXT Supporter tiers.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
    },
    bodyHtml: `<h1>NexusOS Shareholders — Founding Equity and Governance Rights</h1><p>NexusOS has two founding equity tiers and a permanent charitable trust allocation. All equity holders receive physics-weighted governance rights proportional to their spectral authority band.</p><h2>Hardware Founder (25 slots)</h2><p>100M sats / 100,000 NXT per slot. Founding equity in NexusOS. KERNEL-band spectral authority. First-production PHR-1 unit. Hardware Founder Rune badge. Name in the genesis block. Founding governance weight.</p><h2>NXT Supporter</h2><p>Variable sats amounts. NXT token allocation from the Orbital Treasury. USER-band spectral authority. Early access to WavelengthScript tooling and documentation.</p><h2>Nexus Charitable Trust</h2><p>10% of the Orbital Treasury is permanently allocated to the Nexus Charitable Trust. This is not a governance parameter — it cannot be changed by any proposal, regardless of vote weight. It exists in perpetuity.</p><nav><ul><li><a href="${BASE}/crowdfund">Crowdfund — Hardware Founder Slots</a></li><li><a href="${BASE}/orbital-treasury">Orbital Treasury</a></li><li><a href="${BASE}/constitution">NexusOS Constitution</a></li></ul></nav>`,
  },
  "/nexus-hardware-os": {
    title: "NexusOS Hardware OS — Photonic Computing Platform",
    description: "NexusOS Hardware OS: the OS layer for photonic computing hardware. PHR-1 resonator, SNIC photonic NIC, and WavelengthScript runtime. Physics-native to silicon.",
    canonical: `${BASE}/nexus-hardware-os`,
    ogTitle: "NexusOS Hardware OS — Photonic Computing Platform",
    ogDescription: "PHR-1 resonator + SNIC photonic NIC + WavelengthScript runtime. The OS layer for photonic hardware. Physics-native from protocol to silicon. AGPL-3.0.",
    twitterTitle: "NexusOS Hardware OS",
    twitterDescription: "Photonic computing platform. PHR-1 + SNIC + WavelengthScript runtime. Physics-native from protocol to silicon.",
    jsonLd: softwareApp({ url: `${BASE}/nexus-hardware-os`, name: "NexusOS Hardware OS", description: "OS layer for photonic computing. Bridges PHR-1 resonator, SNIC photonic NIC, and WavelengthScript runtime into a coherent physics-native platform." }),
    bodyHtml: `<h1>NexusOS Hardware OS — Photonic Computing Platform</h1><p>NexusOS Hardware OS is the operating system layer that bridges the WNSP protocol software stack to physical photonic hardware. It coordinates the PHR-1 resonator, the SNIC photonic NIC, and the WavelengthScript runtime into a coherent physics-native computing platform.</p><p>Silicon is the bridge. Photonics is the destination. The Hardware OS is designed so that no code rewrite is needed when silicon transitions to glass — it already speaks in wavelengths.</p><ul><li>PHR-1 resonator driver: 144-turn bifilar coil, Syncbox Controller, WavelengthScript v1.0 API</li><li>SNIC driver: ${PSI_CHANNELS} physical waveguide channels, zero-rewrite migration from software WNSP</li><li>WavelengthScript runtime: physics-native language execution on hardware registers</li><li>AGPL-3.0: all improvements must be open-sourced</li></ul><nav><ul><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li><li><a href="${BASE}/crowdfund">Hardware Founder Slots</a></li></ul></nav>`,
  },
  "/spectral-library": {
    title: "Spectral Library — NexusOS Knowledge Base",
    description: "Curated knowledge base of physics research, protocol docs, hardware specs, and developer guides — all CE-indexed by spectral proximity. NexusOS library.",
    canonical: `${BASE}/spectral-library`,
    ogTitle: "NexusOS Spectral Library — Physics Knowledge Base",
    ogDescription: "Physics research, protocol docs, hardware specs, and developer guides — indexed by spectral proximity and CE-encoded fingerprints.",
    twitterTitle: "NexusOS Spectral Library",
    twitterDescription: "Physics research and protocol documentation indexed by spectral proximity.",
    jsonLd: softwareApp({ url: `${BASE}/spectral-library`, name: "NexusOS Spectral Library", description: "Curated knowledge base: physics research, protocol docs, hardware specs, and developer guides for NexusOS. Indexed by CE-encoded spectral fingerprints." }),
    bodyHtml: `<h1>Spectral Library — NexusOS Knowledge Base</h1><p>The NexusOS Spectral Library is a curated knowledge base for the physics stack, protocol documentation, hardware specifications, and developer guides. All content is indexed by CE-encoded spectral fingerprints — search by electromagnetic proximity, not keywords.</p><h2>Library Sections</h2><ul><li><strong>Theory</strong>: Theory of Compression States, Λ=hf/c² derivation, Russell octave mapping, physics proofs</li><li><strong>Protocol</strong>: WNSP-CE, WNSP-SE, WNSP-URI specifications, Hilbert space channel model</li><li><strong>Hardware</strong>: SNIC, PHR-1, Spectral Relay Mesh, WavelengthScript Compiler α specifications</li><li><strong>Developer guides</strong>: CE encoder integration, WNSP VM bytecode, WavelengthScript language reference</li></ul><nav><ul><li><a href="${BASE}/spectral-search">Spectral Search</a></li><li><a href="${BASE}/spectral-db">Spectral DB</a></li></ul></nav>`,
  },
  "/resonance-cavity": {
    title: "Resonance Cavity — WNSP Channel Physics | NexusOS",
    description: "EM cavity physics underlying WNSP channel isolation. Whispering Gallery Mode resonance, mode volume calculations, and Q-factor analysis for spectral cavities.",
    canonical: `${BASE}/resonance-cavity`,
    ogTitle: "Resonance Cavity — WNSP Channel Physics",
    ogDescription: "WGM resonance physics underlying WNSP channel isolation. Mode volume, Q-factor, and the WGM resonance condition 2πR=nλ validated experimentally.",
    ogType: "article",
    twitterTitle: "NexusOS Resonance Cavity",
    twitterDescription: "WGM resonance physics. 2πR=nλ. Mode volume and Q-factor for WNSP channel isolation.",
    jsonLd: [
      techArticle({ url: `${BASE}/resonance-cavity`, name: "Resonance Cavity Physics", description: "EM cavity physics for WNSP channel isolation. Whispering Gallery Mode resonance validates the Russell octave structure and the ${PSI_CHANNELS}-channel Ψ geometry.", about: "WGM resonance, resonance cavity, WNSP channels, photonic computing", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
      breadcrumbList([
        { name: "NexusOS", item: `${BASE}/` },
        { name: "Physics Sequence", item: `${BASE}/oscillating-quanta` },
        { name: "Act 9 — The Cavity", item: `${BASE}/resonance-cavity` },
      ]),
    ],
    bodyHtml: `<h1>Resonance Cavity — WNSP Channel Physics</h1><p>The WNSP channel structure is grounded in electromagnetic cavity physics. Resonant cavities — including Whispering Gallery Mode (WGM) optical resonators — provide the physical implementation of the orthogonal channel model underlying NexusOS.</p><h2>Whispering Gallery Mode Resonance</h2><p>WGM resonators confine light in closed circular paths via total internal reflection. The resonance condition is: <code>2πR = nλ</code> where R is cavity radius, n is mode number (OAM quantum number), and λ is wavelength. This is structurally identical to Walter Russell's octave formula — validated experimentally by 2025 sub-mm wave research.</p><h2>Q-Factor and Channel Isolation</h2><p>High-Q WGM cavities achieve channel isolation exceeding 10⁶. The SNIC photonic NIC design targets Q > 10⁵ for each of its ${PSI_CHANNELS} Ψ channels, ensuring ⟨Ψᵢ|Ψⱼ⟩ = 0 is maintained in hardware as well as theory.</p><nav><ul><li><a href="${BASE}/evidence">Experimental Evidence</a></li></ul></nav>`,
  },
  "/join-community": {
    title: "Join the NexusOS Community — Builders & Researchers",
    description: "Join NexusOS: connect with hardware builders, protocol researchers, WavelengthScript developers, and spectral network operators. Build a Type I civilization.",
    canonical: `${BASE}/join-community`,
    ogTitle: "Join the NexusOS Community",
    ogDescription: "Hardware builders, protocol researchers, WavelengthScript developers, spectral network operators. One mission: Kardashev Type I. Join us.",
    twitterTitle: "Join the NexusOS Community",
    twitterDescription: "Hardware builders. Protocol researchers. WavelengthScript developers. Kardashev Type I.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "AboutPage",
      "name": "Join the NexusOS Community",
      "url": `${BASE}/join-community`,
      "description": "Community portal for NexusOS: hardware builders, protocol researchers, WavelengthScript developers, and spectral network operators working toward a Kardashev Type I civilization OS.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
    },
    bodyHtml: `<h1>Join the NexusOS Community — Builders, Researchers, and Spectral Pioneers</h1><p>NexusOS is a community of people who believe physics is a better foundation for computing than cryptography. If you build hardware, write physics, develop software, or want to be part of the Kardashev Type I project, you belong here.</p><h2>Who Is Building</h2><ul><li><strong>Hardware builders</strong>: photonics engineers, RF specialists, physics PhDs building PHR-1 and SNIC</li><li><strong>Protocol researchers</strong>: physicists and mathematicians contributing to the Theory of Compression States</li><li><strong>Software developers</strong>: building applications on WNSP, WavelengthScript, and the CE encoder</li><li><strong>Spectral network operators</strong>: running nodes, routing packets, and maintaining the ${PSI_CHANNELS}-channel network</li></ul><h2>Community Channels</h2><ul><li>Nostr relay: physics-native social communication anchored to WNSP Ψ channels</li><li>On-chain governance: KERNEL-band holders participate in protocol decisions</li><li>GitHub: <a href="https://github.com/nexusosdaily-code/NexusOS">github.com/nexusosdaily-code/NexusOS</a></li></ul><nav><ul><li><a href="${BASE}/developer">Developer Portal</a></li><li><a href="${BASE}/nostr">Nostr Relay</a></li><li><a href="${BASE}/open">Open Charter (AGPL-3.0)</a></li></ul></nav>`,
  },
  "/nostr-bridge": {
    title: "NexusOS Nostr Bridge — WNSP to Nostr Protocol Gateway",
    description: "The NexusOS Nostr Bridge connects WNSP to the Nostr social protocol. Route Nostr events through WNSP Ψ channels for physics-native social communication.",
    canonical: `${BASE}/nostr-bridge`,
    ogTitle: "NexusOS Nostr Bridge — WNSP to Nostr Gateway",
    ogDescription: "Route Nostr events through WNSP Ψ channels. Physics-native social communication. Nostr identity anchored to spectral wavelength addresses.",
    twitterTitle: "NexusOS Nostr Bridge",
    twitterDescription: "Nostr events routed through WNSP Ψ channels. Physics-native social communication.",
    jsonLd: softwareApp({ url: `${BASE}/nostr-bridge`, name: "NexusOS Nostr Bridge", description: "Gateway connecting the WNSP spectral protocol to the Nostr social protocol. Routes Nostr events through WNSP Ψ channels for physics-native social communication." }),
    bodyHtml: `<h1>NexusOS Nostr Bridge — WNSP to Nostr Protocol Gateway</h1><p>The NexusOS Nostr Bridge is a bidirectional gateway between the WNSP spectral protocol and the Nostr social protocol. Nostr events are routed through WNSP Ψ channels, and Nostr identities are anchored to spectral wavelength addresses derived from CE encoding.</p><p>This enables physics-native social communication: your Nostr identity becomes a wavelength, your posts are photon packets, and relay routing is determined by spectral proximity rather than arbitrary relay selection.</p><nav><ul><li><a href="${BASE}/nostr">Nostr Relay</a></li><li><a href="${BASE}/wnsp-bridge">WNSP Bridge</a></li><li><a href="${BASE}/spectral-search">Spectral Search</a></li></ul></nav>`,
  },
  "/community-mint": {
    title: "Community Mint — NXT Token Distribution | NexusOS",
    description: "NexusOS community mint distributes NXT tokens to early members, contributors, and hardware supporters. Physics-governed allocation from the Orbital Treasury.",
    canonical: `${BASE}/community-mint`,
    ogTitle: "NexusOS Community Mint — NXT Token Distribution",
    ogDescription: "NXT token distribution for early community members, contributors, and hardware supporters. Orbital Treasury allocation. Physics-enforced governance.",
    twitterTitle: "NexusOS Community Mint",
    twitterDescription: "NXT token distribution for community members and contributors. Orbital Treasury allocation.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "name": "NexusOS Community Mint",
      "url": `${BASE}/community-mint`,
      "description": "Community NXT token distribution for early members, contributors, and hardware supporters. Allocation governed by the Orbital Treasury and spectral authority bands.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
    },
    bodyHtml: `<h1>Community Mint — NXT Token Distribution</h1><p>The NexusOS community mint distributes NXT tokens to early community members, protocol contributors, and hardware supporters. Distribution is governed by the Orbital Treasury — physics-enforced, on-chain, fully transparent.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token Campaign</a></li><li><a href="${BASE}/orbital-treasury">Orbital Treasury</a></li><li><a href="${BASE}/crowdfund">Hardware Founder Slots</a></li></ul></nav>`,
  },
  "/marketplace": {
    title: "NexusOS Marketplace — Spectral Applications and Services",
    description: "Browse and deploy spectral-native apps, WavelengthScript contracts, CE encoder integrations, and physics-based services on the WNSP protocol.",
    canonical: `${BASE}/marketplace`,
    ogTitle: "NexusOS Marketplace — Spectral Apps and Services",
    ogDescription: "Deploy spectral-native apps, WavelengthScript contracts, CE encoder integrations, and physics-based services on the WNSP protocol.",
    twitterTitle: "NexusOS Marketplace",
    twitterDescription: "Spectral-native apps, WavelengthScript contracts, physics-based services on WNSP.",
    jsonLd: softwareApp({ url: `${BASE}/marketplace`, name: "NexusOS Marketplace", description: "Marketplace for spectral-native applications, WavelengthScript contracts, and physics-based services built on the WNSP protocol." }),
    bodyHtml: `<h1>NexusOS Marketplace — Spectral Applications and Services</h1><p>The NexusOS Marketplace is where physics-native applications, WavelengthScript contracts, and WNSP protocol services are deployed and discovered. All marketplace listings are CE-indexed by electromagnetic fingerprint — find apps by spectral proximity.</p><nav><ul><li><a href="${BASE}/developer">Build on NexusOS</a></li><li><a href="${BASE}/spectral-search">Spectral Search</a></li><li><a href="${BASE}/wavelength-lang">WavelengthScript</a></li></ul></nav>`,
  },
  "/wsats": {
    title: "wSATS — Wrapped Satoshis on NexusOS | Physics-Native Bitcoin",
    description: "wSATS wraps Bitcoin satoshis in the NexusOS physics stack. Bitcoin's value unit with WNSP spectral addressing, physics-derived fees, and CE-encoded operations.",
    canonical: `${BASE}/wsats`,
    ogTitle: "wSATS — Wrapped Satoshis on NexusOS",
    ogDescription: "Bitcoin satoshis + WNSP spectral addressing. Physics-derived fees. CE-encoded transactions. wSATS bridges Bitcoin to the spectral economy.",
    twitterTitle: "wSATS — Physics-Native Bitcoin",
    twitterDescription: "Wrapped satoshis + WNSP spectral addressing + CE encoding. Bitcoin meets physics.",
    jsonLd: softwareApp({ url: `${BASE}/wsats`, name: "wSATS — Wrapped Satoshis on NexusOS", description: "wSATS wraps Bitcoin satoshis in the NexusOS physics stack, enabling WNSP spectral addressing, physics-derived fees, and CE-encoded on-chain operations." }),
    bodyHtml: `<h1>wSATS — Wrapped Satoshis on NexusOS</h1><p>wSATS wraps Bitcoin satoshis in the NexusOS physics stack. Every wSATS token carries the value of a Bitcoin satoshi with the spectral addressing, physics-derived fees, and CE encoding of the WNSP protocol. Bridge your Bitcoin value into the spectral economy without losing Bitcoin's monetary properties.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/wnsp">WNSP Protocol</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/wnsp/ordinals": {
    title: "WNSP Ordinals — Bitcoin Ordinals with Spectral Verification",
    description: "Bitcoin Ordinals inscribed and verified with WNSP spectral signatures. CE-encoded content, Ψ channel anchoring, and physics-native provenance for artefacts.",
    canonical: `${BASE}/wnsp-ordinals`,
    ogTitle: "WNSP Ordinals — Spectral-Verified Bitcoin Ordinals",
    ogDescription: "Bitcoin Ordinals + WNSP spectral verification. CE-encoded inscription content. Ψ channel anchoring. Physics-native provenance.",
    twitterTitle: "WNSP Ordinals — Bitcoin + Physics",
    twitterDescription: "Bitcoin Ordinals with WNSP spectral signatures. CE-encoded content, Ψ channel anchoring.",
    jsonLd: softwareApp({ url: `${BASE}/wnsp-ordinals`, name: "WNSP Ordinals", description: "Bitcoin Ordinals with WNSP spectral verification: CE-encoded inscription content and Ψ channel anchoring for physics-native provenance." }),
    bodyHtml: `<h1>WNSP Ordinals — Bitcoin Ordinals with Spectral Verification</h1><p>WNSP Ordinals extends the Bitcoin Ordinals protocol with WNSP spectral verification. Inscription content is CE-encoded to a wavelength position, and the resulting Ψ channel address is anchored on-chain. This gives every WNSP Ordinal a physics-native provenance trail that is as permanent as the Bitcoin blockchain itself.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token (NEXUS•WAVELENGTH Rune)</a></li><li><a href="${BASE}/wnsp">WNSP Protocol</a></li><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline</a></li></ul></nav>`,
  },
  // ── Previously missing sitemap pages ─────────────────────────────────────

  "/wnsp-bridge": {
    title: "WNSP Bridge — TCP/IP Overlay for wnsp:// URIs",
    description: "TCP/IP overlay that maps wnsp://Ψ(wdm,oam,pol)/path to HTTP endpoints via the wnsp_registry. Enables incremental WNSP adoption without replacing your stack.",
    canonical: `${BASE}/wnsp-bridge`,
    ogTitle: "WNSP Bridge — TCP/IP Overlay for Spectral URIs",
    ogDescription: "Map wnsp://Ψ(wdm,oam,pol)/path to HTTP endpoints. Bridge layer for incremental WNSP adoption. wnsp_registry database. No full protocol migration required.",
    twitterTitle: "WNSP Bridge Layer",
    twitterDescription: "wnsp:// URI to HTTP bridge. Spectral routing over TCP/IP. Incremental WNSP adoption path.",
    jsonLd: softwareApp({ url: `${BASE}/wnsp-bridge`, name: "WNSP Bridge", description: "TCP/IP overlay mapping wnsp:// URIs to HTTP resources via the wnsp_registry. Allows existing web infrastructure to route WNSP spectral addresses." }),
    bodyHtml: `<h1>WNSP Bridge — TCP/IP Overlay for wnsp:// URIs</h1><p>The WNSP Bridge is a TCP/IP overlay layer that maps <code>wnsp://Ψ(wdm,oam,pol)/path</code> URIs to HTTP resources via the <code>wnsp_registry</code> database. It allows existing web infrastructure to participate in WNSP spectral routing incrementally — no full protocol migration required.</p><p>Any application that can make an HTTP request can resolve a WNSP spectral address through the bridge. The bridge translates the Ψ channel triplet (WDM index, OAM mode, polarisation) to a registered HTTP endpoint, maintaining a physics-consistent routing table.</p><ul><li>Maps <code>wnsp://Ψ(wdm,oam,pol)/path</code> → HTTP endpoints</li><li>Registry backed by the <code>wnsp_registry</code> database table</li><li>Incremental adoption — no protocol stack replacement needed</li><li>Preserves Ψ channel semantics across the TCP/IP boundary</li></ul><nav><ul><li><a href="${BASE}/spectral-router">Spectral Router (native WNSP routing)</a></li><li><a href="${BASE}/wnsp">WNSP Protocol Specification</a></li><li><a href="${BASE}/developer-matrix">Developer Integration Reference</a></li></ul></nav>`,
  },
  "/spectral-router": {
    title: "Spectral Router — DNS-Free Packet Routing via Ψ Channels",
    description: "DNS-free packet routing using Ψ channel addressing. Destinations CE-encoded to wavelengths — no registrars, no name servers, no single point of failure.",
    canonical: `${BASE}/spectral-router`,
    ogTitle: "Spectral Router — DNS-Free Ψ Channel Routing",
    ogDescription: `Route packets without DNS. CE-encoded Ψ channel addresses. Spectral proximity routing. Physics-native networking on ${PSI_CHANNELS} orthogonal channels.`,
    twitterTitle: "NexusOS Spectral Router",
    twitterDescription: "DNS-free packet routing via Ψ channels. CE-encoded addresses. Physics-native networking.",
    jsonLd: softwareApp({ url: `${BASE}/spectral-router`, name: "NexusOS Spectral Router", description: "DNS-free packet routing using Ψ channel addressing. Destination addresses are CE-encoded to wavelengths on the fly across ${PSI_CHANNELS} orthogonal channels." }),
    bodyHtml: `<h1>Spectral Router — DNS-Free Packet Routing via Ψ Channels</h1><p>The NexusOS Spectral Routing Engine replaces DNS with physics. Packets are routed between network nodes using Ψ channel addressing — destination addresses are CE-encoded to wavelengths on the fly, and the routing algorithm selects the path of least electromagnetic distance.</p><p>There are no domain name servers, no registrars, and no single point of control. Any node that knows its Ψ channel can send and receive packets. Routing efficiency is proportional to spectral proximity — nodes at similar wavelengths route with lower energy cost.</p><ul><li>DNS-free — no registrars, no name servers, no single point of failure</li><li>CE-encoded addresses derived deterministically from content</li><li>Spectral proximity routing — shorter EM distance = lower routing cost</li><li>${PSI_CHANNELS} orthogonal Ψ channels as the full routing address space</li><li>Physics-native: routing cost derived from E=hf energy difference</li></ul><nav><ul><li><a href="${BASE}/wnsp-bridge">WNSP Bridge (TCP/IP compatibility layer)</a></li><li><a href="${BASE}/network">Spectral Network Visualisation</a></li><li><a href="${BASE}/wnsp">WNSP Protocol Specification</a></li></ul></nav>`,
  },
  "/spectral-contracts": {
    title: "Spectral Contracts — Physics-Signed Document Signing",
    description: "Document signing with ML-DSA-65 post-quantum signatures (NIST FIPS 204), recorded on the NexusOS chain and checked offline. AGPL-3.0.",
    canonical: `${BASE}/spectral-contracts`,
    ogTitle: "Spectral Contracts — Post-Quantum Document Signing",
    ogDescription: "Document signing with ML-DSA-65 post-quantum signatures, recorded on the NexusOS chain and checked offline. AGPL-3.0.",
    twitterTitle: "Spectral Contracts — NexusOS",
    twitterDescription: "Document signing with ML-DSA-65 post-quantum signatures, checked offline.",
    jsonLd: softwareApp({ url: `${BASE}/spectral-contracts`, name: "NexusOS Spectral Contracts", description: "Document signing with ML-DSA-65 post-quantum signatures over the text's SHA-256 fingerprint, recorded on the NexusOS chain and checked offline. AGPL-3.0." }),
    bodyHtml: `<h1>Spectral Contracts — Post-Quantum Document Signing</h1><p>Spectral Contracts sign the text's SHA-256 fingerprint, a receipt ID and the time with the account's ML-DSA-65 key (NIST FIPS 204). NexusOS holds this key for the account (operator-custodial). Each signature is recorded on the NexusOS chain with a WavelengthScript proof and can be checked offline.</p><p>The earlier <code>SHA-256(content) ⊕ hex(λ_signer)</code> value is a content label tied to the signer's wavelength. It is not a signature and does not replace public-key infrastructure.</p><ul><li>Signature: ML-DSA-65 (NIST FIPS 204)</li><li>Keys held by NexusOS for each account (operator-custodial)</li><li>Recorded on the NexusOS chain and checked offline</li><li>AGPL-3.0 licensed</li></ul><nav><ul><li><a href="${BASE}/wnsp">WNSP Protocol Specification</a></li><li><a href="${BASE}/ce-code-writer">CE Code Writer</a></li><li><a href="${BASE}/constitution">NexusOS Constitution (governance)</a></li></ul></nav>`,
  },
  "/campaign": {
    title: "NexusOS Infrastructure Campaign — Building a Type I Civilisation",
    description: "Fund the PHR-1 resonator, SNIC photonic NIC, and WavelengthScript compiler. 25 Hardware Founder slots, NXT Supporter packs, and Spectral Bundles.",
    canonical: `${BASE}/campaign`,
    ogTitle: "NexusOS Infrastructure Campaign",
    ogDescription: "25 Hardware Founder slots. PHR-1 resonator, SNIC photonic NIC. Fund the world's first physics-based computing hardware. 100M sats / 100,000 NXT per slot.",
    ogImage: "https://wnsp.io/crowdfund-og.jpg",
    twitterTitle: "NexusOS Infrastructure Campaign",
    twitterDescription: "PHR-1 resonator. SNIC photonic NIC. 25 Hardware Founder slots. Building infrastructure for a Type I Civilisation.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "Product",
      "name": "NexusOS Infrastructure Campaign — PHR-1 & SNIC",
      "url": `${BASE}/campaign`,
      "description": "Hardware crowdfunding campaign for the PHR-1 resonator and SNIC photonic NIC. 25 Hardware Founder slots at 100M sats / 100,000 NXT each. Each contribution is recorded on-chain.",
      "brand": { "@type": "Organization", "name": "NexusOS" },
      "offers": {
        "@type": "Offer",
        "price": "100000",
        "priceCurrency": "NXT",
        "availability": "https://schema.org/LimitedAvailability",
        "seller": { "@type": "Organization", "name": "NexusOS" },
      },
    },
    bodyHtml: `<h1>NexusOS Infrastructure Campaign — Building a Type I Civilisation</h1><p>The NexusOS infrastructure campaign funds the world's first physics-based computing hardware stack, one photonic component at a time. The PHR-1 resonator and SNIC photonic NIC bring the Λ=hf/c² compression equation from software simulation into physical reality. Every contribution is recorded on-chain, permanently.</p><h2>Campaign Tiers</h2><ul><li><strong>Hardware Founder</strong>: 100M sats / 100,000 NXT — one of 25 first-production PHR-1 units, KERNEL-band spectral authority, Hardware Founder Rune badge</li><li><strong>NXT Supporter</strong>: various sats amounts — NXT token allocation, USER-band authority, early access to WavelengthScript tooling</li><li><strong>Spectral Bundle</strong>: CE encoder + documentation + Ψ channel reservation</li></ul><nav><ul><li><a href="${BASE}/campaign">Infrastructure Campaign</a></li><li><a href="${BASE}/crowdfund">NXT Crowdfund</a></li><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li><li><a href="${BASE}/nxt-campaign">NXT Token — NEXUS•WAVELENGTH</a></li></ul></nav>`,
  },
  "/evidence": {
    title: "NexusOS Evidence — Experimental Physics Validation",
    description: "Experimental evidence for the Theory of Compression States: sub-mm wave geometry, THz spectroscopy, and WGM resonance consistent with the Λ=hf/c² model.",
    canonical: `${BASE}/evidence`,
    ogTitle: "NexusOS Evidence — Physics Validation",
    ogDescription: "Experimental evidence for the Theory of Compression States. THz research, WGM spectroscopy, Berry phase measurements. Independent validation of Λ=hf/c² and WNSP channel geometry.",
    twitterTitle: "NexusOS Physics Evidence",
    twitterDescription: "Experimental validation of Λ=hf/c². THz research, WGM spectroscopy, Berry phase measurements.",
    ogType: "article",
    jsonLd: [
      techArticle({ url: `${BASE}/evidence`, name: "NexusOS Physics Evidence", description: "Experimental evidence for the Theory of Compression States: THz spectroscopy and WGM resonance consistent with Λ=hf/c² and the ${PSI_CHANNELS}-channel Ψ geometry.", about: "Theory of Compression States, THz spectroscopy, WGM resonance, experimental physics", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
      breadcrumbList([
        { name: "NexusOS", item: `${BASE}/` },
        { name: "Theory", item: `${BASE}/oscillating-quanta` },
        { name: "Physics Evidence", item: `${BASE}/evidence` },
      ]),
    ],
    bodyHtml: `<h1>NexusOS Evidence — Experimental Physics Validation</h1><p>The Theory of Compression States is not purely theoretical. The following experimental and observational evidence independently supports the Λ=hf/c² model and the ${PSI_CHANNELS}-channel Ψ geometry underlying NexusOS.</p><h2>Key Evidence Categories</h2><ul><li><strong>Sub-mm wave geometry</strong>: 2025 THz research validates the Ψ channel spacing predicted by the WNSP Hilbert space channel model. Observed spectral separations match the ${PSI_CHANNEL_FORMULA} geometry.</li><li><strong>Whispering Gallery Mode (WGM) resonance</strong>: WGM spectroscopy results are consistent with the Russell octave structure used to derive OAM mode indices in the ${PSI_CHANNELS}-channel model.</li><li><strong>Berry phase measurements</strong>: Topological phase accumulation in resonant waveguides maps to the Λ=hf/c² extension via Berry phase → compression mass correction.</li><li><strong>Flerovium-114</strong>: Spectral characteristics of element 114 align with SYSTEM-band frequency predictions in the compression state model.</li></ul><nav><ul><li><a href="${BASE}/oscillating-quanta">Theory of Compression States</a></li><li><a href="${BASE}/compression-explorer">Interactive Compression Curve</a></li><li><a href="${BASE}/hardware-lab">Hardware Lab</a></li></ul></nav>`,
  },
  "/spectral-db": {
    title: "Spectral DB — CE-Encoded Spectral Fingerprint Database",
    description: "NexusOS Spectral DB stores CE-encoded spectral fingerprints for text, documents, and code. Save, search, and retrieve content by its electromagnetic signature.",
    canonical: `${BASE}/spectral-db`,
    ogTitle: "Spectral DB — Spectral Fingerprint Database",
    ogDescription: "Store and retrieve content by electromagnetic signature. CE-encoded WASCII v2.0 fingerprints. Similarity search by spectral proximity. NexusOS data layer.",
    twitterTitle: "NexusOS Spectral DB",
    twitterDescription: "CE-encoded spectral fingerprint database. Save and search content by its electromagnetic signature.",
    jsonLd: softwareApp({ url: `${BASE}/spectral-db`, name: "NexusOS Spectral DB", description: "CE-encoded WASCII v2.0 spectral fingerprint database. Stores text, documents, and code indexed by EM signature; supports spectral proximity search." }),
    bodyHtml: `<h1>Spectral DB — CE-Encoded Spectral Fingerprint Database</h1><p>The NexusOS Spectral DB is the persistence layer for CE-encoded content. Every document, string, or code snippet stored in the Spectral DB is indexed by its electromagnetic signature — a WASCII v2.0 spectral fingerprint derived from CE_TABLE[charCode % 128] applied to each character.</p><p>This transforms content storage from keyword-based indexing to physics-based indexing. Similar content naturally occupies similar spectral positions, enabling similarity search by electromagnetic proximity rather than text matching.</p><ul><li>Stores CE-encoded WASCII v2.0 spectral fingerprints for any text content</li><li>Index: electromagnetic signature rather than keyword frequency</li><li>Similarity search: spectral proximity returns conceptually related content</li><li>Save-to-Spectral-DB available directly from the CE Code Writer Live Encode tab</li><li>Used by Spectral Search for cross-layer result ranking</li></ul><nav><ul><li><a href="${BASE}/ce-code-writer">CE Code Writer (save to Spectral DB)</a></li><li><a href="${BASE}/spectral-search">Spectral Search</a></li><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline</a></li></ul></nav>`,
  },
  "/constitution": {
    title: "NexusOS Constitution — Governance Framework and Protocol Law",
    description: "NexusOS governance: 11 live protocol parameters, authority bands, voting thresholds, proposal requirements, and NXT supply indestructibility clause.",
    canonical: `${BASE}/constitution`,
    ogTitle: "NexusOS Constitution — Governance and Protocol Law",
    ogDescription: "11 live protocol parameters. Physics-weighted governance. SYSTEM, KERNEL, USER, GUEST authority bands. Vote thresholds, proposal requirements, NXT indestructibility clause.",
    twitterTitle: "NexusOS Constitution",
    twitterDescription: "NexusOS governance: 11 protocol parameters, authority bands, voting thresholds. NXT indestructibility clause.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "name": "NexusOS Constitution",
      "url": `${BASE}/constitution`,
      "description": "Governance framework for NexusOS: 11 live protocol parameters governed on-chain, authority band voting weights (SYSTEM, KERNEL, USER, GUEST), proposal thresholds, and the NXT supply indestructibility clause.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
      "license": "https://www.gnu.org/licenses/agpl-3.0.en.html",
    },
    bodyHtml: `<h1>NexusOS Constitution — Governance Framework and Protocol Law</h1><p>The NexusOS Constitution is the governing document for the NexusOS protocol. It defines what can be changed, who can change it, how changes are ratified, and what can never be changed. The most important clause: the NXT supply is indestructible — fees are never burned.</p><h2>Governance Structure</h2><ul><li><strong>11 live protocol parameters</strong>: base fee rate, burn rate (always 0), treasury allocation ratios (5 buckets), minimum proposal stake, quorum threshold, vote weight floor, OAM mode count, WDM channel count — all adjustable by on-chain governance</li><li><strong>Authority band voting weights</strong>: SYSTEM &gt; KERNEL &gt; USER &gt; GUEST. Shorter wavelength = higher energy = higher governance authority. Physics determines voting weight, not token quantity alone.</li><li><strong>Proposal requirements</strong>: KERNEL-band or higher to submit. Proposals require specific vote counts and weight thresholds to pass.</li><li><strong>Immediate effect</strong>: ratified proposals trigger immediate updates to in-memory fee and burn stores — no waiting period.</li></ul><h2>Indestructibility Clause</h2><p>NXT fees are never burned. All protocol fees flow to the Orbital Treasury and are distributed across five on-chain governance-controlled buckets. The total NXT supply (21 billion) is permanent and conserved.</p><nav><ul><li><a href="${BASE}/open">Open Charter (AGPL-3.0)</a></li><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/constitution/compliance": {
    title: "Live Protocol Compliance · NexusOS",
    description: "Real-time constitutional compliance monitor for NexusOS — C-0001 non-dominance, C-0002 immutable rights, C-0005 physics supremacy, C-0006 NXT hard cap. Publicly verifiable.",
    canonical: `${BASE}/constitution/compliance`,
    ogTitle: "Live Protocol Compliance · NexusOS",
    ogDescription: "Real-time monitor for NexusOS constitutional articles C-0001 through C-0006. Non-dominance, immutable rights, physics supremacy, and NXT hard cap — all publicly verifiable.",
    twitterTitle: "NexusOS Live Compliance Dashboard",
    twitterDescription: "Real-time constitutional compliance — C-0001, C-0002, C-0005, C-0006. Publicly verifiable without logging in.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "name": "Live Protocol Compliance · NexusOS",
      "url": `${BASE}/constitution/compliance`,
      "description": "Real-time constitutional compliance monitor for the NexusOS protocol. Checks articles C-0001 (non-dominance), C-0002 (immutable rights), C-0005 (physics supremacy), and C-0006 (NXT hard cap). No login required.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
      "license": "https://www.gnu.org/licenses/agpl-3.0.en.html",
    },
    bodyHtml: `<h1>Live Protocol Compliance — NexusOS Constitutional Monitor</h1><p>This page shows the real-time compliance status of the NexusOS protocol against its constitutional articles. Data is fetched directly from the live protocol and refreshed every 30 seconds. No login is required — anyone can verify the protocol.</p><h2>Articles Monitored</h2><ul><li><strong>C-0001 Non-Dominance</strong>: no single wallet may hold more than 33% of the circulating NXT supply. The Genesis Execution Address is exempt by pre-constitutional right.</li><li><strong>C-0002 Immutable Rights</strong>: every wallet must hold at or above the Basic Human Living Standard floor (1,150 NXT).</li><li><strong>C-0005 Physics Supremacy</strong>: all live protocol fee and burn parameters must satisfy Maxwell's equations (E=hf/λ constraints). No parameter may violate the physics boundary.</li><li><strong>C-0006 NXT Hard Cap</strong>: total circulating supply may never exceed 21,000,000,000 NXT. Raising this ceiling requires a &gt;66% supermajority governance vote.</li></ul><nav><ul><li><a href="${BASE}/constitution">NexusOS Constitution</a></li><li><a href="${BASE}/governance">Governance</a></li></ul></nav>`,
  },
  "/developer-matrix": {
    title: "Developer Matrix — NexusOS API, SDK, and Integration Reference",
    description: "Full API surface, CE encoder (npm + pip), WavelengthScript toolchain, SDK reference, integration patterns, and developer key tiers. NexusOS Developer Hub.",
    canonical: `${BASE}/developer-matrix`,
    ogTitle: "NexusOS Developer Matrix",
    ogDescription: "Full API surface, CE encoder (npm + pip), WavelengthScript toolchain, SDK reference, integration patterns. Everything developers need to build on WNSP.",
    twitterTitle: "NexusOS Developer Matrix",
    twitterDescription: "API surface, CE encoder packages, WavelengthScript toolchain, integration patterns. Build on WNSP.",
    ogType: "article",
    jsonLd: techArticle({ url: `${BASE}/developer-matrix`, name: "NexusOS Developer Matrix", description: "NexusOS developer reference: REST API, CE encoder packages (npm and pip), WavelengthScript toolchain, SDK reference, key tiers, and integration patterns.", about: "WNSP, CE encoding, WavelengthScript, developer API", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>Developer Matrix — NexusOS API, SDK, and Integration Reference</h1><p>The NexusOS Developer Matrix is the complete reference for building physics-native applications on the WNSP stack. It covers the full API surface, both CE encoder packages, the WavelengthScript toolchain, mobile SDKs, and the developer key tier system.</p><h2>CE Encoder Packages</h2><ul><li><strong>npm</strong>: <code>npm install nexusos-ce-encoder</code> — CJS + ESM, TypeScript types, <code>ceEncode(text) → &#123; wavelength, band, psiChannel, energy &#125;</code></li><li><strong>pip</strong>: <code>pip install git+https://github.com/nexusosdaily-code/NexusOS#subdirectory=packages/ce-encoder-py</code> — Python 3.8+, same API, bit-identical output</li></ul><h2>REST API</h2><ul><li>CE encoding endpoint — encode any text to spectral fingerprint</li><li>Wallet API — NXT balance, transfer, fee calculation</li><li>Governance API — proposal submission, voting (KERNEL-band)</li><li>Spectral DB API — store and retrieve CE-encoded fingerprints</li><li>Developer key management — API key creation with NXT creation fee</li></ul><h2>WavelengthScript Toolchain</h2><ul><li>Source transpiler — any language → WavelengthScript</li><li>Compiler α — WavelengthScript → WNSP bytecode</li><li>WNSP VM — bytecode interpreter with Ψ channel registers</li></ul><nav><ul><li><a href="${BASE}/ce-code-writer">CE Code Writer &amp; Integration Kit</a></li><li><a href="${BASE}/wavelength-lang">WavelengthScript Specification</a></li></ul></nav>`,
  },
  "/nexus-command": {
    title: "Nexus Command — NexusOS System Administration Console",
    description: "NexusOS kernel admin: authority band management, 11 protocol parameters, agent watchdog, and blockchain audit interface. KERNEL-band access required.",
    canonical: `${BASE}/nexus-command`,
    ogTitle: "Nexus Command — NexusOS Admin Console",
    ogDescription: "System-level administration: authority band management, 11 protocol parameters, agent watchdog, blockchain auditor. KERNEL-band access required.",
    twitterTitle: "Nexus Command — NexusOS",
    twitterDescription: "NexusOS system admin console. Authority bands, protocol parameters, agent watchdog, blockchain audit.",
    jsonLd: softwareApp({ url: `${BASE}/nexus-command`, name: "Nexus Command", description: "NexusOS AI OS kernel admin console. Manages authority bands, protocol parameters, agent watchdog, and blockchain audit. KERNEL-band access required." }),
    bodyHtml: `<h1>Nexus Command — NexusOS System Administration Console</h1><p>Nexus Command is the system-level administration interface for the NexusOS AI OS Kernel. It provides direct access to kernel state, authority band management, live protocol parameters, the agent watchdog, and the blockchain audit interface. KERNEL-band spectral authority is required for access.</p><h2>Console Capabilities</h2><ul><li><strong>Authority band management</strong>: view and manage node assignments across SYSTEM, KERNEL, USER, and GUEST bands</li><li><strong>Protocol parameter governance</strong>: inspect and submit changes to all 11 live protocol parameters (base fee, treasury ratios, quorum thresholds, channel geometry)</li><li><strong>Agent watchdog</strong>: monitor AI agent liveness, restart dead agents, inspect agent state and Ψ channel assignments</li><li><strong>Blockchain auditor</strong>: real-time block chain consistency check, transaction replay, fee verification against E=hf physics</li><li><strong>KernelEventBus</strong>: live event stream from the 6-phase boot process and runtime kernel events</li></ul><p>Access requirement: KERNEL-band spectral authority (wavelength in the KERNEL range, verified by the physics engine). GUEST and USER band accounts have read-only access to public kernel metrics.</p><nav><ul><li><a href="${BASE}/constitution">NexusOS Constitution (governance rules)</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li><li><a href="${BASE}/network">Spectral Network</a></li></ul></nav>`,
  },
  "/research-presentation": {
    title: "NexusOS Research Presentation — Physics Stack and Architecture",
    description: "Formal research: Theory of Compression States, Λ=hf/c² derivation, WNSP architecture, SNIC hardware design, and the path to photonic gate arrays.",
    canonical: `${BASE}/research-presentation`,
    ogTitle: "NexusOS Research Presentation",
    ogDescription: "Formal research: Theory of Compression States, Λ=hf/c² derivation, WNSP architecture, SNIC hardware design. Digital substrate to photonic gate array (~2032). AGPL-3.0.",
    twitterTitle: "NexusOS Research Presentation",
    twitterDescription: "Formal physics research: Theory of Compression States, Λ=hf/c², WNSP protocol, SNIC hardware. Photonic gate array roadmap.",
    ogType: "article",
    jsonLd: techArticle({ url: `${BASE}/research-presentation`, name: "NexusOS Research Presentation", description: "Formal research: Theory of Compression States, Λ=hf/c² derivation, WNSP protocol, SNIC hardware, and the photonic gate array roadmap to ~2032.", about: "Theory of Compression States, WNSP protocol, SNIC, photonic computing, Λ=hf/c²", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>NexusOS Research Presentation — Physics Stack and Protocol Architecture</h1><p>This is the formal research presentation of the NexusOS physics stack. It covers the theoretical foundations, protocol architecture, hardware design, and the long-term roadmap from today's digital substrate to the photonic gate array of ~2032.</p><h2>Presentation Structure</h2><ol><li><strong>Theory of Compression States</strong>: The universe evolves from the first unobserved oscillation at 555 THz. Λ=hf/c² is the governing compression law. Every NexusOS address, fee, and channel is derived from this first principle.</li><li><strong>Λ=hf/c² Derivation</strong>: Step-by-step derivation of the compression state equation from Maxwell's equations and Planck's constant. The visible spectrum (380–780nm) as the 128-band address space.</li><li><strong>WNSP Protocol Architecture</strong>: How WNSP-CE, WNSP-SE, and WNSP-URI combine to form a complete physics-native communication protocol. Hilbert space channel model: ${PSI_CHANNEL_FORMULA} = ${PSI_CHANNELS} orthogonal Ψ channels.</li><li><strong>SNIC Hardware Design</strong>: The photonic NIC architecture that implements WNSP in physical waveguides. CE lookups as wavelength selections in glass. ⟨Ψᵢ|Ψⱼ⟩ = 0 by quantum mechanics.</li><li><strong>Roadmap</strong>: Digital substrate (now) → PHR-1 hardware layer (2026–2028) → photonic gate array (~2032). No code rewrite required at any transition.</li></ol><nav><ul><li><a href="${BASE}/oscillating-quanta">Theory of Compression States</a></li><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li><li><a href="${BASE}/evidence">Experimental Evidence</a></li></ul></nav>`,
  },

  "/spectral-mirror": {
    title: "Spectral Mirror — The First Electromagnetic Archive | NexusOS",
    description: "Live archive of every WNSP transmission by wavelength since 2 May 2026. CE-encoded, Ψ-addressed, permanent. This genesis cannot be recreated.",
    canonical: `${BASE}/spectral-mirror`,
    ogType: "website",
    ogTitle: "Spectral Mirror — The First Electromagnetic Archive",
    ogDescription: "Every WNSP transmission archived by wavelength since 2 May 2026. CE-encoded. Ψ-addressed. The genesis date cannot be recreated. This is a once-only feature.",
    twitterTitle: "Spectral Mirror — Live Electromagnetic Archive",
    twitterDescription: "Recording every WNSP transmission by wavelength since 2 May 2026. CE-encoded, Ψ-addressed, permanent. This genesis date cannot be recreated.",
    jsonLd: techArticle({ url: `${BASE}/spectral-mirror`, name: "Spectral Mirror — Electromagnetic Archive", description: "Live archive of every WNSP transmission CE-encoded by wavelength. Records map to Ψ channels in the 380–780 nm visible spectrum. Recording began 2 May 2026.", about: "WNSP protocol, CE encoding, spectral archive, electromagnetic spectrum", datePublished: "2026-05-02", dateModified: "2026-07-20" }),
    bodyHtml: `<h1>Spectral Mirror — The First Electromagnetic Archive</h1><p>Every message and P2P transmission that passes through the WNSP layer is CE-encoded and permanently stored by its address in the visible light spectrum. Recording began 2 May 2026.</p><p>This archive is a once-only feature. The genesis date of 2 May 2026 cannot be recreated — it is the first and only continuous electromagnetic archive at these coordinates in history.</p><h2>How it works</h2><ul><li>Each character maps to a wavelength: λ = 380 + (charCode % 128) × 3.125 nm</li><li>The Ψ channel address Ψ(wdm, oam, pol) is derived from the content itself</li><li>Authority bands: SYSTEM (380–480 nm), KERNEL (480–495 nm), USER (495–620 nm), GUEST (620–780 nm)</li></ul><nav><ul><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline</a></li><li><a href="${BASE}/oscillating-quanta">Theory of Compression States</a></li></ul></nav>`,
  },

  // ── Remaining public routes to achieve full ROUTE_META parity ─────────────
  "/videos": {
    title: "NexusOS Videos — Physics, Protocol, and Hardware Demonstrations",
    description: "Video demonstrations of NexusOS physics stack: CE encoding live, WNSP VM execution, hardware lab measurements, and the Theory of Compression States explained.",
    canonical: `${BASE}/videos`,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      "name": "NexusOS Videos — Physics, Protocol, and Hardware Demonstrations",
      "url": `${BASE}/videos`,
      "description": "Video demonstrations of the NexusOS physics stack: CE encoding live, WNSP VM execution, hardware lab measurements, and the Theory of Compression States explained.",
      "inLanguage": "en",
      "about": [
        { "@type": "Thing", "name": "WNSP Spectral Communication Protocol" },
        { "@type": "Thing", "name": "Theory of Compression States" },
        { "@type": "Thing", "name": "WavelengthScript" },
        { "@type": "Thing", "name": "CE-SE Encoding Pipeline" },
      ],
      "publisher": {
        "@type": "Organization",
        "name": "NexusOS",
        "url": BASE,
        "logo": { "@type": "ImageObject", "url": "https://wnsp.io/opengraph.jpg" },
      },
      "hasPart": [
        {
          "@type": "VideoObject",
          "name": "CE Encoding Live — Characters to Visible-Light Wavelengths",
          "description": "Live demonstration of the NexusOS CE encoder mapping text to visible-light wavelengths across 128 spectral bands (380–780 nm).",
          "thumbnailUrl": "https://wnsp.io/opengraph.jpg",
          "uploadDate": "2026-05-16",
        },
        {
          "@type": "VideoObject",
          "name": "WNSP VM Bytecode Execution — WavelengthScript in Action",
          "description": "Step-by-step execution of WavelengthScript bytecode in the WNSP Virtual Machine, with Ψ channel register inspection.",
          "thumbnailUrl": "https://wnsp.io/opengraph.jpg",
          "uploadDate": "2026-05-16",
        },
        {
          "@type": "VideoObject",
          "name": "Theory of Compression States — Λ=hf/c² Explained",
          "description": "Explanation of the Theory of Compression States: the universe evolving from the first unobserved oscillation, and the Λ=hf/c² compression law governing NexusOS.",
          "thumbnailUrl": "https://wnsp.io/opengraph.jpg",
          "uploadDate": "2026-05-16",
        },
      ],
    },
    bodyHtml: `<h1>NexusOS Videos — Physics, Protocol, and Hardware Demonstrations</h1><p>Watch live demonstrations of the NexusOS physics stack: CE encoding in action, WNSP VM executing bytecode, hardware lab measurements, and explanations of the Theory of Compression States.</p><nav><ul><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline (live)</a></li></ul></nav>`,
  },
  "/spectral-bundle": {
    title: "Spectral Bundle — NexusOS CE Encoder + SDK + Ψ Channel Package",
    description: "NexusOS Spectral Bundle: CE encoder (npm + pip), Ψ channel reservation, WNSP VM access, WavelengthScript documentation, and developer key in one package.",
    canonical: `${BASE}/spectral-bundle`,
    jsonLd: softwareApp({ url: `${BASE}/spectral-bundle`, name: "NexusOS Spectral Bundle", description: "Bundled developer package: CE encoder (npm + pip), Ψ channel reservation, WNSP VM access, WavelengthScript documentation, and developer API key." }),
    bodyHtml: `<h1>Spectral Bundle — NexusOS Developer Package</h1><p>The NexusOS Spectral Bundle packages everything a developer needs to build physics-native applications: CE encoder (npm + pip), Ψ channel reservation, WNSP VM access, WavelengthScript documentation, and developer API key.</p><nav><ul><li><a href="${BASE}/developer">Developer Portal</a></li><li><a href="${BASE}/crowdfund">Crowdfund</a></li></ul></nav>`,
  },
  "/bitcoin-ordinals": {
    title: "Bitcoin Ordinals — NexusOS Spectral-Verified Inscriptions",
    description: "Bitcoin Ordinals with WNSP spectral verification. Inscription content CE-encoded to wavelength, anchored to a Ψ channel on-chain for physics-native provenance.",
    canonical: `${BASE}/wnsp-ordinals`,
    jsonLd: softwareApp({ url: `${BASE}/wnsp-ordinals`, name: "Bitcoin Ordinals — NexusOS", description: "Bitcoin Ordinals with WNSP spectral verification. CE-encoded inscription content anchored to a Ψ channel for physics-native provenance." }),
    bodyHtml: `<h1>Bitcoin Ordinals — NexusOS Spectral-Verified Inscriptions</h1><p>NexusOS extends Bitcoin Ordinals with WNSP spectral verification. Inscription content is CE-encoded and anchored to a Ψ channel.</p><nav><ul><li><a href="${BASE}/wnsp-ordinals">WNSP Ordinals</a></li><li><a href="${BASE}/nxt-campaign">NXT Token</a></li></ul></nav>`,
  },
  "/wnsp-ordinals": {
    title: "WNSP Ordinals — Spectral-Verified Bitcoin Inscriptions",
    description: "WNSP Ordinals extends Bitcoin Ordinals with physics-native spectral verification. CE-encoded inscription content, Ψ channel anchoring, deterministic provenance.",
    canonical: `${BASE}/wnsp-ordinals`,
    ogTitle: "WNSP Ordinals — Bitcoin + WNSP Spectral Verification",
    ogDescription: "Bitcoin Ordinals + WNSP. CE-encoded inscription content anchored to Ψ channels. Physics-native provenance as permanent as the Bitcoin blockchain.",
    twitterTitle: "WNSP Ordinals",
    twitterDescription: "Bitcoin Ordinals + WNSP spectral anchoring. Physics-native provenance.",
    jsonLd: softwareApp({ url: `${BASE}/wnsp-ordinals`, name: "WNSP Ordinals", description: "WNSP-extended Bitcoin Ordinals. CE-encoded inscription content anchored to Ψ channels for physics-native provenance. Permanent as Bitcoin." }),
    bodyHtml: `<h1>WNSP Ordinals — Spectral-Verified Bitcoin Inscriptions</h1><p>WNSP Ordinals is the NexusOS extension to Bitcoin Ordinals that adds physics-native spectral verification. Every inscription is CE-encoded to its wavelength position, and the resulting Ψ channel address is anchored on the Bitcoin blockchain — permanent provenance without any trusted third party.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token (NEXUS•WAVELENGTH Rune)</a></li><li><a href="${BASE}/wnsp">WNSP Protocol</a></li><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline</a></li></ul></nav>`,
  },
  "/wnsp-staking": {
    title: "WNSP Staking — Stake NXT for WNUSD Collateral | NexusOS",
    description: "Stake NXT to auto-mint WNUSD collateral. Six lock periods, physics-weighted yield rates, and WNUSD issued at a fixed collateral ratio. NexusOS staking engine.",
    canonical: `${BASE}/wnsp-staking`,
    ogTitle: "WNSP Staking — NXT → WNUSD Auto-Collateral",
    ogDescription: "Stake NXT. Auto-mint WNUSD at a fixed collateral ratio. Six lock periods. Physics-weighted yield. Unstake auto-redeems WNUSD.",
    twitterTitle: "WNSP Staking",
    twitterDescription: "Stake NXT → auto-mint WNUSD. Six lock periods. Physics-weighted yield rates.",
    jsonLd: softwareApp({ url: `${BASE}/wnsp-staking`, name: "WNSP Staking", description: "NXT token staking on NexusOS. Six lock periods with physics-weighted yield. Auto-mints WNUSD collateral on stake, auto-redeems on unstake." }),
    bodyHtml: `<h1>WNSP Staking — Stake NXT for WNUSD Collateral</h1><p>NexusOS staking allows you to lock NXT tokens for a fixed period to earn yield and auto-mint WNUSD (a physics-backed stable unit). Six lock periods from 30 days to 2 years, each with an increasing yield rate derived from the physics fee schedule.</p><ul><li>Six lock periods: 30 days, 90 days, 180 days, 1 year, 18 months, 2 years</li><li>Yield rates: physics-weighted from the spectral authority band model</li><li>WNUSD auto-minted at a fixed collateral ratio when you stake</li><li>WNUSD auto-redeemed when you unstake — no manual step required</li><li>Early exit: possible with penalty; penalty returns to Orbital Treasury</li><li>Deposit cap: 10 billion sats</li></ul><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/orbital-treasury">Orbital Treasury</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/market": {
    title: "NexusOS Market — Trade NXT, wSATS, and Spectral Assets",
    description: "The NexusOS Market: trade NXT tokens, wSATS, Bitcoin Runes, and spectral assets. Physics-based fee schedule, Orbital Treasury routing, and on-chain settlement.",
    canonical: `${BASE}/market`,
    ogTitle: "NexusOS Market — Trade Spectral Assets",
    ogDescription: "Trade NXT, wSATS, Bitcoin Runes, and spectral assets. Physics-based fees. Orbital Treasury routing. On-chain settlement.",
    twitterTitle: "NexusOS Market",
    twitterDescription: "Trade NXT, wSATS, Bitcoin Runes, and spectral assets. Physics-based fee schedule.",
    jsonLd: softwareApp({ url: `${BASE}/market`, name: "NexusOS Market", description: "Physics-governed market for NXT tokens, wSATS, Bitcoin Runes, and spectral assets. Fee schedule derived from E=hf, settlement on-chain." }),
    bodyHtml: `<h1>NexusOS Market — Trade NXT, wSATS, and Spectral Assets</h1><p>The NexusOS Market is the exchange layer for physics-native assets. Trade NXT tokens, wrapped satoshis (wSATS), Bitcoin Runes, and spectral bundles. All fees are derived from the E=hf physics engine and route to the Orbital Treasury.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/wsats">wSATS</a></li><li><a href="${BASE}/orbital-treasury">Orbital Treasury</a></li></ul></nav>`,
  },
  "/rune-etching": {
    title: "WNSP•WAVELENGTHSCRIPT — NexusOS Canonical Bitcoin Rune",
    description: "NexusOS canonical Bitcoin Rune, etched at block 952596:379. Track etch status, mint progress, Runestone encoding, and on-chain deployment of the physics token.",
    canonical: `${BASE}/rune-etching`,
    ogTitle: "WNSP•WAVELENGTHSCRIPT — NexusOS Canonical Rune",
    ogDescription: "The NexusOS canonical Bitcoin Rune. Etched at block 952596:379. Track etch status, mint progress, Runestone encoding, and spectral token details.",
    twitterTitle: "WNSP•WAVELENGTHSCRIPT — NexusOS Rune",
    twitterDescription: "NexusOS canonical Bitcoin Rune. Etched at block 952596:379. Track etch status, mint progress, and on-chain deployment.",
    jsonLd: softwareApp({ url: `${BASE}/rune-etching`, name: "WNSP•WAVELENGTHSCRIPT", description: "The NexusOS canonical Bitcoin Rune etched at block 952596:379. Status dashboard for etch progress, mint progress, and on-chain deployment." }),
    bodyHtml: `<h1>WNSP•WAVELENGTHSCRIPT — NexusOS Canonical Bitcoin Rune</h1><p>WNSP•WAVELENGTHSCRIPT is the canonical Bitcoin Rune for the NexusOS physics stack — the on-chain token identity of the WNSP physics protocol. Etched at block 952596:379 with 21 billion supply, it links spectral addresses to Bitcoin's UTXO model. This page tracks the etch status, mint progress, and on-chain deployment.</p><h2>Token Details</h2><ul><li><strong>Rune name</strong>: WNSP•WAVELENGTHSCRIPT</li><li><strong>Etched at</strong>: block 952596:379</li><li><strong>Supply</strong>: 21 billion</li><li><strong>Authority</strong>: NexusOS Canonical Token — KERNEL-band</li></ul><nav><ul><li><a href="${BASE}/nxt-campaign">NEXUS•WAVELENGTH — NXT Token</a></li><li><a href="${BASE}/etch-rune">Etch a Custom Rune</a></li><li><a href="${BASE}/rune-mint">Rune Mint</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/rune-mint": {
    title: "Rune Mint — Mint Bitcoin Rune Tokens | NexusOS",
    description: "Mint Bitcoin Rune tokens using the NexusOS Rune toolchain. Rune Guard safe UTXO selection, Runestone encoding, CPFP chaining, and WNSP spectral verification.",
    canonical: `${BASE}/rune-mint`,
    ogTitle: "Rune Mint — Mint Bitcoin Rune Tokens",
    ogDescription: "Mint Bitcoin Rune tokens with safe UTXO selection, Runestone encoding, and CPFP chaining. WNSP spectral verification. Production mainnet.",
    twitterTitle: "NexusOS Rune Mint",
    twitterDescription: "Mint Bitcoin Rune tokens with safe UTXO selection and spectral verification.",
    jsonLd: softwareApp({ url: `${BASE}/rune-mint`, name: "NexusOS Rune Mint", description: "Mint Bitcoin Rune tokens with Rune Guard safe UTXO selection, Runestone encoding, and CPFP chaining on production mainnet." }),
    bodyHtml: `<h1>Rune Mint — Mint Bitcoin Rune Tokens</h1><p>Mint Bitcoin Rune tokens with the NexusOS Rune toolchain. Rune Guard ensures only safe UTXOs are used (protecting existing Rune balances), Runestone encoding uses correct tag numbers, and CPFP chaining supports high-throughput minting.</p><nav><ul><li><a href="${BASE}/rune-etching">Rune Etching</a></li><li><a href="${BASE}/nxt-campaign">NEXUS•WAVELENGTH Rune</a></li></ul></nav>`,
  },
  "/etch-rune": {
    title: "Etch a Custom Rune — Create Your Own Bitcoin Rune | NexusOS",
    description: "Create your own Bitcoin Rune with a custom image. Tapscript commit/reveal for short names, Runestone encoding, Rune Guard UTXO selection, and CPFP chaining.",
    canonical: `${BASE}/etch-rune`,
    ogTitle: "Etch a Custom Rune — NexusOS Bitcoin Rune Creator",
    ogDescription: "Design and etch your own Bitcoin Rune with a custom image. Tapscript commit/reveal, Runestone encoding, Rune Guard UTXO selection. NexusOS Bitcoin Runes toolchain.",
    twitterTitle: "Etch a Custom Rune — NexusOS",
    twitterDescription: "Create your own Bitcoin Rune with a custom image. Tapscript commit/reveal, safe UTXO selection, CPFP chaining.",
    jsonLd: softwareApp({ url: `${BASE}/etch-rune`, name: "Etch a Custom Rune — NexusOS", description: "Custom Bitcoin Rune creator. Upload an image, set a name, and etch on mainnet using tapscript commit/reveal for short names and Rune Guard UTXO protection." }),
    bodyHtml: `<h1>Etch a Custom Rune — Create Your Own Bitcoin Rune</h1><p>The NexusOS Etch-a-Rune tool lets you create your own Bitcoin Rune with a custom image. Choose a name, upload artwork, and etch on Bitcoin mainnet. Short names (under 13 characters) automatically use a tapscript commit/reveal workflow with the required 6-block gap. Rune Guard ensures only safe UTXOs are selected, protecting any existing Rune balances.</p><h2>Features</h2><ul><li>Custom Rune name and image upload</li><li>Tapscript commit/reveal for short names (&lt;13 characters) with 6-block gap</li><li>Correct Runestone encoding (verified tag numbers)</li><li>Rune Guard safe UTXO selection — protects existing Rune balances</li><li>CPFP chaining for high-throughput minting</li></ul><nav><ul><li><a href="${BASE}/rune-etching">WNSP•WAVELENGTHSCRIPT — NexusOS Canonical Rune</a></li><li><a href="${BASE}/rune-mint">Rune Mint</a></li><li><a href="${BASE}/nxt-campaign">NXT Token</a></li></ul></nav>`,
  },
  "/rune-staking": {
    title: "Rune Staking — Stake Bitcoin Runes for NXT Yield | NexusOS",
    description: "Stake Bitcoin Rune tokens in the NexusOS Rune Staking engine to earn NXT yield. Physics-weighted rewards, on-chain settlement, and Orbital Treasury routing.",
    canonical: `${BASE}/rune-staking`,
    jsonLd: softwareApp({ url: `${BASE}/rune-staking`, name: "NexusOS Rune Staking", description: "Stake Bitcoin Rune tokens to earn NXT yield. Physics-weighted rewards and Orbital Treasury fee routing." }),
    bodyHtml: `<h1>Rune Staking — Stake Bitcoin Runes for NXT Yield</h1><p>Stake Bitcoin Rune tokens in the NexusOS Rune Staking engine to earn NXT token yield. Rewards are physics-weighted and settle on-chain.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/rune-etching">Rune Etching</a></li></ul></nav>`,
  },
  "/rune-swap": {
    title: "Rune Swap — Swap Bitcoin Runes and NXT Tokens | NexusOS",
    description: "Swap Bitcoin Rune tokens for NXT or wSATS using the NexusOS atomic swap engine. Physics-based fee calculation, safe UTXO selection, and on-chain settlement.",
    canonical: `${BASE}/rune-swap`,
    jsonLd: softwareApp({ url: `${BASE}/rune-swap`, name: "NexusOS Rune Swap", description: "Atomic swap engine for Bitcoin Rune tokens, NXT, and wSATS. Physics-based fees, Rune Guard UTXO selection, on-chain settlement." }),
    bodyHtml: `<h1>Rune Swap — Swap Bitcoin Runes and NXT Tokens</h1><p>Swap between Bitcoin Rune tokens, NXT, and wSATS using the NexusOS atomic swap engine. Physics-based fee calculation ensures fees reflect the actual energy cost of the transaction.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/wsats">wSATS</a></li><li><a href="${BASE}/market">NexusOS Market</a></li></ul></nav>`,
  },
  "/rune-pipeline": {
    title: "Rune Pipeline — Automated Bitcoin Rune Operations | NexusOS",
    description: "NexusOS Rune Pipeline automates multi-step Rune operations: batch minting, CPFP chaining, Runestone encoding, and safe UTXO management in a single workflow.",
    canonical: `${BASE}/rune-pipeline`,
    jsonLd: softwareApp({ url: `${BASE}/rune-pipeline`, name: "NexusOS Rune Pipeline", description: "Automated multi-step Bitcoin Rune operations: batch minting, CPFP chaining, Runestone encoding, and Rune Guard UTXO management." }),
    bodyHtml: `<h1>Rune Pipeline — Automated Bitcoin Rune Operations</h1><p>The NexusOS Rune Pipeline automates complex multi-step Rune operations. Batch mint, CPFP chain, encode Runestones, and manage UTXOs safely — all in a single automated workflow.</p><nav><ul><li><a href="${BASE}/rune-etching">Rune Etching</a></li><li><a href="${BASE}/rune-mint">Rune Mint</a></li></ul></nav>`,
  },
  "/stake-earn": {
    title: "Stake & Earn — NXT Staking Rewards | NexusOS",
    description: "Stake NXT tokens and earn yield on NexusOS. Physics-weighted reward rates, six lock periods, WNUSD auto-collateral, and Orbital Treasury distribution.",
    canonical: `${BASE}/stake-earn`,
    ogTitle: "Stake & Earn — NXT Staking on NexusOS",
    ogDescription: "Stake NXT. Earn physics-weighted yield. Auto-mint WNUSD. Six lock periods. Orbital Treasury distribution.",
    twitterTitle: "NexusOS Stake & Earn",
    twitterDescription: "Stake NXT for physics-weighted yield and WNUSD auto-collateral.",
    jsonLd: softwareApp({ url: `${BASE}/stake-earn`, name: "NexusOS Stake &amp; Earn", description: "NXT token staking with physics-weighted yield rates, six lock periods, WNUSD auto-collateral, and Orbital Treasury fee routing." }),
    bodyHtml: `<h1>Stake &amp; Earn — NXT Staking Rewards</h1><p>Stake your NXT tokens to earn physics-weighted yield and auto-mint WNUSD collateral. Six lock periods from 30 days to 2 years. All staking activity is on-chain, transparent, and fee-routed to the Orbital Treasury.</p><nav><ul><li><a href="${BASE}/wnsp-staking">WNSP Staking Detail</a></li><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/orbital-treasury">Orbital Treasury</a></li></ul></nav>`,
  },
  "/fractal-btc": {
    title: "Fractal BTC — NexusOS Bitcoin Fractal Network Integration",
    description: "NexusOS Fractal BTC: Bitcoin Fractal testnet for Rune experimentation, CE-encoded inscription testing, and WNSP spectral verification development.",
    canonical: `${BASE}/fractal-btc`,
    jsonLd: softwareApp({ url: `${BASE}/fractal-btc`, name: "NexusOS Fractal BTC", description: "Bitcoin Fractal testnet integration for Rune experimentation, CE-encoded inscription testing, and WNSP spectral verification development." }),
    bodyHtml: `<h1>Fractal BTC — Bitcoin Fractal Network Integration</h1><p>NexusOS Fractal BTC connects to the Bitcoin Fractal testnet for safe experimentation with Runes, CE-encoded inscriptions, and WNSP spectral verification before mainnet deployment.</p><nav><ul><li><a href="${BASE}/rune-etching">Rune Etching (mainnet)</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/fractal-bitcoin": {
    title: "Fractal Bitcoin — NexusOS Fractal Network | NexusOS",
    description: "NexusOS integration with the Bitcoin Fractal network for physics-native Rune and ordinal experimentation at test-network scale.",
    canonical: `${BASE}/fractal-btc`,
    jsonLd: softwareApp({ url: `${BASE}/fractal-btc`, name: "Fractal Bitcoin — NexusOS", description: "NexusOS integration with the Bitcoin Fractal network for physics-native experimentation." }),
    bodyHtml: `<h1>Fractal Bitcoin — NexusOS Fractal Network Integration</h1><p>The Fractal Bitcoin page connects to the Bitcoin Fractal network for test-scale physics-native Rune and ordinal experimentation.</p><nav><ul><li><a href="${BASE}/fractal-btc">Fractal BTC</a></li></ul></nav>`,
  },
  "/nxt-fb-swap": {
    title: "NXT ↔ Fractal BTC Swap | NexusOS",
    description: "Swap between NXT tokens and Fractal BTC (test network) using the NexusOS atomic swap engine. Physics-based fee calculation and on-chain settlement.",
    canonical: `${BASE}/nxt-fb-swap`,
    jsonLd: softwareApp({ url: `${BASE}/nxt-fb-swap`, name: "NXT ↔ Fractal BTC Swap", description: "Atomic swap between NXT tokens and Fractal BTC using the NexusOS physics engine." }),
    bodyHtml: `<h1>NXT ↔ Fractal BTC Swap</h1><p>Swap between NXT tokens and Fractal BTC using the NexusOS atomic swap engine. Physics-based fee calculation ensures fees reflect the energy cost of the swap transaction.</p><nav><ul><li><a href="${BASE}/rune-swap">Rune Swap</a></li><li><a href="${BASE}/market">NexusOS Market</a></li></ul></nav>`,
  },
  "/swap": {
    title: "NXT ↔ Fractal BTC Swap | NexusOS",
    description: "Swap between NXT tokens and Fractal BTC using the NexusOS atomic swap engine. Physics-based fee calculation and on-chain settlement.",
    canonical: `${BASE}/nxt-fb-swap`,
    ogTitle: "NXT ↔ Fractal BTC Swap",
    ogDescription: "Swap NXT tokens and Fractal BTC. Physics-based fees. On-chain settlement.",
    twitterTitle: "NXT ↔ Fractal BTC Swap",
    twitterDescription: "Swap NXT and Fractal BTC. Physics-based fees.",
    jsonLd: softwareApp({ url: `${BASE}/nxt-fb-swap`, name: "NXT ↔ Fractal BTC Swap", description: "Atomic swap between NXT tokens and Fractal BTC using the NexusOS physics engine." }),
    bodyHtml: `<h1>NXT ↔ Fractal BTC Swap</h1><p>Swap between NXT tokens and Fractal BTC using the NexusOS atomic swap engine. Physics-based fee calculation ensures fees reflect the energy cost of the swap transaction.</p><nav><ul><li><a href="${BASE}/nxt-fb-swap">NXT ↔ Fractal BTC Swap</a></li><li><a href="${BASE}/rune-swap">Rune Swap</a></li><li><a href="${BASE}/market">NexusOS Market</a></li></ul></nav>`,
  },
  "/btc-sentinel": {
    title: "BTC Sentinel — Bitcoin Transaction Monitor | NexusOS",
    description: "The NexusOS BTC Sentinel monitors Bitcoin transactions for WNSP-related activity: Rune minting, Ordinal inscriptions, and physics-signed transactions.",
    canonical: `${BASE}/btc-sentinel`,
    jsonLd: softwareApp({ url: `${BASE}/btc-sentinel`, name: "NexusOS BTC Sentinel", description: "Bitcoin transaction monitor for WNSP-related activity: Rune minting, Ordinal inscriptions, physics-signed transactions." }),
    bodyHtml: `<h1>BTC Sentinel — Bitcoin Transaction Monitor</h1><p>The NexusOS BTC Sentinel monitors Bitcoin transactions for WNSP-related activity. Track Rune minting events, Ordinal inscriptions, and physics-signed transactions in real time.</p><nav><ul><li><a href="${BASE}/blockchain">NexusOS Block Explorer</a></li><li><a href="${BASE}/mempool">Mempool Monitor</a></li></ul></nav>`,
  },
  "/btc-assets-sentinel": {
    title: "BTC Assets Sentinel — Bitcoin Asset Monitor | NexusOS",
    description: "Monitor Bitcoin Rune balances, Ordinal holdings, and UTXO state for NexusOS-linked addresses. Physics-verified asset tracking with Rune Guard UTXO safety.",
    canonical: `${BASE}/btc-assets-sentinel`,
    jsonLd: softwareApp({ url: `${BASE}/btc-assets-sentinel`, name: "NexusOS BTC Assets Sentinel", description: "Monitor Bitcoin Rune balances, Ordinal holdings, and UTXO state for NexusOS-linked addresses with Rune Guard safety." }),
    bodyHtml: `<h1>BTC Assets Sentinel — Bitcoin Asset Monitor</h1><p>Monitor your Bitcoin Rune balances, Ordinal holdings, and UTXO state for NexusOS-linked addresses. Rune Guard ensures your UTXOs are protected from accidental burning during Rune operations.</p><nav><ul><li><a href="${BASE}/btc-sentinel">BTC Sentinel</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/mempool": {
    title: "Mempool Monitor — Live Bitcoin Mempool | NexusOS",
    description: "Live Bitcoin mempool fee tracking. Monitor fastest, medium, and slow fee rates, congestion, and optimal fee windows for Rune etching and Ordinal inscriptions.",
    canonical: `${BASE}/mempool`,
    ogTitle: "NexusOS Mempool Monitor",
    ogDescription: "Live Bitcoin mempool: fastest, medium, and slow fee rates. Congestion level, pending tx count. Optimal fee windows for Rune etching and Ordinal inscriptions.",
    twitterTitle: "NexusOS Mempool Monitor",
    twitterDescription: "Live Bitcoin mempool fee rates. Congestion level. Optimal windows for Rune and Ordinal operations.",
    jsonLd: softwareApp({ url: `${BASE}/mempool`, name: "NexusOS Mempool Monitor", description: "Live Bitcoin mempool fee tracking: fastest, medium, and slow fee rates, congestion levels, and pending transaction counts for Rune and Ordinal operations." }),
    bodyHtml: `<h1>Mempool Monitor — Live Bitcoin Mempool</h1><p>The NexusOS Mempool Monitor tracks live Bitcoin mempool fee rates and congestion levels. Use it to select optimal fees for Rune etching, Ordinal inscriptions, and NXT/wSATS transactions on-chain.</p><ul><li>Fastest fee rate: target 1-2 block confirmation</li><li>Medium fee rate: target 3-6 block confirmation</li><li>Slow fee rate: target next hour</li><li>Congestion level: low / medium / high / extreme</li><li>Pending transaction count and mempool vbyte size</li></ul><nav><ul><li><a href="${BASE}/rune-etching">Rune Etching</a></li><li><a href="${BASE}/btc-sentinel">BTC Sentinel</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/receive": {
    title: "Receive — Accept NXT Tokens and Payments | NexusOS",
    description: "Receive NXT tokens and satoshi payments on NexusOS. Generate your Ψ channel receive address, display a QR code, and track incoming transactions on-chain.",
    canonical: `${BASE}/receive`,
    jsonLd: softwareApp({ url: `${BASE}/receive`, name: "NexusOS Receive", description: "Receive NXT tokens and satoshi payments. Spectral receive address (Ψ channel), QR code generation, incoming transaction tracking." }),
    bodyHtml: `<h1>Receive — Accept NXT Tokens and Payments</h1><p>Your NexusOS receive address is your Ψ channel spectral address — deterministically derived from your phone number via CE encoding. Share your Ψ channel address or QR code to receive NXT tokens and satoshi payments.</p><nav><ul><li><a href="${BASE}/blockchain">Block Explorer</a></li><li><a href="${BASE}/nxt-campaign">NXT Token</a></li></ul></nav>`,
  },
  "/portfolio": {
    title: "Portfolio — NXT Balance, Rune Holdings, and Spectral Assets",
    description: "NexusOS portfolio: NXT balance, Bitcoin Rune holdings, wSATS, staking positions, WNUSD collateral, and spectral channel assignments. 8-decimal precision.",
    canonical: `${BASE}/portfolio`,
    jsonLd: softwareApp({ url: `${BASE}/portfolio`, name: "NexusOS Portfolio", description: "Portfolio overview: NXT balance, Bitcoin Rune holdings, wSATS balance, staking positions, WNUSD collateral, and spectral channel assignments." }),
    bodyHtml: `<h1>Portfolio — NXT Balance, Rune Holdings, and Spectral Assets</h1><p>Your NexusOS portfolio aggregates all your physics-native assets in one view: NXT token balance (8 decimals), Bitcoin Rune holdings, wrapped satoshis (wSATS), staking positions with yield accrual, WNUSD auto-collateral, and your Ψ channel spectral address assignments.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/wnsp-staking">Staking</a></li><li><a href="${BASE}/blockchain">Block Explorer</a></li></ul></nav>`,
  },
  "/lp-pools": {
    title: "LP Pools — Liquidity Provision for NexusOS Markets | NexusOS",
    description: "Provide liquidity to NexusOS pools. Earn physics-weighted yields on NXT/wSATS and NXT/Rune pairs. On-chain settlement with Orbital Treasury routing.",
    canonical: `${BASE}/lp-pools`,
    jsonLd: softwareApp({ url: `${BASE}/lp-pools`, name: "NexusOS LP Pools", description: "Liquidity provision for NexusOS markets. Physics-weighted yields on NXT/wSATS and NXT/Rune pairs. On-chain settlement, Orbital Treasury routing." }),
    bodyHtml: `<h1>LP Pools — Liquidity Provision for NexusOS Markets</h1><p>Provide liquidity to NexusOS market pools and earn physics-weighted yield. Supported pairs include NXT/wSATS and NXT/Rune tokens. All LP fees route to the Orbital Treasury before redistribution.</p><nav><ul><li><a href="${BASE}/market">NexusOS Market</a></li><li><a href="${BASE}/orbital-treasury">Orbital Treasury</a></li><li><a href="${BASE}/nxt-campaign">NXT Token</a></li></ul></nav>`,
  },
  "/airdrop": {
    title: "NexusOS Airdrop — NXT Token Distribution",
    description: "NexusOS NXT airdrop distributes tokens to early members, hardware supporters, and spectral network contributors. Physics-governed Orbital Treasury allocation.",
    canonical: `${BASE}/airdrop`,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "name": "NexusOS Airdrop",
      "url": `${BASE}/airdrop`,
      "description": "NXT token airdrop for early community members, hardware supporters, and spectral network contributors. Allocation governed by the Orbital Treasury.",
      "about": { "@type": "Organization", "name": "NexusOS", "url": `${BASE}/` },
    },
    bodyHtml: `<h1>NexusOS Airdrop — NXT Token Distribution</h1><p>The NexusOS NXT airdrop distributes tokens to early community members, hardware supporters, and spectral network contributors. All airdrop allocations are governed by the Orbital Treasury on-chain — transparent, physics-enforced.</p><nav><ul><li><a href="${BASE}/nxt-campaign">NXT Token</a></li><li><a href="${BASE}/orbital-treasury">Orbital Treasury</a></li><li><a href="${BASE}/community-mint">Community Mint</a></li></ul></nav>`,
  },
  "/quest": {
    title: "NexusOS Quests — Complete Missions to Earn NXT | NexusOS",
    description: "Complete NexusOS quests to earn NXT. Missions: CE encode text, stake NXT, vote on governance, run a spectral node, save to Spectral DB, run WavelengthScript.",
    canonical: `${BASE}/quest`,
    ogTitle: "NexusOS Quests — Earn NXT by Exploring the Stack",
    ogDescription: "CE encode your first text. Stake NXT. Vote on governance. Run a node. Complete quests and earn NXT from the Orbital Treasury.",
    twitterTitle: "NexusOS Quests",
    twitterDescription: "Complete missions. Earn NXT. Explore the physics stack.",
    jsonLd: softwareApp({ url: `${BASE}/quest`, name: "NexusOS Quests", description: "Mission-based NXT token rewards for exploring and using the NexusOS physics stack. CE encoding, staking, governance voting, and node operation quests." }),
    bodyHtml: `<h1>NexusOS Quests — Complete Missions to Earn NXT</h1><p>NexusOS quests reward you with NXT tokens for exploring and using the physics stack. Each quest is a guided introduction to a core NexusOS feature — complete the mission, earn NXT from the Orbital Treasury.</p><h2>Available Quests</h2><ul><li>Encode your first text with the CE encoder → earn NXT</li><li>Stake NXT for the first time → earn NXT</li><li>Vote on a governance proposal (KERNEL-band) → earn NXT</li><li>Run a spectral network node for 7 days → earn NXT</li><li>Save a spectral fingerprint to the Spectral DB → earn NXT</li><li>Submit a WavelengthScript program to the WNSP VM → earn NXT</li></ul><nav><ul><li><a href="${BASE}/encode">Live CE Encoder</a></li><li><a href="${BASE}/wnsp-staking">Staking</a></li><li><a href="${BASE}/developer">Developer Portal</a></li></ul></nav>`,
  },
  // ── Legacy redirect paths — provide metadata so crawlers see a redirect target, not home fallback ──
  "/spectral-video": {
    title: "Spectral Video — NexusOS Physics Demonstrations",
    description: "NexusOS spectral video demonstrations. Physics-native video content for the WNSP protocol.",
    canonical: `${BASE}/videos`,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      "name": "NexusOS Spectral Video Demonstrations",
      "url": `${BASE}/videos`,
      "description": "Spectral video demonstrations of the NexusOS physics stack.",
      "inLanguage": "en",
      "publisher": { "@type": "Organization", "name": "NexusOS", "url": BASE },
    },
  },
  "/spectral-uri": {
    title: "Spectral URI — WNSP-URI v1.0 Addressing",
    description: "WNSP-URI v1.0 spectral address format: wnsp://Ψ(wdm,oam,pol)/path. Deterministic, physics-based, censorship-proof addressing for the NexusOS network.",
    canonical: `${BASE}/wnsp`,
    ogType: "article",
    jsonLd: techArticle({ url: `${BASE}/wnsp`, name: "WNSP-URI v1.0", description: "Spectral URI addressing: wnsp://Ψ(wdm,oam,pol)/path. Deterministic physics-based addressing.", about: "WNSP-URI, spectral addressing, wnsp protocol", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
  },
  "/wnsp-uri": {
    title: "WNSP-URI — Wavelength-Native Spectral URI Addressing",
    description: "WNSP-URI v1.0: wnsp://Ψ(wdm,oam,pol)/path. Deterministic physics-based addressing that replaces DNS with electromagnetic channel coordinates.",
    canonical: `${BASE}/wnsp`,
    ogType: "article",
    jsonLd: techArticle({ url: `${BASE}/wnsp`, name: "WNSP-URI v1.0 — Spectral Addressing", description: "WNSP-URI addressing scheme: wnsp://Ψ(wdm,oam,pol)/path. Deterministic, censorship-proof, physics-derived addresses.", about: "WNSP-URI, spectral addressing, DNS-free routing", datePublished: "2026-05-16", dateModified: "2026-07-20" }),
  },
  "/visualizer": {
    title: "NexusOS Visualizer — Spectral Network and Compression Curve",
    description: "Visual tools for NexusOS: spectral network topology, compression curve explorer, Ψ channel maps, and authority band distribution.",
    canonical: `${BASE}/compression-explorer`,
    jsonLd: softwareApp({ url: `${BASE}/compression-explorer`, name: "NexusOS Visualizer", description: "Visual exploration of the NexusOS physics stack: network topology, compression curve, Ψ channel maps." }),
  },
  // /btc-bridge is a 301 redirect to /wnsp/ordinals — no metadata entry needed.

  // ── Previously missing public routes — now with per-route metadata ────────
  "/nexus-analytics": {
    title: "NexusOS Analytics — Traffic, Bots, and Spectral Threat Dashboard",
    description: "Live NexusOS traffic analytics: human vs. bot breakdown, top pages, crawler identification, threat probes, country distribution, and SEO issue detection.",
    canonical: `${BASE}/nexus-analytics`,
    ogTitle: "NexusOS Analytics Dashboard",
    ogDescription: "Live traffic: human vs. bot, top pages, crawler IDs, threat probes, country distribution. Real-time NexusOS network intelligence.",
    twitterTitle: "NexusOS Analytics Dashboard",
    twitterDescription: "Live traffic analytics: bots, humans, threats, top pages. NexusOS network intelligence.",
    jsonLd: softwareApp({ url: `${BASE}/nexus-analytics`, name: "NexusOS Analytics Dashboard", description: "Real-time traffic analytics for NexusOS: human vs. bot breakdown, crawler identification, threat probe detection, SEO signals." }),
    bodyHtml: `<h1>NexusOS Analytics — Traffic, Bots, and Spectral Threat Dashboard</h1><p>The NexusOS Analytics Dashboard provides real-time visibility into who is accessing the network and how. It separates human traffic from bot traffic, identifies crawlers by name (GPTBot, ClaudeBot, Googlebot, and more), surfaces threat probes by path and country, and flags SEO issues caused by 404-heavy bot paths.</p><h2>Dashboard Panels</h2><ul><li><strong>Traffic Summary</strong>: total hits, human vs. bot split, top pages, top bots</li><li><strong>Country Distribution</strong>: geographic breakdown of all requests</li><li><strong>Threat Probes</strong>: paths probed for vulnerabilities, country of origin, unique IPs</li><li><strong>Recent Hits</strong>: live request stream with status codes, bot flags, and user agents</li><li><strong>SEO Issues</strong>: paths returning 404 to bots that indicate missed indexation opportunities</li></ul><h2>Time Windows</h2><p>All panels are available over 1-hour, 24-hour, 7-day, and 30-day windows for trend analysis.</p><nav><ul><li><a href="${BASE}/nexus-analytics">Open Analytics Dashboard</a></li><li><a href="${BASE}/nexus-explorer">Nexus Explorer — blockchain transactions</a></li><li><a href="${BASE}/network">Spectral Network Map</a></li></ul></nav>`,
  },
  "/nexus-explorer": {
    title: "Nexus Explorer — NexusOS Blockchain & Transaction Explorer",
    description: "Explore the NexusOS physics blockchain: browse blocks, transactions, NXT token transfers, wallet balances, and spectral channel activity in real time.",
    canonical: `${BASE}/nexus-explorer`,
    ogTitle: "Nexus Explorer — NexusOS Blockchain Explorer",
    ogDescription: "Browse NexusOS blocks, NXT transactions, wallet balances, and spectral channel activity. Physics-based blockchain transparency.",
    twitterTitle: "Nexus Explorer — NexusOS Blockchain",
    twitterDescription: "Browse blocks, NXT transactions, wallet balances, spectral channels. NexusOS blockchain explorer.",
    jsonLd: softwareApp({ url: `${BASE}/nexus-explorer`, name: "Nexus Explorer", description: "Block and transaction explorer for the NexusOS physics blockchain. Browse NXT transfers, wallet balances, and Ψ channel activity." }),
    bodyHtml: `<h1>Nexus Explorer — NexusOS Blockchain & Transaction Explorer</h1><p>The Nexus Explorer is the public block and transaction explorer for the NexusOS physics blockchain. Unlike conventional blockchain explorers, every transaction here is governed by electromagnetic physics: fees are photon energies (E = hf), addresses are wavelengths, and block validation uses Maxwell equation consistency checks.</p><h2>What You Can Explore</h2><ul><li><strong>Blocks</strong>: block height, timestamp, transaction count, spectral hash</li><li><strong>Transactions</strong>: NXT token transfers, fee amounts, sender/receiver Ψ channels, authority band</li><li><strong>Wallets</strong>: NXT balance, wSATS balance, staked amount, WNUSD collateral, spectral address</li><li><strong>Spectral Channels</strong>: Ψ channel activity, OAM mode usage, polarisation state</li></ul><h2>Physics-Based Transparency</h2><p>Every fee on the NexusOS blockchain is deterministic — derived from the sender's wavelength and the reference energy level. The explorer displays the raw physics parameters alongside each transaction so anyone can independently verify the fee calculation.</p><nav><ul><li><a href="${BASE}/nexus-explorer">Open Nexus Explorer</a></li><li><a href="${BASE}/blockchain">Block Explorer (full)</a></li><li><a href="${BASE}/nxt-campaign">NXT Token Information</a></li></ul></nav>`,
  },
  "/spectral-ide": {
    title: "Spectral IDE — WavelengthScript Dev Environment",
    description: "Write WavelengthScript programs, transpile from any language, compile to WNSP bytecode, deploy as on-chain contracts, and inspect Ψ channel register state.",
    canonical: `${BASE}/spectral-ide`,
    ogTitle: "Spectral IDE — WavelengthScript IDE",
    ogDescription: "Write, transpile, compile, and deploy WavelengthScript programs. WNSP VM bytecode inspection. Physics-native smart contracts.",
    twitterTitle: "Spectral IDE — WavelengthScript IDE",
    twitterDescription: "Write WavelengthScript, compile to bytecode, inspect Ψ registers, deploy on-chain. Physics-native development.",
    jsonLd: softwareApp({ url: `${BASE}/spectral-ide`, name: "Spectral IDE", description: "WavelengthScript IDE: transpile from any language, compile to WNSP VM bytecode, inspect Ψ channel registers, and deploy smart contracts." }),
    bodyHtml: `<h1>Spectral IDE — WavelengthScript Integrated Development Environment</h1><p>The Spectral IDE is the full development environment for writing physics-native programs on NexusOS. It combines the CE→SE transpilation pipeline, the WavelengthScript compiler, the WNSP VM bytecode interpreter, and on-chain contract deployment into a single browser-based workflow.</p><h2>IDE Features</h2><ul><li><strong>Multi-language import</strong>: paste Python, JavaScript, TypeScript, Rust, Go, Solidity, Java, C++, Swift, or Kotlin — the transpiler converts it to WavelengthScript</li><li><strong>Physics annotations</strong>: each statement is annotated with its Ψ channel (wavelength, OAM mode, polarisation) and authority band</li><li><strong>Bytecode compiler</strong>: compile WavelengthScript to WNSP VM opcodes; inspect the instruction stream before execution</li><li><strong>Step execution</strong>: run the bytecode instruction-by-instruction and watch Ψ channel register state update in real time</li><li><strong>Contract deployment</strong>: deploy compiled bytecode as an on-chain NexusOS smart contract with an auto-generated public URL at <code>/app/:slug</code></li></ul><h2>Authority Bands in the IDE</h2><p>The IDE displays the authority band for every instruction: SYSTEM (ultraviolet), KERNEL, USER, GUEST (infrared). Higher bands require higher spectral energy and larger fees. Programs can be designed to operate within a specific band budget.</p><nav><ul><li><a href="${BASE}/spectral-ide">Open Spectral IDE</a></li><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline (browser tool)</a></li><li><a href="${BASE}/wnsp-vm">WNSP Virtual Machine</a></li><li><a href="${BASE}/wavelength-lang">WavelengthScript Language Spec</a></li></ul></nav>`,
  },
  "/contact": {
    title: "Contact NexusOS — Regulatory, Investment, Developer & Security",
    description: "Reach NexusOS through the right channel: regulatory inquiry, institutional investment, developer integration, or responsible security disclosure.",
    canonical: `${BASE}/contact`,
    ogTitle: "Contact NexusOS",
    ogDescription: "Four contact tracks: regulatory inquiry, investment & partnership, developer integration, and security disclosure. NexusOS is AGPL-3.0.",
    twitterTitle: "Contact NexusOS",
    twitterDescription: "Regulatory, investment, developer, or security — four structured contact tracks. AGPL-3.0.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "ContactPage",
      "name": "Contact NexusOS",
      "url": `${BASE}/contact`,
      "description": "Four contact tracks for NexusOS: regulatory inquiry, institutional investment and partnership, developer integration, and responsible security disclosure.",
      "contactPoint": [
        { "@type": "ContactPoint", "contactType": "technical support", "availableLanguage": "English" },
        { "@type": "ContactPoint", "contactType": "security", "availableLanguage": "English" },
      ],
    },
    bodyHtml: `<h1>Contact NexusOS</h1><p>NexusOS is governed under AGPL-3.0 and operates as open-source infrastructure for a Kardashev Type I civilization operating system. The right contact track depends on your purpose.</p><h2>Contact Tracks</h2><ul><li><strong>Regulatory Inquiry</strong>: for regulators, compliance teams, and government bodies assessing NexusOS under applicable virtual asset frameworks. NXT was distributed as a free airdrop — no investment of money occurred. All token holders are community participants, not investors.</li><li><strong>Investment &amp; Partnership</strong>: for sovereign wealth funds, institutional investors, and strategic partners evaluating NexusOS as infrastructure. NexusOS holds 6.2B+ sats on Lightning Network. 20+ founding shareholders received NXT at zero cost basis.</li><li><strong>Developer Integration</strong>: for developers and teams building integrations using the NexusOS API, CE encoder (npm/pip), or WNSP protocol. Full REST + WebSocket API available. Developer keys require NXT creation fee.</li><li><strong>Security Disclosure</strong>: for security researchers reporting vulnerabilities under responsible disclosure. All reports acknowledged within 48 hours. See <a href="${BASE}/.well-known/security.txt">security.txt</a> for the machine-readable policy.</li></ul><nav><ul><li><a href="${BASE}/developer">Developer Portal</a></li><li><a href="${BASE}/open">Open Charter (AGPL-3.0)</a></li><li><a href="${BASE}/constitution">NexusOS Constitution</a></li></ul></nav>`,
  },
  "/labs": {
    title: "NexusOS Labs — Global Engineering Lab Network",
    description: "Global network of engineering labs, universities, and independent researchers building the physical hardware layer of the NexusOS physics stack. AGPL-3.0.",
    canonical: `${BASE}/labs`,
    ogTitle: "NexusOS Labs — Global Engineering Lab Network",
    ogDescription: "Engineering labs, universities, and independent researchers building NexusOS hardware: SNIC, PHR-1, Spectral Relay Mesh. Join the network.",
    twitterTitle: "NexusOS Labs",
    twitterDescription: "Global lab network building SNIC, PHR-1, Spectral Relay Mesh. Join NexusOS hardware research.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "ResearchProject",
      "name": "NexusOS Labs",
      "url": `${BASE}/labs`,
      "description": "Global network of engineering labs, universities, and independent researchers building the physical hardware layer of the NexusOS physics stack: SNIC optical demonstrator, PHR-1 resonator, Spectral Relay Mesh v1.",
      "about": { "@type": "Thing", "name": "Photonic computing hardware for WNSP spectral communication" },
    },
    bodyHtml: `<h1>NexusOS Labs — Global Engineering Lab Network</h1><p>NexusOS Labs is the distributed hardware research arm of NexusOS. Labs, universities, and independent researchers around the world are building the physical infrastructure that will run the WNSP spectral protocol in silicon and photonics (~2032 target).</p><h2>What Labs Build</h2><ul><li><strong>SNIC (Spectral Network Interface Card)</strong>: the optical demonstrator that maps ${PSI_CHANNELS} WNSP Ψ channels to physical waveguide lanes using WDM × OAM × polarisation multiplexing</li><li><strong>PHR-1 Resonator</strong>: the physics hardware resonator for sub-mm wave experiments validating the Λ=hf/c² compression curve</li><li><strong>Spectral Relay Mesh v1</strong>: the multi-node relay network for testing WNSP-native packet routing without DNS</li></ul><h2>How to Join</h2><ol><li><strong>Hardware</strong>: assemble your lab — spectrometer, compute, network connection. The physics engine speaks in wavelengths; your hardware is the receiver.</li><li><strong>Sync Code</strong>: clone the NexusOS repo (AGPL-3.0), run the hardware calibration verifier at <code>/hardware-lab</code>, and confirm your spectrometer readings match the PHR-1 reference curve.</li><li><strong>Connect</strong>: register your lab node on the Spectral Network. Your node gets a Ψ channel address and joins the relay mesh.</li><li><strong>Collaborate</strong>: contribute hardware research improvements — all hardware specs are AGPL-3.0, so improvements must be open-sourced.</li></ol><nav><ul><li><a href="${BASE}/labs">Join NexusOS Labs</a></li><li><a href="${BASE}/hardware-spec">Hardware Specification (AGPL-3.0)</a></li><li><a href="${BASE}/hardware-lab">Hardware Calibration Lab</a></li><li><a href="${BASE}/network">Spectral Network Map</a></li></ul></nav>`,
  },
  "/build-catalogue": {
    title: "NexusOS Build Catalogue — Feature & Improvement Log",
    description: "Searchable log of every shipped NexusOS feature and improvement. Filter by physics, protocol, security, analytics, SEO, wallet, or infrastructure category.",
    canonical: `${BASE}/build-catalogue`,
    ogTitle: "NexusOS Build Catalogue",
    ogDescription: "Every shipped NexusOS feature and protocol improvement. Searchable by category: physics, protocol, security, analytics, wallet, infrastructure.",
    twitterTitle: "NexusOS Build Catalogue",
    twitterDescription: "Searchable log of every NexusOS build: physics, protocol, security, wallet, infrastructure. Open and transparent.",
    ogType: "article",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "ItemList",
      "name": "NexusOS Build Catalogue",
      "url": `${BASE}/build-catalogue`,
      "description": "Categorised log of every shipped NexusOS feature and improvement: physics engine, WNSP protocol, security, analytics, SEO, wallet, infrastructure, and more.",
    },
    bodyHtml: `<h1>NexusOS Build Catalogue — Feature & Improvement Log</h1><p>The Build Catalogue is the transparent, searchable record of everything shipped in NexusOS. Every entry is tagged with a category, an impact level, and a commit reference so engineers and researchers can trace any feature back to its implementation.</p><h2>Categories</h2><ul><li><strong>Physics</strong>: changes to the core physics engine, CE encoding, compression curve, Λ calculations</li><li><strong>Protocol</strong>: WNSP protocol updates, WNSP VM opcodes, WavelengthScript compiler, CE→SE pipeline</li><li><strong>Security</strong>: authentication, authority band enforcement, UTXO guard, rune protection</li><li><strong>Analytics</strong>: traffic monitoring, bot detection, threat probe identification</li><li><strong>SEO</strong>: metadata injection, canonical URLs, JSON-LD structured data, AI-readable body content</li><li><strong>Wallet</strong>: NXT token, wSATS, staking, WNUSD auto-collateral, Lightning integration</li><li><strong>Infrastructure</strong>: database schema, API routes, Python kernel, dual-runtime architecture</li></ul><h2>Impact Levels</h2><p>Each build is marked high, medium, or low impact. High-impact builds touch the physics engine, protocol specification, or economic layer. Medium-impact builds extend existing features. Low-impact builds fix edge cases or improve developer experience.</p><nav><ul><li><a href="${BASE}/build-catalogue">Open Build Catalogue</a></li><li><a href="${BASE}/build">Build With NexusOS</a></li></ul></nav>`,
  },
  "/psi-board": {
    title: "Ψ Board — Live Spectral Signal Monitor | NexusOS",
    description: "Real-time monitor for WNSP spectral signals across SYSTEM, KERNEL, USER, and GUEST authority bands. Watch Ψ channel activity and the live event stream.",
    canonical: `${BASE}/psi-board`,
    ogTitle: "Ψ Board — Live Spectral Signal Monitor",
    ogDescription: "Real-time monitor for WNSP spectral signals across SYSTEM, KERNEL, USER, and GUEST authority bands. Visualise Ψ channel activity on the NexusOS physics network.",
    twitterTitle: "Ψ Board — Live WNSP Signal Monitor",
    twitterDescription: "Live spectral signal board for the NexusOS physics network. Watch Ψ channel events across all authority bands in real time.",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      "name": "NexusOS Ψ Board",
      "url": `${BASE}/psi-board`,
      "description": "Real-time monitor for WNSP spectral signals. Displays live Ψ channel events, authority-band activity counts, and a scrolling signal stream for the NexusOS physics network.",
      "applicationCategory": "DeveloperApplication",
      "about": { "@type": "Thing", "name": "WNSP spectral communication protocol signal monitoring" },
    },
    bodyHtml: `<h1>Ψ Board — Live Spectral Signal Monitor</h1><p>The Ψ Board is a real-time dashboard that displays every WNSP spectral signal emitted on the NexusOS network as it happens. Each signal is mapped to a wavelength in the visible spectrum (380–780 nm) and placed in one of four authority bands: SYSTEM, KERNEL, USER, or GUEST.</p><h2>What the Ψ Board Shows</h2><ul><li><strong>Live canvas</strong>: animated wavelength pulses sweep across the visible-light spectrum — each pulse is a real network event encoded as a physical wavelength</li><li><strong>Band counters</strong>: running signal totals for SYSTEM (violet, &lt;450 nm), KERNEL (blue, 450–490 nm), USER (green, 490–565 nm), and GUEST (orange, 565–780 nm)</li><li><strong>Signal stream</strong>: timestamped list of recent events showing Ψ channel address, band, and label</li><li><strong>Network stats</strong>: total signals, active channels, on-chain records, and pool entries</li></ul><h2>How WNSP Signals Work</h2><p>Every action in NexusOS — a wallet transfer, a governance vote, a smart contract execution — is encoded as a spectral event. The CE (Character Encoding) layer maps the action label to a wavelength (λ nm) using the 128-band WASCII table. The SE (Spectral Encoding) layer wraps it in a physical wave frame (frequency, energy E=hf, OAM mode, polarisation). The Ψ Board captures these frames as they arrive and renders them as light pulses at their native wavelength.</p><h2>Authority Bands</h2><p>The WNSP authority model uses wavelength to encode permission level. Shorter wavelengths carry higher energy and higher authority. The four public bands visible on the Ψ Board correspond to the four NexusOS permission tiers: SYSTEM commands the ultraviolet edge, GUEST sits in the red-to-infrared boundary.</p><nav><ul><li><a href="${BASE}/psi-board">Open Ψ Board</a></li><li><a href="${BASE}/compression-explorer">Compression State Explorer (Λ=hf/c²)</a></li><li><a href="${BASE}/wavelength-lang">WavelengthScript Language Spec</a></li><li><a href="${BASE}/blockchain">WNSP Blockchain Explorer</a></li></ul></nav>`,
  },
};

// ── HTML meta injection ───────────────────────────────────────────────────────

// Current summaries supersede historical research copy for public previews.
// Previews of Acts that still have a page must match the evidence displayed in the browser.
for (const entry of RESEARCH_EVIDENCE.filter(e => LIVE_ACT_ROUTES.has(e.route))) {
  const meta = ROUTE_META[entry.route];
  if (!meta) throw new Error(`Missing Act metadata: ${entry.route}`);
  const title = `${entry.title} — NexusOS Act ${entry.act}: research and evidence`;
  const description = researchPageMeta(entry.route)!.description;
  // Preserve the detailed, previously reviewed statistics and historical dates.
  const detailedBody = entry.act >= 19 ? meta.bodyHtml ?? "" : "";
  const datePublished = (meta.jsonLd as { datePublished?: string } | undefined)?.datePublished;
  Object.assign(meta, {
    title, description, ogTitle: title, ogDescription: description,
    twitterTitle: title, twitterDescription: description,
    jsonLd: techArticle({
      url: `${BASE}${entry.route}`, name: title, description,
      about: "WNSP software, established physics and proposed hardware",
      datePublished,
      dateModified: "2026-10-10",
    }),
    bodyHtml: `${detailedBody}<h1>${esc(entry.title)}</h1><p>Act ${entry.act} of the NexusOS research sequence.</p><h2>Established basis</h2><p>${esc(entry.established)}</p><h2>NexusOS proposal</h2><p>${esc(entry.proposal)}</p><h2>Evidence limits</h2><p>${esc(entry.limitation)}</p><p>${esc(HARDWARE_STATUS)}</p><p>Original numbered disclosures are research claims, not independent experimental validation or granted patents.</p><a href="${BASE}/research-transparency">Read the research transparency record</a><a href="${BASE}${entry.route}">Explore the Act and its research context</a>`,
  });
}
const hardwareMeta = ROUTE_META["/hardware-spec"];
if (hardwareMeta) {
  const description = "SNIC and PHR-1 proposed designs, versioned wavelength mappings, relay architecture, SiN process requirements and reported Coiltek electrical measurements.";
  Object.assign(hardwareMeta, {
    title: "NexusOS Hardware Specification — designs, measurements and evidence",
    description, ogTitle: "NexusOS hardware: specification and prototype evidence",
    ogDescription: description, twitterTitle: "NexusOS Hardware Specification",
    twitterDescription: description,
    jsonLd: techArticle({ url: `${BASE}/hardware-spec`, name: "NexusOS hardware specification", description, about: "Proposed photonic hardware and reported electrical coil tests", dateModified: "2026-10-10" }),
    bodyHtml: `<h1>NexusOS hardware specification</h1><p>${esc(HARDWARE_STATUS)}</p><h2>Mapping profiles</h2><p>The CE table has 128 entries at 3.125 nm spacing. The nominal namespace has 256 WDM indices. Existing account wavelengths use a 400/255 nm endpoint-inclusive grid; proposed uniform optical bins use 400/256 nm. These profiles are not interchangeable.</p><h2>Proposed components</h2><p>SNIC: Spectral Node Integration Circuit, with proposed 5–50 μm micro-ring diameters. PHR-1: Photonic Harmonic Resonator-1, with a proposed ±0.5 nm tuning target. Relay Mesh: future optical forwarding architecture. Compiler α is software.</p><h2>Reported electrical prototype</h2><p>Three Coiltek NEX-0589-PROTO-001 bifilar toroids, T200-2 cores, 72 bifilar turns, 0.5 mm wire. Reported inductance 61.99–62.44 μH and DC resistance 291.8–300.2 mΩ; limits 62 μH ±10% and 295 mΩ ±2%. Published instrument setting 1 kHz / 1.0 V, 15.6°C and 61% RH. These are not optical throughput or ZERO-G tests.</p><h2>Materials and validation</h2><p>SiN process loss and wavelength coverage require foundry measurements. A cited 500–2500 nm window does not establish coverage of 380–500 nm. AI agreement is not independent validation. Zero loss, zero EMI and fully independent optical modes are not guaranteed by the software model.</p>`,
  });
}

for (const route of [...Object.keys(RESEARCH_PAGE_META), "/hub", "/start", "/photonic-ledger", "/phr1"]) {
  const summary = researchPageMeta(route)!;
  const existing = ROUTE_META[route];
  const developmentNavigation = `<section><h2>Current development and explorer review</h2><p>Implemented software, historical disclosures and future goals remain separate. Run-specific checks are recorded in the release audit.</p><nav><a href="${BASE}/development-record">Current and previous development</a> · <a href="${BASE}/nexus-explorer">Read-only explorer</a> · <a href="${BASE}/explorer-audit.html">Enhancement audit</a></nav></section>`;
  const directionBody = `<section aria-label="Project direction"><h2>Language and blockchain first</h2><p>${esc(PROJECT_FOCUS)}</p><h3>A century-long vision, not today's hardware promise</h3><p>${esc(PROJECT_HORIZON)}</p><h3>Credibility through demonstrated results</h3><p>${esc(PROJECT_EVIDENCE_PRINCIPLE)}</p><nav><a href="${BASE}/wavelength-lang">Explore WavelengthScript</a> · <a href="${BASE}/blockchain">Explore the blockchain</a></nav></section>`;
  const transparentBody = `<h1>${esc(summary.title)}</h1><p>${esc(summary.description)}</p><p>${esc(HARDWARE_STATUS)}</p><p>AI assistance contributed code and research explanations, including earlier overstatements that require correction. Historical disclosures are not independent validation.</p>${route === "/hardware-spec" || route === "/research-transparency" ? `<h2>Correction of earlier hardware claims</h2><p>${esc(HARDWARE_EVIDENCE_CORRECTION)}</p>` : ""}<a href="${BASE}/research-transparency">Research transparency: implementation, calculations, measurements and proposals</a>`;
  const positioningBody = route === "/research-transparency"
    ? `<section id="distinctive-approach"><h2>How WavelengthScript/WNSP differs</h2><p>${esc(PROJECT_DISTINCTION)}</p>${RELATED_WORK.map(work => `<article><h3><a href="${esc(work.url)}">${esc(work.title)}</a></h3><p>Overlap: ${esc(work.overlap)}</p><p>Difference: ${esc(work.difference)}</p></article>`).join("")}<p>${esc(PRIORITY_BOUNDARY)}</p></section>`
    : "";
  const spectralGapBody = route === "/research-transparency" || route === "/wavelength-lang" || route === "/wnsp"
    ? `<section id="spectral-gap-record"><h2>${esc(SPECTRAL_GAP_PREPRINT.title)}</h2><p>${esc(SPECTRAL_GAP_PREPRINT.summary)}</p><p>Zenodo DOI: <a href="${esc(SPECTRAL_GAP_PREPRINT.doiUrl)}">${esc(SPECTRAL_GAP_PREPRINT.doi)}</a> · Status: ${esc(SPECTRAL_GAP_PREPRINT.status)}</p><h3>Established five-layer software stack</h3><ul>${SPECTRAL_GAP_ESTABLISHED_LAYERS.map(layer => `<li><strong>${esc(layer.profile)}:</strong> ${esc(layer.established)}</li>`).join("")}</ul><h3>Explicit boundaries</h3><ul>${SPECTRAL_GAP_BOUNDARIES.map(b => `<li>${esc(b)}</li>`).join("")}</ul><h3>Six directions to pursue next</h3><ol>${SPECTRAL_GAP_DIRECTIONS.map(d => `<li><strong>${esc(d.title)}:</strong> ${esc(d.detail)}</li>`).join("")}</ol></section>`
    : "";
  ROUTE_META[route] = {
    ...existing, ...summary, canonical: `${BASE}${route}`,
    ogTitle: summary.title, ogDescription: summary.description,
    twitterTitle: summary.title, twitterDescription: summary.description,
    jsonLd: techArticle({ url: `${BASE}${route}`, name: summary.title,
      description: summary.description, about: "Software implementation and research evidence" }),
    // Current engineering requirements precede archived, unapproved concepts.
    bodyHtml: route === "/hardware-spec"
      ? `${transparentBody}<h2>Candidate complete conventional-host system</h2><p>This is a draft engineering handoff, not an approved procurement specification or demonstrated photonic computer.</p>${HARDWARE_REFERENCE_SYSTEM.map(item => `<section><h3>${esc(item.component)}</h3><p>${esc(item.specification)}</p><p>Evidence: ${esc(item.evidence)}</p><p>Acceptance evidence needed: ${esc(item.acceptance)}</p></section>`).join("")}<h2>Release requirements — not yet satisfied</h2><ol>${HARDWARE_RELEASE_GATES.map(gate => `<li>${esc(gate)}</li>`).join("")}</ol><details><summary>Archived hardware concepts — not approved specifications</summary>${existing?.bodyHtml ?? ""}</details>`
      : `${directionBody}${transparentBody}${positioningBody}${developmentNavigation}${route === "/wavelength-lang" || route === "/research-transparency" ? `<section id="wls-protocol-evidence"><h2>${esc(WLS_PROTOCOL_DISCLOSURE.title)}</h2>${Object.entries(WLS_PROTOCOL_DISCLOSURE).filter(([key]) => key !== "title").map(([, value]) => `<p>${esc(value)}</p>`).join("")}<a href="${BASE}/wnsp-vm">Browser VM</a></section>` : ""}${spectralGapBody}${route === "/development-record" ? existing?.bodyHtml ?? "" : ""}`,
  };
}

// Domain-root crawlers must not receive the older photon/step-debug claims.
for (const host of ["wavelengthscript.dev", "www.wavelengthscript.dev"]) {
  DOMAIN_META[host] = { ...ROUTE_META["/wavelength-lang"], ogSiteName: "wavelengthscript.dev" };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const BASE_OG_IMAGE = "https://wnsp.io/opengraph.jpg";

function buildMetaBlock(m: PageMeta): string {
  const title       = esc(m.title);
  const desc        = esc(m.description);
  const canonical   = esc(m.canonical);
  const ogTitle     = esc(m.ogTitle ?? m.title);
  const ogDesc      = esc(m.ogDescription ?? m.description);
  const ogSite      = esc(m.ogSiteName ?? "NexusOS");
  const twTitle     = esc(m.twitterTitle ?? m.title);
  const twDesc      = esc(m.twitterDescription ?? m.description);
  const ogUrl       = canonical;
  const ogImage     = esc(m.ogImage ?? BASE_OG_IMAGE);
  const twImage     = ogImage;

  const jsonLdBlocks = m.jsonLd
    ? (Array.isArray(m.jsonLd) ? m.jsonLd : [m.jsonLd])
        .map((obj) => `<script type="application/ld+json">\n    ${JSON.stringify(obj, null, 2).replace(/\n/g, "\n    ")}\n    </script>`)
        .join("\n    ")
    : "";

  return [
    `<title>${title}</title>`,
    `<meta name="description" content="${desc}" />`,
    `<link rel="canonical" href="${canonical}" />`,
    `<meta property="og:title" content="${ogTitle}" />`,
    `<meta property="og:description" content="${ogDesc}" />`,
    `<meta property="og:type" content="${esc(m.ogType ?? "website")}" />`,
    `<meta property="og:url" content="${ogUrl}" />`,
    `<meta property="og:image" content="${ogImage}" />`,
    `<meta property="og:site_name" content="${ogSite}" />`,
    `<meta property="og:locale" content="en_US" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:site" content="${esc(m.twitterSite ?? "@NexusOS_io")}" />`,
    `<meta name="twitter:title" content="${twTitle}" />`,
    `<meta name="twitter:description" content="${twDesc}" />`,
    `<meta name="twitter:image" content="${twImage}" />`,
    jsonLdBlocks,
  ].filter(Boolean).join("\n    ");
}

const META_PLACEHOLDER_RE = [
  /<title>[^<]*<\/title>/,
  /<meta name="description"[^>]*\/>/,
  /<link rel="canonical"[^>]*\/>/,
  /<meta property="og:title"[^>]*\/>/,
  /<meta property="og:description"[^>]*\/>/,
  /<meta property="og:type"[^>]*\/>/,
  /<meta property="og:url"[^>]*\/>/,
  /<meta property="og:image"[^>]*\/>/,
  /<meta property="og:site_name"[^>]*\/>/,
  /<meta property="og:locale"[^>]*\/>/,
  /<meta name="twitter:card"[^>]*\/>/,
  /<meta name="twitter:site"[^>]*\/>/,
  /<meta name="twitter:title"[^>]*\/>/,
  /<meta name="twitter:description"[^>]*\/>/,
  /<meta name="twitter:image"[^>]*\/>/,
  /<script type="application\/ld\+json">[\s\S]*?<\/script>/g,
];

// Minimal shape of a TelegramVideo used for video schema generation.
interface VideoForSchema {
  id: number;
  fileId: string;
  fileSize: number | null;
  caption: string | null;
  duration: number | null;
  channelUsername: string | null;
  channelPostId: number | null;
  messageId: number | null;
  thumbFileId: string | null;
  createdAt: string | Date;
}

/** 20 MB — Telegram bot download cap; matches client/src/pages/video-detail.tsx */
const TG_STREAM_THRESHOLD = 20 * 1024 * 1024;

function isStreamable(v: VideoForSchema): boolean {
  // Treat unknown size as streamable (conservative); large files are Telegram-only.
  return v.fileSize === null || v.fileSize <= TG_STREAM_THRESHOLD;
}

function videoStreamUrl(v: VideoForSchema): string {
  return `${BASE}/api/telegram/video/${encodeURIComponent(v.fileId)}/stream`;
}

function fmtIsoDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `PT${h > 0 ? h + "H" : ""}${m > 0 ? m + "M" : ""}${s}S`;
}

function videoTelegramUrl(v: VideoForSchema): string {
  if (v.channelUsername && v.channelPostId) return `https://t.me/${v.channelUsername}/${v.channelPostId}`;
  if (v.channelUsername && v.messageId)     return `https://t.me/${v.channelUsername}/${v.messageId}`;
  return "https://t.me/nexusosdaily";
}

// First-party NexusOS URL for a video's detail page — the canonical
// crawlable destination. Telegram remains a secondary/outbound (sameAs)
// link for playback syndication, never the primary schema URL.
function videoFirstPartyUrl(v: VideoForSchema): string {
  return `${BASE}/videos/${v.id}`;
}

/**
 * Build a live PageMeta for /videos using real video records from the DB.
 * Pass the result into injectCustomMeta() instead of injectMeta().
 *
 * JSON-LD strategy: emit VideoObject entries as top-level schema entities
 * (alongside the CollectionPage) so Google's video indexer can discover each
 * item directly without having to traverse hasPart nesting.
 */
export function buildVideosPageMeta(videos: VideoForSchema[]): PageMeta {
  const baseEntry = ROUTE_META["/videos"];
  const publisher = {
    "@type": "Organization",
    "name": "NexusOS",
    "url": BASE,
    "logo": { "@type": "ImageObject", "url": "https://wnsp.io/opengraph.jpg" },
  };

  // Build top-level VideoObject entries — Google's video rich-result spec
  // requires VideoObject to appear at the top level of JSON-LD, not nested
  // inside CollectionPage.hasPart, to be eligible for video carousels.
  const videoObjects = videos.slice(0, 20).map(v => {
    const uploadDate = new Date(v.createdAt).toISOString().split("T")[0];
    const tgUrl      = videoTelegramUrl(v);
    const fpUrl      = videoFirstPartyUrl(v);
    const name       = v.caption ? v.caption.slice(0, 110) : `NexusOS Video #${v.id}`;
    const streamable = isStreamable(v);
    const obj: Record<string, unknown> = {
      "@context": "https://schema.org",
      "@type": "VideoObject",
      "name": name,
      "description": v.caption ?? "NexusOS physics demonstration video.",
      "uploadDate": uploadDate,
      "url": fpUrl,
      // contentUrl must point to the actual playable media file, not the HTML page.
      "contentUrl": streamable ? videoStreamUrl(v) : tgUrl,
      "sameAs": tgUrl,
      "publisher": publisher,
    };
    // embedUrl is only valid when NexusOS actually embeds a player on the page.
    // Large videos (>20 MB) cannot be streamed via the bot API and are
    // Telegram-only, so we omit embedUrl for those.
    if (streamable) obj["embedUrl"] = fpUrl;
    if (v.thumbFileId) {
      obj["thumbnailUrl"] = `${BASE}/api/telegram/video/${encodeURIComponent(v.thumbFileId)}/thumb`;
    } else {
      obj["thumbnailUrl"] = "https://wnsp.io/opengraph.jpg";
    }
    if (v.duration) obj["duration"] = fmtIsoDuration(v.duration);
    return obj;
  });

  // CollectionPage references the VideoObjects as hasPart (without @context
  // on each child — they share the top-level array context).
  const hasPart = videoObjects.map(o => {
    const { "@context": _ctx, ...rest } = o as Record<string, unknown>;
    return rest;
  });

  const collectionPage = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "name": "NexusOS Videos — Physics, Protocol, and Hardware Demonstrations",
    "url": `${BASE}/videos`,
    "description": "Video demonstrations of the NexusOS physics stack: CE encoding live, WNSP VM execution, hardware lab measurements, and the Theory of Compression States explained.",
    "inLanguage": "en",
    "about": [
      { "@type": "Thing", "name": "WNSP Spectral Communication Protocol" },
      { "@type": "Thing", "name": "Theory of Compression States" },
      { "@type": "Thing", "name": "WavelengthScript" },
      { "@type": "Thing", "name": "CE-SE Encoding Pipeline" },
    ],
    "publisher": publisher,
    "hasPart": hasPart.length > 0 ? hasPart : (baseEntry as any)?.jsonLd?.hasPart ?? [],
  };

  // Emit as an array: [CollectionPage, VideoObject, VideoObject, …]
  // so each VideoObject is discoverable at the top level by the video indexer.
  const liveJsonLd: object[] = [collectionPage, ...videoObjects];

  // Build a noscript body with rich per-video metadata for non-JS crawlers
  // and AI bots. Each item includes thumbnail, title, date, and duration so
  // crawlers receive structured, meaningful content rather than bare links.
  const videoItems = videos.slice(0, 20).map(v => {
    const tgUrl      = videoTelegramUrl(v);
    const fpUrl      = videoFirstPartyUrl(v);
    const label      = v.caption ? v.caption.slice(0, 110) : `NexusOS Video #${v.id}`;
    const uploadDate = new Date(v.createdAt).toISOString().split("T")[0];
    const thumbUrl   = v.thumbFileId
      ? `${BASE}/api/telegram/video/${encodeURIComponent(v.thumbFileId)}/thumb`
      : "https://wnsp.io/opengraph.jpg";
    const durationStr = v.duration ? ` · ${fmtIsoDuration(v.duration).replace("PT", "").toLowerCase()}` : "";

    return `<article style="margin-bottom:1.5rem;">`
      + `<a href="${esc(fpUrl)}">`
      + `<img src="${esc(thumbUrl)}" alt="${esc(label)}" width="320" height="180" loading="lazy" style="display:block;max-width:100%;height:auto;border-radius:6px;" />`
      + `</a>`
      + `<h3 style="margin:0.5rem 0 0.25rem;"><a href="${esc(fpUrl)}">${esc(label)}</a></h3>`
      + `<p style="margin:0;font-size:0.85em;color:#666;"><time datetime="${esc(uploadDate)}">${esc(uploadDate)}</time>${esc(durationStr)} · <a href="${esc(tgUrl)}" target="_blank" rel="noopener noreferrer">Watch on Telegram</a></p>`
      + `</article>`;
  }).join("");

  const liveBodyHtml = `<h1>NexusOS Videos — Physics, Protocol, and Hardware Demonstrations</h1>`
    + `<p>Watch live demonstrations of the NexusOS physics stack: CE encoding in action, WNSP VM executing bytecode, hardware lab measurements, and explanations of the Theory of Compression States.</p>`
    + (videoItems ? `<h2>Latest Videos</h2>${videoItems}` : "")
    + `<nav><ul><li><a href="${BASE}/ce-se-pipeline">CE→SE Pipeline (live)</a></li><li><a href="https://t.me/nexusosdaily">NexusOS Telegram Channel</a></li></ul></nav>`;

  return {
    ...(baseEntry ?? {}),
    title: baseEntry?.title ?? "NexusOS Videos — Physics, Protocol, and Hardware Demonstrations",
    description: baseEntry?.description ?? "Video demonstrations of the NexusOS physics stack.",
    canonical: baseEntry?.canonical ?? `${BASE}/videos`,
    jsonLd: liveJsonLd,
    bodyHtml: liveBodyHtml,
  };
}

/**
 * Build a live PageMeta for a single first-party video detail page
 * (/videos/:id). Emits a canonical VideoObject whose url/contentUrl/embedUrl
 * resolve to the NexusOS page itself, with the Telegram post retained only
 * as a secondary `sameAs` outbound reference for playback syndication.
 */
export function buildVideoDetailPageMeta(video: VideoForSchema): PageMeta {
  const fpUrl      = videoFirstPartyUrl(video);
  const tgUrl      = videoTelegramUrl(video);
  const uploadDate = new Date(video.createdAt).toISOString().split("T")[0];
  const name       = video.caption ? video.caption.slice(0, 110) : `NexusOS Video #${video.id}`;
  const description = video.caption ?? "NexusOS physics demonstration video.";
  const thumbUrl   = video.thumbFileId
    ? `${BASE}/api/telegram/video/${encodeURIComponent(video.thumbFileId)}/thumb`
    : "https://wnsp.io/opengraph.jpg";

  const publisher = {
    "@type": "Organization",
    "name": "NexusOS",
    "url": BASE,
    "logo": { "@type": "ImageObject", "url": "https://wnsp.io/opengraph.jpg" },
  };

  const streamable = isStreamable(video);
  const videoObject: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    "name": name,
    "description": description,
    "uploadDate": uploadDate,
    "url": fpUrl,
    // contentUrl must point to the actual playable media file, not the HTML page.
    "contentUrl": streamable ? videoStreamUrl(video) : tgUrl,
    "sameAs": tgUrl,
    "thumbnailUrl": thumbUrl,
    "publisher": publisher,
  };
  // embedUrl is only valid when NexusOS actually embeds a player on the page.
  // Large videos (>20 MB) are Telegram-only, so omit embedUrl for those.
  if (streamable) videoObject["embedUrl"] = fpUrl;
  if (video.duration) videoObject["duration"] = fmtIsoDuration(video.duration);

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "Videos", "item": `${BASE}/videos` },
      { "@type": "ListItem", "position": 2, "name": name, "item": fpUrl },
    ],
  };

  const durationStr = video.duration ? ` · ${fmtIsoDuration(video.duration).replace("PT", "").toLowerCase()}` : "";
  const bodyHtml = `<h1>${esc(name)}</h1>`
    + `<p><time datetime="${esc(uploadDate)}">${esc(uploadDate)}</time>${esc(durationStr)}</p>`
    + `<img src="${esc(thumbUrl)}" alt="${esc(name)}" width="640" height="360" loading="lazy" style="display:block;max-width:100%;height:auto;border-radius:6px;" />`
    + (video.caption ? `<p>${esc(video.caption)}</p>` : "")
    + `<nav><ul><li><a href="${BASE}/videos">All NexusOS Videos</a></li><li><a href="${esc(tgUrl)}" target="_blank" rel="noopener noreferrer">Watch on Telegram</a></li></ul></nav>`;

  return {
    title: `${name} — NexusOS Videos`,
    description: description.slice(0, 160),
    canonical: fpUrl,
    ogTitle: name,
    ogDescription: description.slice(0, 200),
    ogImage: thumbUrl,
    ogType: "video.other",
    twitterTitle: name,
    twitterDescription: description.slice(0, 200),
    jsonLd: [videoObject, breadcrumb],
    bodyHtml: bodyHtml,
  };
}

/**
 * Inject a pre-built PageMeta into an HTML string, bypassing ROUTE_META lookup.
 * Use this when metadata is generated asynchronously (e.g. live DB data).
 */
export function injectCustomMeta(html: string, meta: PageMeta): string {
  const newBlock = buildMetaBlock(meta);
  let result = html;
  for (const re of META_PLACEHOLDER_RE) {
    if (re.global) {
      result = result.replace(re, "");
    } else {
      result = result.replace(re, "");
    }
  }
  result = result.replace(/(<head[^>]*>)/i, `$1\n    ${newBlock}`);
  if (meta.bodyHtml) {
    const noscriptBlock =
      `<noscript><article id="seo-prerender" style="font-family:system-ui,sans-serif;padding:2rem;max-width:860px;margin:0 auto;color:#111;">` +
      meta.bodyHtml +
      `</article></noscript>`;
    result = result.replace(/(<div id="root">)/, `${noscriptBlock}\n$1`);
  }
  return result;
}

/**
 * Resolve metadata for a given host + path combination.
 * Domain metadata takes priority over route metadata.
 */
export function resolveMeta(host: string, pathname: string): PageMeta | null {
  const cleanHost = host.split(":")[0].toLowerCase();

  if (DOMAIN_META[cleanHost]) {
    return DOMAIN_META[cleanHost];
  }

  // Normalise www. prefix: fall back to bare host so that e.g. www.wnsp.dev
  // resolves to the same branded metadata as wnsp.dev.  This ensures AI
  // crawlers and other non-JS bots see correct JSON-LD and <noscript> content
  // for every advertised microsite hostname, not just the bare variant.
  if (cleanHost.startsWith("www.")) {
    const bareHost = cleanHost.slice(4);
    if (DOMAIN_META[bareHost]) {
      return DOMAIN_META[bareHost];
    }
  }

  const cleanPath = pathname.split("?")[0].replace(/\/$/, "") || "/";

  if (cleanPath.startsWith("/connect/")) {
    const raw = cleanPath.slice("/connect/".length);
    if (!/^[A-Za-z0-9_.-]{2,48}$/.test(raw)) return null;
    const url = `${BASE}/connect/${encodeURIComponent(raw)}`;
    return {
      title: `Connect with @${raw} on NexusOS`,
      description: `Open a private message, video call, or peer-to-peer file lane with @${raw} on NexusOS (wnsp.io). Sign-in and recipient permission required.`,
      canonical: url,
      ogTitle: `Connect with @${raw} on NexusOS`,
      ogDescription: `Message, video call, or share files directly with @${raw} through NexusOS lanes.`,
      ogType: "website",
    };
  }

  if (cleanPath.startsWith("/live/")) {
    const raw = cleanPath.slice("/live/".length);
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(raw)) return null;
    const url = `${BASE}/live/${encodeURIComponent(raw)}`;
    return {
      title: "Public Livestream — NexusOS",
      description: "Watch or join a public livestream on NexusOS (wnsp.io). Free live access over direct WebRTC.",
      canonical: url,
      ogTitle: "Public Livestream on NexusOS",
      ogDescription: "Join this public livestream on NexusOS (wnsp.io).",
      ogType: "website",
    };
  }

  return ROUTE_META[cleanPath] ?? null;
}

/**
 * Inject host/route-aware metadata into an HTML string, replacing
 * the static NexusOS home-page values with correct per-page values.
 * Also injects a <noscript> landing block before <div id="root"> so
 * non-JS crawlers receive domain-specific above-the-fold content.
 */
export function injectMeta(html: string, host: string, pathname: string): string {
  const meta = resolveMeta(host, pathname);
  if (!meta) return html;

  const newBlock = buildMetaBlock(meta);

  let result = html;

  for (const re of META_PLACEHOLDER_RE) {
    if (re.global) {
      result = result.replace(re, "");
    } else {
      result = result.replace(re, "");
    }
  }

  result = result.replace(
    /(<head[^>]*>)/i,
    `$1\n    ${newBlock}`,
  );

  // Inject domain/route-specific body content for non-JS crawlers
  if (meta.bodyHtml) {
    const noscriptBlock =
      `<noscript><article id="seo-prerender" style="font-family:system-ui,sans-serif;padding:2rem;max-width:860px;margin:0 auto;color:#111;">` +
      meta.bodyHtml +
      `</article></noscript>`;
    result = result.replace(
      /(<div id="root">)/,
      `${noscriptBlock}\n$1`,
    );
  }

  return result;
}
