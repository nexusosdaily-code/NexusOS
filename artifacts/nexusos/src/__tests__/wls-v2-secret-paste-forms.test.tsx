// @vitest-environment happy-dom
import "@testing-library/jest-dom/vitest";
/**
 * The NexusOS device signer (recipient bundle, decrypt and verify boxes) and the
 * mirror bounty forms share the secret-key detector with the independent
 * verifier. These checks paste version 2 private key material — a full
 * PqV2DeviceIdentity and a public v2 bundle with its X-Wing kemSecretKey added —
 * into every one of those boxes and require the plain-language warning, with
 * the secret never echoed back into the page. Ordinary public v2 bundles must
 * still pass. Nothing here may reach the network.
 */
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ensureDeviceKemIdentity,
  generateDeviceIdentity,
  type PairedDeviceIdentity,
} from "@shared/wls-self-custodial-tx";
import {
  generatePqV2DeviceIdentity,
  sealPqV2Envelope,
  toPqV2PublicBundle,
  type PqV2DeviceIdentity,
  type PqV2DevicePublicBundle,
} from "@shared/wls-pq-envelope-v2";
import { deviceIdentityV2 } from "@shared/wave-vault-pq-v2";
import { DEVICE_IDENTITY_STORAGE_KEY } from "@/lib/private-vault-crypto";
import { WlsDeviceSignerPanel } from "@/components/WlsDeviceSignerPanel";
import { WlsMirrorBountiesTab } from "@/components/WlsMirrorBountiesTab";

// Toast state lives in a module-level store; a per-test spy keeps every
// assertion tied to the submission made in that test.
const toastSpy = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn(), toasts: [] }),
  toast: toastSpy,
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: 7, username: "mirror-operator" } }),
}));

vi.mock("wouter", () => ({
  Link: ({ children, href, ...rest }: React.PropsWithChildren<{ href?: string; [k: string]: unknown }>) =>
    React.createElement("a", { href, ...rest }, children),
  useLocation: () => ["/", vi.fn()],
  useRoute: () => [false, {}],
}));

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const RAW_KEY_WARNING = /raw private key.*Never paste private keys/;

interface Fixtures {
  device: PairedDeviceIdentity;
  other: PqV2DeviceIdentity;
  otherBundle: PqV2DevicePublicBundle;
  envelopeToDevice: object;
}
let fx: Fixtures;

const secretCases: [string, () => object][] = [
  ["a full version 2 device identity", () => clone(fx.other)],
  ["a version 2 bundle with its X-Wing secret added", () => ({ ...clone(fx.otherBundle), kemSecretKey: fx.other.kemSecretKey })],
];

function expectNoSecretsInPage() {
  const text = (document.body.textContent ?? "") + JSON.stringify(toastSpy.mock.calls);
  for (const secret of [fx.other.kemSecretKey, fx.other.secretKey, fx.device.secretKey]) {
    expect(text).not.toContain(secret);
  }
}

const toastTitles = () => toastSpy.mock.calls.map((c) => (c[0] as { title?: string }).title);
async function expectWarningToast(title: string) {
  await waitFor(() => expect(toastTitles()).toEqual([title]));
  expect(toastSpy.mock.calls[0][0]).toMatchObject({ variant: "destructive", description: expect.stringMatching(RAW_KEY_WARNING) });
}

// Every network primitive is replaced. `allowedFetch` lets the bounty tab load
// its public lists from in-memory fixtures; any unexpected request is recorded.
const networkCalls: string[] = [];
let allowedFetch: ((url: string, init?: RequestInit) => Response | null) | null = null;
const blocked = (kind: string) => (...args: unknown[]) => {
  networkCalls.push(`${kind} ${String(args[0])}`);
  throw new Error(`Network call attempted: ${kind}`);
};

beforeAll(async () => {
  const device = await ensureDeviceKemIdentity(await generateDeviceIdentity());
  const other = await generatePqV2DeviceIdentity();
  const deviceBundle = toPqV2PublicBundle(await deviceIdentityV2(device));
  const envelopeToDevice = await sealPqV2Envelope(
    { plaintext: JSON.stringify({ note: "public v2 memo", amountSats: "21" }), recipient: deviceBundle, memoTag: "wallet-memo" },
    other,
  );
  // The X-Wing secret is base64url, not hex — the reason the detector needed widening.
  expect(other.kemSecretKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
  fx = { device, other, otherBundle: toPqV2PublicBundle(other), envelopeToDevice: clone(envelopeToDevice) };
}, 120_000);

beforeEach(() => {
  toastSpy.mockReset();
  networkCalls.length = 0;
  allowedFetch = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const res = allowedFetch?.(url, init) ?? null;
      if (res) return res;
      return blocked("fetch")(url);
    }),
  );
  vi.stubGlobal("XMLHttpRequest", vi.fn(blocked("XMLHttpRequest")));
  vi.stubGlobal("WebSocket", vi.fn(blocked("WebSocket")));
  vi.stubGlobal("EventSource", vi.fn(blocked("EventSource")));
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: vi.fn(blocked("sendBeacon")) });
});

