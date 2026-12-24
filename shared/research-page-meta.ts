import { RESEARCH_EVIDENCE } from "./research-evidence";
import { PROJECT_DESCRIPTION, WLS_PROTOCOL_DESCRIPTION } from "./research-positioning";

export interface ResearchPageMeta {
  title: string;
  description: string;
}

/** Shared by browser and server so previews cannot restore older overclaims. */
export const RESEARCH_PAGE_META: Record<string, ResearchPageMeta> = {
  "/development-record": {
    title: "NexusOS — development history and verified improvements",
    description: "Evidence-backed WavelengthScript, encoding, collaboration and blockchain improvements, with implementation limits and financial verification boundaries.",
  },
  "/": {
    title: "NexusOS — WavelengthScript and blockchain development",
    description: `${PROJECT_DESCRIPTION} The application runs on conventional computers; native photonic execution and historical priority are not established.`,
  },
  "/research-transparency": {
    title: "NexusOS — software priorities, future vision and evidence",
    description: WLS_PROTOCOL_DESCRIPTION,
  },
  "/wnsp": {
    title: "WNSP — encoding technology for WavelengthScript and blockchain",
    description: "WNSP spectral-coordinate encoding and protocol work supports WavelengthScript and NexusOS blockchain development. Software is the present priority; physical interoperability and historical priority are not established.",
  },
  "/hardware-spec": {
    title: "NexusOS hardware — engineering hold and grounded requirements",
    description: "Hardware fundraising and promotions paused. Draft end-to-end conventional-host requirements, missing engineering evidence and independent review gates. Archived concepts are not approved procurement specifications.",
  },
  "/campaign": {
    title: "NexusOS hardware campaign — fundraising and promotions paused",
    description: "Hardware fundraising and promotions are on hold pending independently reviewed specifications, physical test evidence and explicit founder approval. No automatic restart date.",
  },
  "/crowdfund": {
    title: "NexusOS hardware fundraising — engineering review required",
    description: "We are not soliciting hardware contributions while the design is under review. Read the grounded reference architecture, evidence gaps and requirements before fundraising or promotions can resume.",
  },
  "/wavelength-lang": {
    title: "WavelengthScript — language technology driving blockchain development",
    description: WLS_PROTOCOL_DESCRIPTION,
  },
  "/blockchain": {
    title: "NexusOS blockchain explorer — records and evidence",
    description: "Read-only block and public commitment inspection, with owner-scoped financial evidence. Public hash linkage is not private source verification, provider settlement, independently distributed consensus or proof of reserves.",
  },
  "/nexus-explorer": {
    title: "NexusOS explorer — blocks, commitments and owned evidence",
    description: "Inspect bounded public block records and explicitly public contract execution summaries. Private receipts require their owner. Legacy labels, source verification and external settlement remain distinct.",
  },
  "/protocol": {
    title: "WNSP — protocol models and evidence boundaries",
    description: "Spectral encoding, addressing and protocol proposals. Physical channel compatibility, optical throughput and interoperability require device-specific tests; a finite namespace is not a universal physical address.",
  },
};

const ALIASES: Record<string, string> = {
  "/hub": "/", "/start": "/", "/photonic-ledger": "/blockchain",
  "/snic": "/hardware-spec", "/phr1": "/hardware-spec",
};

export function researchPageMeta(path: string): ResearchPageMeta | undefined {
  const pathname = path.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  const evidence = RESEARCH_EVIDENCE.find(entry => entry.route === pathname);
  if (evidence) return {
    title: `${evidence.title} — NexusOS Act ${evidence.act}: research and evidence`,
    description: `${evidence.act === 20
      ? "A single-mode squeezed vacuum is pure; a two-mode pair can have a thermal reduced state. "
      : evidence.act === 19 ? `${evidence.established} ` : ""}${evidence.proposal} ${evidence.limitation}`,
  };
  return RESEARCH_PAGE_META[ALIASES[pathname] ?? pathname];
}
