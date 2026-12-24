import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, it, expect } from "vitest";
import record from "../shared/development-record.json";
import disclosure from "../shared/nexusos-verifier-disclosure.json";
import { WLS_PIPELINE_META } from "../shared/wls-pipeline-meta";
import { injectMeta, ROUTE_META } from "../server/seo-meta";

describe("public development disclosures", () => {
  it("separates recorded offline verification from pending Bluetooth acceptance and release", () => {
    expect(disclosure.date).toBe("28 November 2026");
    const evidence = disclosure.sections.find(section => section.id === "evidence")!.paragraphs.join(" ");
    expect(evidence).toContain("selected Explorer block #30");
    expect(evidence).toContain("selected Explorer block #33");
    expect(evidence).toContain("altered proof was rejected, not accepted");
    expect(evidence).toContain("accepted physical-device evidence");
    const nearby = disclosure.sections.find(section => section.id === "offline-sharing")!.paragraphs.join(" ");
    expect(nearby).toContain("still needs installation on both");
    expect(nearby).toContain("No successful physical Bluetooth transfer");
    const release = disclosure.sections.find(section => section.id === "development-release-status")!.paragraphs.join(" ");
    expect(release).toContain("founder authorised this scoped website/GitHub disclosure");
    expect(release).toContain("Website publication remains a user action");
    expect(nearby).toContain("Android legacy expansion and native BLE testing are stopped unless");
    const instructions = disclosure.sections.find(section => section.id === "cross-reference")!.paragraphs.join(" ");
    for (const profile of ["WLS-PY/1", "WLS-CORE/1", "WLS-CORE-LAUNCH/2"]) expect(instructions).toContain(profile);
    expect(new Set(disclosure.sections.map(section => section.id)).size).toBe(disclosure.sections.length);
    const page = readFileSync("client/src/components/nexusos-verifier-disclosure.tsx", "utf8");
    expect(page).toContain('href="/workspace/wls-files"');
    expect(page).toContain('href="/wnsp-vm"');
  });
  it("describes the bounded pipeline consistently in search and sharing previews on both paths", () => {
    for (const route of ["/ce-se-pipeline", "/learn"]) {
      const html = injectMeta("<html><head><title>Default</title></head><body></body></html>", "wnsp.io", route);
      expect(html).toContain(`<title>${WLS_PIPELINE_META.title}</title>`);
      expect(html).toContain(`property="og:title" content="${WLS_PIPELINE_META.title}"`);
      expect(html).toContain(`name="twitter:title" content="${WLS_PIPELINE_META.title}"`);
      expect(ROUTE_META[route].bodyHtml).toContain("pattern-based previews, not executable programs");
      expect(ROUTE_META[route].bodyHtml).not.toMatch(/any language|all physics-native/i);
    }
  });
  it("keeps the generated repository index identical to the website source", () => {
    expect(() => execFileSync(process.execPath, ["scripts/generate-development-record.mjs","--check"],
      { env: { PATH: process.env.PATH }, stdio: "pipe" })).not.toThrow();
    expect(readFileSync("client/src/pages/development-record.tsx","utf8")).toContain("@shared/development-record.json");
  });
  it("discloses the same cross-reference procedure and trust limits in the website metadata and Markdown", () => {
    const page = readFileSync("client/src/components/nexusos-verifier-disclosure.tsx","utf8");
    const source = readFileSync("client/src/pages/development-record.tsx","utf8");
    expect(page).toContain("@shared/nexusos-verifier-disclosure.json");
    expect(source).toContain("<NexusosVerifierDisclosure />");
    const md = readFileSync("docs/nexusos-wls-verifier-disclosure.md","utf8");
    for (const id of ["cross-reference","online-offline","chain-history","independent-release","evidence"]) {
      const section = disclosure.sections.find(section => section.id === id)!;
      expect(md).toContain(`## ${section.title}`);
      expect(ROUTE_META["/development-record"].bodyHtml).toContain(`<h3>${section.title}</h3>`);
    }
    for (const boundary of ["There is no in-app network switch","does not export or independently validate the complete WLS build chain",
      "shared-origin Workspace Preview","the only option that keeps the privacy promise","hosting and the domain are still held in one account"]) {
      expect(md).toContain(boundary);
      expect(ROUTE_META["/development-record"].bodyHtml).toContain(boundary);
    }
    expect(md).not.toMatch(/replit\.dev|-----BEGIN .*PRIVATE KEY|generated-artifacts\/wls-portable-pilot/);
  });
  it("covers each major implemented and historical development area with qualifications", () => {
    expect(new Set(record.records.map(r=>r.id)).size).toBe(record.records.length);
    for (const id of ["representation","language","dependencies","scripts","binary","protocol","learning","files","media","recording","monetary","staking","lightning","explorer","research","direction"]) {
      const r=record.records.find(r=>r.id===id);
      expect(r?.improvements.length).toBeGreaterThan(50);
      expect(r?.limits.length).toBeGreaterThan(50);
      expect(r?.sources.length).toBeGreaterThan(0);
    }
    expect(record.publication).toContain("different events");
    expect(record.financialBoundary).toContain("no WNUSD");
  });
  it("does not insert private account histories, addresses or keys into the public record", () => {
    const text=JSON.stringify(record);
    expect(text).not.toMatch(/bc1[a-z0-9]{20,}|-----BEGIN .*PRIVATE KEY|generated-artifacts\/financial-reconciliation|BTC_INSCRIPTION_WALLET_WIF/);
    expect(text).not.toContain("independent consensus is established");
    expect(record.records.find(r=>r.id==="scripts")?.limits).toContain("does not translate");
  });
  it("qualifies the participant-tested WLS milestone without claiming future transports or production proof", () => {
    const milestone = record.records.find(r => r.id === "wls-application-files")!;
    expect(milestone.period).toContain("19 November 2026");
    expect(milestone.improvements).toContain("both directions");
    expect(milestone.improvements).toContain("Public linkage checked after refresh");
    expect(milestone.limits).toContain("participant-provided");
    expect(milestone.limits).toContain("production verification are not established");
    expect(milestone.limits).toContain("native BLE testing are stopped unless");
    expect(record.release).toContain("development-environment observations");
  });
  it("publishes versioned, gated source and trust stages from one shared source", () => {
    expect(disclosure.revision).toBe("1.7 — 28 November 2026");
    const roadmap = readFileSync("docs/wls-source-trust-roadmap.md", "utf8");
    const stages = disclosure.sections.filter(section => /^roadmap-(?!overview)/.test(section.id));
    expect(stages).toHaveLength(6);
    for (const section of stages) {
      const text = section.paragraphs.join(" ");
      for (const label of ["Prerequisite", "Acceptance evidence:", "Remaining assumptions and unresolved choices:", "Approval:", "rollback:"])
        expect(text).toContain(label);
      expect(roadmap).toContain(`## ${section.title}`);
      for (const paragraph of section.paragraphs) {
        expect(roadmap).toContain(paragraph);
        expect(ROUTE_META["/development-record"].bodyHtml).toContain(paragraph.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"));
      }
    }
    for (const term of ["affordable", "native adapters", "compiler", "runtime", "operating system", "hardware", "three independent reviews"])
      expect(roadmap).toContain(term);
    expect(roadmap).not.toMatch(/replit\.dev|-----BEGIN .*PRIVATE KEY|attached_assets\/|generated-artifacts\//);
  });
  it("covers streaming hashes and the historical release inventory without claiming an exact live baseline", () => {
    const hashing = record.records.find(r => r.id === "binary")!;
    expect(hashing.improvements).toContain("streaming profile");
    expect(hashing.improvements).toContain("stale-PASS rejection");
    expect(hashing.sources).toContain("docs/wls-streaming-package.md");
    expect(hashing.limits).toContain("64 KiB");
    const coverage = record.records.find(r => r.id === "release-coverage")!;
    expect(coverage.improvements).toContain("142 commits and 418 changed paths");
    expect(coverage.limits).toContain("not an exact live-release diff");
    for (const id of ["shared-workspace", "development-reliability"])
      expect(record.records.find(r => r.id === id)?.sources.length).toBeGreaterThan(0);
    const audit = readFileSync("docs/release-coverage-20261119.md", "utf8");
    expect(audit).toContain("not a certified fingerprint");
    expect(audit).toContain("not a new security");
    expect(audit).toContain("**418**");
    expect(readFileSync("README.md", "utf8")).toContain("docs/release-coverage-20261119.md");
  });
  it("discloses the merged handoff and distinguishes non-exported evidence paths", () => {
    const handoff = record.records.find(r => r.id === "november-release-additions")!;
    expect(handoff.improvements).toContain("two pending bundle amounts");
    expect(handoff.limits).toContain("not a real-funds run");
    const markdown = readFileSync("docs/development-record.md", "utf8");
    for (const path of record.workspaceOnlySources) {
      expect(markdown).toContain(`\`${path}\` (workspace reference)`);
      expect(markdown).not.toContain(`](../${path})`);
    }
  });
  it("connects discoverable website and repository disclosure links", () => {
    const app=readFileSync("client/src/App.tsx","utf8");
    expect(app).toContain('<Route path="/development-record"');
    expect(readFileSync("README.md","utf8")).toContain("docs/development-record.md");
    expect(readFileSync("client/src/pages/research-transparency.tsx","utf8")).toContain('href="/development-record"');
  });
  it("serves qualified crawler metadata instead of the superseded public wallet-history claim", () => {
    for(const route of ["/blockchain","/nexus-explorer","/development-record"]){
      expect(ROUTE_META[route].bodyHtml).toContain("/development-record");
      expect(ROUTE_META[route].bodyHtml).not.toContain("Browse NXT transfers, wallet balances");
    }
    expect(ROUTE_META["/blockchain"].description).toContain("not private source verification");
    expect(ROUTE_META["/nexus-explorer"].description).toContain("Private receipts require their owner");
  });
});