afterEach(() => {
  cleanup();
  expect(networkCalls).toEqual([]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  delete (navigator as { sendBeacon?: unknown }).sendBeacon;
});

describe("WlsDeviceSignerPanel refuses pasted version 2 private keys", () => {
  function renderPanel() {
    window.localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(fx.device));
    render(
      <>
        <WlsDeviceSignerPanel />
      </>,
    );
  }

  async function openMemoBox() {
    renderPanel();
    await waitFor(() => expect(screen.getByTestId("checkbox-attach-pq-memo")).not.toBeDisabled());
    fireEvent.click(screen.getByTestId("checkbox-attach-pq-memo"));
    fireEvent.change(screen.getByTestId("textarea-pq-memo-plaintext"), { target: { value: "Invoice 42" } });
  }

  const verifyBox = () => screen.getByPlaceholderText(/WLS_PQ_DEVICE_BUNDLE\/1 or \/2, or WLS_RELAY_BLOCK/);
  const verifyButton = () => screen.getByRole("button", { name: /Verify Offline \(Zero Network\)/ });

  describe.each(secretCases)("%s", (_label, make) => {
    it("recipient bundle box: refuses to sign and wipes the box", async () => {
      await openMemoBox();
      fireEvent.change(screen.getByTestId("textarea-pq-recipient-bundle"), { target: { value: JSON.stringify(make(), null, 2) } });
      expect(toastSpy).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: /Sign Locally with ML-DSA-65/ }));
      await expectWarningToast("Signing failed");
      expect(screen.getByTestId("textarea-pq-recipient-bundle")).toHaveValue("");
      expect(screen.queryByTestId("text-signed-memo-version")).toBeNull();
      expectNoSecretsInPage();
    }, 60_000);

    it("decrypt box: refuses to decrypt and wipes the box", async () => {
      renderPanel();
      const box = await screen.findByTestId("textarea-device-pq-decrypt");
      fireEvent.change(box, { target: { value: JSON.stringify(make()) } });
      const section = screen.getByTestId("section-device-pq-decrypt");
      expect(section).not.toHaveTextContent(RAW_KEY_WARNING);
      fireEvent.click(screen.getByTestId("button-device-pq-decrypt"));
      await waitFor(() => expect(section).toHaveTextContent(RAW_KEY_WARNING));
      expect(screen.getByTestId("textarea-device-pq-decrypt")).toHaveValue("");
      expect(screen.queryByTestId("result-device-pq-decrypted")).toBeNull();
      expectNoSecretsInPage();
    }, 60_000);

    it("verify box: refuses to verify and wipes the box", async () => {
      renderPanel();
      fireEvent.change(verifyBox(), { target: { value: JSON.stringify(make(), null, 2) } });
      expect(document.body).not.toHaveTextContent(/Verification failed/);
      fireEvent.click(verifyButton());
      await waitFor(() => expect(document.body).toHaveTextContent(/Verification failed: .*raw private key.*Never paste private keys/));
      expect(verifyBox()).toHaveValue("");
      expect(screen.queryByText(/Valid WLS_PQ_DEVICE_BUNDLE\/2/)).toBeNull();
      expectNoSecretsInPage();
    }, 60_000);
  });

  describe("still accepts ordinary public version 2 objects", () => {
    it("recipient bundle box seals a version 2 memo", async () => {
      await openMemoBox();
      fireEvent.change(screen.getByTestId("textarea-pq-recipient-bundle"), { target: { value: JSON.stringify(fx.otherBundle, null, 2) } });
      fireEvent.click(screen.getByRole("button", { name: /Sign Locally with ML-DSA-65/ }));
      await waitFor(() => expect(screen.getByTestId("text-signed-memo-version")).toHaveTextContent(/WLS_PQ_ENVELOPE\/2 \(X-Wing\)/), {
        timeout: 30_000,
      });
      expect(toastTitles()).not.toContain("Signing failed");
    }, 60_000);

    it("decrypt box opens a version 2 envelope addressed to this device", async () => {
      renderPanel();
      const box = await screen.findByTestId("textarea-device-pq-decrypt");
      fireEvent.change(box, { target: { value: JSON.stringify(fx.envelopeToDevice) } });
      fireEvent.click(screen.getByTestId("button-device-pq-decrypt"));
      const result = await screen.findByTestId("result-device-pq-decrypted", {}, { timeout: 30_000 });
      expect(result).toHaveTextContent("WLS_PQ_ENVELOPE/2");
      expect(within(screen.getByTestId("section-device-pq-decrypt")).queryByText(/raw private key/)).toBeNull();
    }, 60_000);

    it("verify box accepts a public version 2 bundle", async () => {
      renderPanel();
      fireEvent.change(verifyBox(), { target: { value: JSON.stringify(fx.otherBundle, null, 2) } });
      fireEvent.click(verifyButton());
      await waitFor(() => expect(screen.getByText(/Valid WLS_PQ_DEVICE_BUNDLE\/2/)).toBeInTheDocument(), { timeout: 30_000 });
      expect(document.body).not.toHaveTextContent(/Verification failed/);
    }, 60_000);
  });
});

