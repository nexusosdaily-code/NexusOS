import { requireOptionalNativeModule } from "expo";
import { PermissionsAndroid, Platform } from "react-native";
import type { OfflineRole } from "../../../shared/wls-offline";

type Subscription = { remove(): void };
export type NativeLink = {
  publicKey(create: boolean): Promise<string | null>;
  sign(message: string): Promise<string>;
  start(): Promise<void>;
  stop(): Promise<void>;
  send(hex: string): Promise<void>;
  addListener(event: "onPacket", listener: (event: { hex: string }) => void): Subscription;
  addListener(event: "onLink", listener: (event: { state: string; detail: string }) => void): Subscription;
};
export const radio = Platform.OS === "web" ? null : requireOptionalNativeModule<NativeLink>("NexusOffline");
export const bleRole: OfflineRole = Platform.OS === "ios" ? "peripheral" : "central";
export const pilotUnavailable = Platform.OS === "ios" && !Platform.isPad ? "The iOS pilot requires an iPad."
  : Platform.OS === "android" && (Number(Platform.Version) < 31 || Platform.constants.Manufacturer?.toLowerCase() !== "samsung")
    ? "The Android pilot requires a Samsung Galaxy on Android 12 or later."
    : !radio ? "Install the custom NexusOS pilot build. Expo Go and browsers cannot use the pilot radio." : null;
export function requireRadio() {
  if (pilotUnavailable || !radio) throw new Error(pilotUnavailable ?? "Bluetooth unavailable.");
  return radio;
}
export async function allowRadio() {
  requireRadio();
  if (Platform.OS !== "android") return;
  const required = [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT];
  const grants = await PermissionsAndroid.requestMultiple(required);
  if (required.some(permission => grants[permission] !== PermissionsAndroid.RESULTS.GRANTED))
    throw new Error("Allow Nearby devices in Android settings before starting Bluetooth.");
}
