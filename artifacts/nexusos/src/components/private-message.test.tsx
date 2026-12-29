// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { generatePqV2DeviceIdentity, toPqV2PublicBundle } from "@shared/wls-pq-envelope-v2";
import { deviceIdentityV2 } from "@shared/wave-vault-pq-v2";
import { generateDeviceIdentity } from "@shared/wls-self-custodial-tx";
import { isLockedMessage } from "@shared/locked-private-message";
import { DEVICE_IDENTITY_STORAGE_KEY } from "@/lib/private-vault-crypto";
import { lockForContact } from "@/lib/private-messages";
import { PrivateMessageText } from "./private-message";

afterEach(() => { cleanup(); localStorage.clear(); });

it("locks on this device, unlocks on the other, and says why when it cannot send", async () => {
  const [alice, bob] = await Promise.all([generateDeviceIdentity(), generateDeviceIdentity()]);
  const aliceKeys = toPqV2PublicBundle(await deviceIdentityV2(alice));
  const bobKeys = toPqV2PublicBundle(await deviceIdentityV2(bob));
  const keys = { mine: aliceKeys, contact: bobKeys };

  await expect(lockForContact("hello", keys, "Bob")).rejects.toThrow("no encryption key on this device");
  localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(alice));
  await expect(lockForContact("hello", { mine: null, contact: bobKeys }, "Bob")).rejects.toThrow("Publish your encryption key");
  await expect(lockForContact("hello", { mine: aliceKeys, contact: null }, "Bob")).rejects.toThrow("nothing was sent");
  const other = toPqV2PublicBundle(await generatePqV2DeviceIdentity());
  await expect(lockForContact("hello", { mine: other, contact: bobKeys }, "Bob")).rejects.toThrow("not your published key");
  const locked = await lockForContact("hello there", keys, "Bob");
  expect(isLockedMessage(locked)).toBe(true);
  expect(locked).not.toContain("hello there");

  localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(bob));
  render(<PrivateMessageText content={locked} expectedFrom={aliceKeys.address} />);
  await waitFor(() => screen.getByText("hello there"));
  expect(screen.queryByText("Not encrypted")).toBeNull();
  cleanup();

  localStorage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(await generateDeviceIdentity()));
  render(<PrivateMessageText content={locked} />);
  await waitFor(() => screen.getByText(/cannot open this message/));
  cleanup();

  render(<PrivateMessageText content="an older message" />);
  screen.getByText("an older message");
  screen.getByText("Not encrypted");
});
