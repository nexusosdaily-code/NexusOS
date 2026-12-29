// Fixed storage classifications, not browser families or header samples.
export const TRAFFIC_UA_ENGINE_PRESENT = "ua:v1:engine-present:Gecko/";
export const TRAFFIC_UA_ENGINE_ABSENT = "ua:v1:engine-absent";

export type TrafficBrowserSignal = {
  kind: "engine-present" | "engine-absent" | "legacy" | "unavailable";
  label: string;
};

/** Interpret stored values only; never reclassify historical samples. */
export function trafficBrowserSignal(userAgent: string | null | undefined): TrafficBrowserSignal {
  if (userAgent === TRAFFIC_UA_ENGINE_PRESENT) {
    return { kind: "engine-present", label: "Engine token present (minimised)" };
  }
  if (userAgent === TRAFFIC_UA_ENGINE_ABSENT) {
    return { kind: "engine-absent", label: "No engine token (minimised)" };
  }
  if (!userAgent || userAgent === "Unknown") {
    return { kind: "unavailable", label: "Browser signal unavailable" };
  }
  return { kind: "legacy", label: "Historical UA sample (untrusted)" };
}
