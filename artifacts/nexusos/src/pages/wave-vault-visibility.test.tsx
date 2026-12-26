// @vitest-environment happy-dom
import React from "react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureDeviceKemIdentity, generateDeviceIdentity } from "@shared/wls-self-custodial-tx";
import { LOCKED_FILE_PLACEHOLDER_NAME } from "@shared/wave-vault";
import { exportDevicePqPublicBundle, isSealedVaultMediaType, sealVaultFileForUpload } from "@/lib/private-vault-crypto";
import { lockVaultFileDetails } from "@/lib/locked-vault-file-details";
import { VAULT_VISIBILITY_LIMITS, VAULT_VISIBILITY_ROWS, VISIBILITY_PARTIES } from "@/lib/vault-visibility";
import { VaultVisibilityTable } from "@/components/VaultVisibilityTable";
import { WaveVault, vaultFileJSON } from "../../../../server/wave-vault-service";
import WaveVaultPage from "./wave-vault";

vi.mock("@/hooks/use-wave-vault", () => ({
  useWaveVault: () => ({
    files: {
      data: {
        address: "wnsp://Ψ(52,3,H)/alice", files: [], usedBytes: "0", storageReady: true, publishedPqBundle: null,
        limits: { maxFileBytes: 256 * 1024 * 1024, maxAccountBytes: 1024 * 1024 * 1024, maxFiles: 200 },
      },
      isLoading: false, isFetching: false, isError: false, refetch: vi.fn(),
    },
    refresh: vi.fn(), createFile: vi.fn(), updateFile: vi.fn(), deleteFile: vi.fn(), getGrants: vi.fn(),
    createGrant: vi.fn(), revokeGrant: vi.fn(), publishPqBundle: vi.fn(), unpublishPqBundle: vi.fn(), lookupRecipientPqBundle: vi.fn(),
  }),
}));
vi.mock("wouter", () => ({
  Link: ({ children, href, ...props }: React.ComponentProps<"a">) => <a {...props} href={href}>{children}</a>,
  useLocation: () => ["/wave-vault", vi.fn()],
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "vault-owner", username: "Alice", role: "user" }, isAuthenticated: true, isLoading: false }),
}));

afterEach(() => cleanup());

const repo = process.cwd();
const source = (path: string) => readFileSync(join(repo, path), "utf8");
const level = (row: string, party: string) => VAULT_VISIBILITY_ROWS.find(r => r.id === row)!.cells[party as "server"].level;
const paired = async (seed: number) =>
  ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(seed)), new Uint8Array(64).fill(seed + 1));

describe("What each party can see", () => {
  it("renders every required item for every party, plus the limits", () => {
    render(<VaultVisibilityTable />);
    const table = screen.getByTestId("vault-visibility-table");
    for (const item of ["File contents", "File name and folder", "Real file type", "Size", "Owner", "Who it\u2019s shared with", "Times", "Published public keys", "Private keys", "Visit and IP security records"]) {
      expect(within(table).getByText(item)).toBeTruthy();
    }
    for (const row of VAULT_VISIBILITY_ROWS) {
      for (const party of VISIBILITY_PARTIES) {
        const cell = screen.getByTestId(`vault-visibility-${row.id}-${party.id}`);
        expect(cell.textContent).toContain(row.cells[party.id].note);
        // Phones show the party label inside each stacked cell.
        expect(cell.textContent).toContain(`${party.label}:`);
      }
    }
    expect(screen.getByTestId("vault-visibility-limit-website-code").textContent).toMatch(/website code is delivered by us/i);
    expect(screen.getByTestId("vault-visibility-limit-revoke-copies").textContent).toMatch(/can\u2019t remove downloaded copies/i);
    expect(screen.getByTestId("vault-visibility-limit-security-records").textContent).toMatch(/every visit/i);
    expect(VAULT_VISIBILITY_LIMITS).toHaveLength(4);
  });

  it("is reachable from the encryption notice in Wave Vault", () => {
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
    render(<QueryClientProvider client={client}><WaveVaultPage /></QueryClientProvider>);
    const link = screen.getByTestId("vault-visibility-link");
    expect(link.closest("[role=status]")?.textContent).toContain("Locked files are locked on your device.");
    expect(link.getAttribute("href")).toBe("#vault-who-can-see");
    const section = screen.getByTestId("vault-visibility");
    expect(section.id).toBe("vault-who-can-see");
    fireEvent.click(link);
    expect(document.activeElement).toBe(section);
  });

  it("docs/wave-vault.md carries the same table and limits", () => {
    const docs = source("docs/wave-vault.md");
    for (const party of VISIBILITY_PARTIES) expect(docs).toContain(party.label);
    for (const row of VAULT_VISIBILITY_ROWS) {
      const line = docs.split("\n").find(l => l.startsWith(`| ${row.item} |`));
      expect(line, row.item).toBeTruthy();
      for (const party of VISIBILITY_PARTIES) expect(line).toContain(row.cells[party.id].note);
    }
    for (const limit of VAULT_VISIBILITY_LIMITS) expect(docs).toContain(`**${limit.title}** ${limit.text}`);
  });

  it("makes no operator-inaccessible or independent-check claim", () => {
    const text = JSON.stringify([VAULT_VISIBILITY_ROWS, VAULT_VISIBILITY_LIMITS]).toLowerCase();
    expect(text).not.toMatch(/end-to-end|zero.knowledge|even we can\u2019t|independently (audited|verified|checked)/);
    expect(level("contents", "server")).toBe("no");
    expect(level("security-records", "server")).toBe("yes");
  });
});

