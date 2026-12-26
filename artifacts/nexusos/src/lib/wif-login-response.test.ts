import { describe, expect, it } from "vitest";
import { readWifLoginResponse } from "./wif-login-response";

describe("BTC sign-in response handling", () => {
  it("accepts the authenticated response shape", async () => {
    await expect(readWifLoginResponse(new Response(JSON.stringify({
      user: { id: 1, username: "Nexus" }, message: "Login successful",
    })))).resolves.toBeUndefined();
  });

  it("preserves a valid wallet rejection", async () => {
    await expect(readWifLoginResponse(new Response(
      '{"error":"Invalid wallet key"}', { status: 401 },
    ))).rejects.toThrow("Invalid wallet key");
  });

  it.each([
    [403, "Access denied", "denied (HTTP 403)"],
    [403, "<html>Access denied</html>", "denied (HTTP 403)"],
    [429, "", "Too many sign-in attempts"],
    [502, "<html>upstream failure</html>", "HTTP 502"],
    [200, "", "HTTP 200"],
    [200, '{"user":', "HTTP 200"],
    [200, "{}", "HTTP 200"],
    [200, "null", "HTTP 200"],
    [200, "[]", "HTTP 200"],
    [200, '{"user":{}}', "HTTP 200"],
    [200, '{"error":"denied","user":{"id":1}}', "HTTP 200"],
  ])("fails closed for status %s and body %s", async (status, body, expected) => {
    await expect(readWifLoginResponse(new Response(body, { status })))
      .rejects.toThrow(expected);
  });
});
