import { expect, it } from "vitest";
import { registerSchema, loginSchema } from "@shared/schema";
import { addressNameKey, newUsernameProblem } from "@shared/username-rules";

it.each(["Nexus\u200B", "Nexus ", " Nexus", "Ne\u00ADxus", "Nexus\u2800", "Te  Rata", "Te\u00A0Rata", "\uFF2Eexus", "N\u0435xus"])(
  "refuses the confusing new username %j", name => {
    expect(newUsernameProblem(name)).not.toBeNull();
    expect(registerSchema.safeParse({ username: name, password: "password123" }).success).toBe(false);
  });

it.each(["Nexus", "Te Rata Pou", "R\u0101t\u0101", "user_42", "\u041C\u0430\u0440\u0438\u044F"])("allows the ordinary username %j", name => {
  expect(newUsernameProblem(name)).toBeNull();
});

it("leaves sign-in unchanged for existing accounts", () => {
  expect(loginSchema.safeParse({ username: "Nexus ", password: "x" }).success).toBe(true);
});

it("gives names that display the same address characters the same key", () => {
  expect(addressNameKey("Nexus\u00E9")).toBe(addressNameKey("nexus"));
  expect(addressNameKey("N\u00E9xus")).not.toBe(addressNameKey("nexus"));
});
