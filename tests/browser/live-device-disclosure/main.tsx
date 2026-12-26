import React from "react";
import { createRoot } from "react-dom/client";
import { LiveDeviceTestDisclosure } from "../../../client/src/components/LiveDeviceTestDisclosure";
import { LIVE_DEVICE_FIELD_TESTS } from "../../../shared/live-device-field-tests";
import "./style.css";

// Only the approved public copy is exposed; no application shell or providers.
Object.assign(window, { fieldTestCopy: LIVE_DEVICE_FIELD_TESTS });
createRoot(document.getElementById("root")!).render(
  <main className="mx-auto max-w-5xl p-4">
    <LiveDeviceTestDisclosure />
  </main>,
);