describe("key claims match current behaviour", () => {
  it("content, real file type and name are locked before upload; the server sees a placeholder", async () => {
    const owner = await paired(41);
    const secret = "quarterly-plan contents";
    const sealed = await sealVaultFileForUpload(new File([secret], "plan.pdf", { type: "application/pdf" }), { owner, waveAddress: "wnsp://Ψ(52,3,H)/alice" });
    const uploaded = new TextDecoder().decode(sealed.bytes);
    expect(isSealedVaultMediaType(sealed.mediaType)).toBe(true);
    expect(uploaded).not.toContain(secret);
    expect(uploaded).not.toContain("application/pdf");
    expect(uploaded).not.toContain("plan.pdf");
    // Size: the server sees a locked size that grows with the real size.
    expect(sealed.size).toBeGreaterThan(secret.length);
    expect(level("file-type", "server")).toBe("no");
    expect(level("size", "server")).toBe("yes");

    const details = await lockVaultFileDetails({ name: "plan.pdf", folder: "family/taxes" }, owner);
    expect(JSON.stringify(details)).not.toMatch(/plan\.pdf|family\/taxes/);
    expect(LOCKED_FILE_PLACEHOLDER_NAME).toBe("Locked file");
    const row = { id: "f1", owner_id: "owner", owner_wave: "wnsp://Ψ(52,3,H)/alice", uri: "u", name: LOCKED_FILE_PLACEHOLDER_NAME,
      folder: "", media_type: sealed.mediaType, size: sealed.size, sha256: null, status: "ready", created_at: new Date(), locked_details: JSON.stringify(details) };
    const recipientView = vaultFileJSON(row, "recipient", null, null);
    // Recipients see the owner, size and time, but no list of other recipients.
    expect(recipientView).toMatchObject({ ownerWave: row.owner_wave, size: sealed.size, name: "Locked file", folder: "" });
    expect(Object.keys(recipientView).some(key => /grant|recipients/i.test(key))).toBe(false);
    expect(level("name-folder", "server")).toBe("partly");
  });

  it("only the owner can list who a file is shared with", async () => {
    const queries: unknown[][] = [];
    const pool = { query: async (_sql: string, params: unknown[]) => { queries.push(params); return { rows: [] }; } };
    const vault = new WaveVault(pool as never, {} as never);
    await expect(vault.grants("recipient", "f1")).rejects.toThrow("Private file unavailable");
    expect(queries[0][2]).toBe(true); // ownerOnly
    expect(level("shared-with", "recipient")).toBe("partly");
  });

  it("published keys contain no private key and need a signed-in exact-address lookup", async () => {
    const owner = await paired(43);
    const bundle = JSON.stringify(exportDevicePqPublicBundle(owner));
    expect(bundle).not.toContain(owner.secretKey);
    expect(bundle).not.toContain(owner.kemSecretKey);
    expect(source("server/wave-vault-routes.ts")).toContain('app.get("/api/wave-vault/pq-bundle/lookup",authenticate,');
    expect(level("private-keys", "server")).toBe("no");
    expect(level("public-keys", "server")).toBe("yes");
  });

  it("visit records include the IP address, and Wave Vault data is not exported elsewhere", () => {
    expect(source("server/traffic-logger.ts")).toMatch(/ip:\s+cleanIp/);
    const readers = readdirSync(join(repo, "server"))
      .filter(name => name.endsWith(".ts") && !name.includes(".test.") && !name.startsWith("wave-vault"))
      .filter(name => /wave_vault_(files|grants|pq_bundles)/.test(source(`server/${name}`)));
    expect(readers).toEqual([]);
    expect(level("contents", "mirrors")).toBe("no");
  });
});