describe("WlsMirrorBountiesTab refuses pasted version 2 private keys", () => {
  const OPERATOR = {
    id: "op-1",
    operatorWalletAddress: "wls1" + "a".repeat(40),
    mirrorUrl: "https://mirror.example.org",
    label: "Test Mirror",
    operatorKind: "mirror" as const,
    declaredReleaseSha256: "b".repeat(64),
    matchesPinnedRelease: true,
    latestCheckpointHeight: null,
    latestCheckpointHash: null,
    operatorDisclosure: "Independent community static mirror",
    status: "active" as const,
    createdAt: "2026-12-01T00:00:00.000Z",
    verifiedBountiesCount: 0,
    verifiedBountySats: "0",
    recentBounties: [],
  };
  const posts: Array<{ url: string; body: string }> = [];

  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

  beforeEach(() => {
    posts.length = 0;
    allowedFetch = (url, init) => {
      if (init?.method === "POST") {
        posts.push({ url, body: String(init.body) });
        return url === "/api/wls-mirrors/release-cosigns" || url === "/api/wls-mirrors" ? json({ ok: true }) : null;
      }
      if (url === "/api/wls-mirrors") {
        return json({ pinnedReleaseSha256: null, operators: [], stats: { activeOperators: 0, matchingPinnedCount: 0, totalBounties: 0, totalBountySats: "0" } });
      }
      if (url === "/api/wls-mirrors/mine") {
        return json({ walletAddress: OPERATOR.operatorWalletAddress, pinnedReleaseSha256: null, myOperators: [OPERATOR] });
      }
      if (url === "/api/wls-mirrors/release-cosigns") {
        return json({ pinnedReleaseSha256: null, releases: [], cosigns: [], disclosure: "" });
      }
      return null;
    };
  });

  function renderTab() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <WlsMirrorBountiesTab />
      </QueryClientProvider>,
    );
  }

  async function openRegisterForm() {
    renderTab();
    fireEvent.click(await screen.findByTestId("button-register-wls-mirror"));
    const form = screen.getByTestId("form-register-wls-mirror");
    const inputs = within(form).getAllByRole("textbox") as HTMLInputElement[];
    fireEvent.change(inputs[0], { target: { value: "https://mirror.example.org" } });
    fireEvent.change(inputs[1], { target: { value: "Test Mirror" } });
    return form;
  }

  async function openCosignForm() {
    renderTab();
    fireEvent.click(await screen.findByTestId("button-open-cosign-form"));
    return screen.getByTestId("form-wls-release-cosign");
  }

  const registerFields = ["mirror URL", "operator label", "release SHA-256", "checkpoint hash", "operator disclosure"];
  const cosignFields = ["input-cosign-release-tag", "input-cosign-sha256", "input-cosign-build-env", "input-cosign-notes"];

  describe.each(secretCases)("%s", (_label, make) => {
    it.each(registerFields.map((name, i) => [name, i] as const))("register form %s box: refuses before any request", async (_name, index) => {
      const form = await openRegisterForm();
      const inputs = within(form).getAllByRole("textbox") as HTMLInputElement[];
      expect(inputs).toHaveLength(registerFields.length);
      fireEvent.change(inputs[index], { target: { value: JSON.stringify(make()) } });
      expect(toastSpy).not.toHaveBeenCalled();
      fireEvent.click(within(form).getByRole("button", { name: /Register Operator/ }));
      await expectWarningToast("Registration failed");
      expect(posts).toEqual([]);
      expectNoSecretsInPage();
    });

    it.each(cosignFields)("co-sign form %s box: refuses before any request", async (testId) => {
      await openCosignForm();
      fireEvent.change(screen.getByTestId(testId), { target: { value: JSON.stringify(make()) } });
      expect(toastSpy).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId("button-submit-cosign"));
      await expectWarningToast("Co-sign failed");
      expect(posts).toEqual([]);
      expectNoSecretsInPage();
    });
  });

  it("still accepts an ordinary public version 2 bundle in the co-sign notes", async () => {
    await openCosignForm();
    const publicBundle = JSON.stringify(fx.otherBundle);
    fireEvent.change(screen.getByTestId("input-cosign-sha256"), { target: { value: "c".repeat(64) } });
    fireEvent.change(screen.getByTestId("input-cosign-notes"), { target: { value: publicBundle } });
    fireEvent.click(screen.getByTestId("button-submit-cosign"));
    await waitFor(() => expect(toastTitles()).toEqual(["Release co-signature recorded"]));
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0].body).notes).toBe(publicBundle);
  });

  it("still accepts an ordinary public version 2 bundle in the register disclosure", async () => {
    const form = await openRegisterForm();
    const inputs = within(form).getAllByRole("textbox") as HTMLInputElement[];
    const publicBundle = JSON.stringify(fx.otherBundle);
    fireEvent.change(inputs[4], { target: { value: publicBundle } });
    fireEvent.click(within(form).getByRole("button", { name: /Register Operator/ }));
    await waitFor(() => expect(toastTitles()).toEqual(["Mirror operator registered"]));
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe("/api/wls-mirrors");
    expect(JSON.parse(posts[0].body).operatorDisclosure).toBe(publicBundle);
  });
});
