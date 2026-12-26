import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AuthPage from "@/pages/auth";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

describe("password sign-in autofill", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false, status: 401,
      json: async () => ({ error: "Invalid credentials" }),
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("submits visible autofilled fields even without change events and preserves the exact password", async () => {
    render(<AuthPage />);
    const username = screen.getByTestId("input-login-username") as HTMLInputElement;
    const password = screen.getByTestId("input-login-password") as HTMLInputElement;
    expect(username.name).toBe("username");
    expect(username.autocomplete).toBe("username");
    expect(password.name).toBe("password");
    expect(password.autocomplete).toBe("current-password");
    // Synthetic values only. Simulate native autofill bypassing React onChange.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(username, "Nexus");
    setter.call(password, " synthetic-autofill-only ");
    fireEvent.submit(username.closest("form")!);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("/api/auth/login");
    expect(JSON.parse(options!.body as string)).toEqual({
      username: "Nexus", password: " synthetic-autofill-only ",
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Invalid credentials");
    expect(alert.textContent).not.toContain("synthetic-autofill-only");
    expect(password.type).toBe("password");
  });
});
