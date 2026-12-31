import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type Device = { id: string; label: string; expiresAt: string; lastUsedAt: string | null; current: boolean };

/** Devices approved for QR sign-in, with removal. */
export function ApprovedDevices() {
  const [devices, setDevices] = useState<Device[]>();
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/devices", { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error();
      setDevices((await response.json()).devices); setError("");
    } catch { setError("Could not load your devices."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function remove(device: Device) {
    const response = await fetch(`/api/auth/devices/${encodeURIComponent(device.id)}`, { method: "DELETE", credentials: "include" });
    if (!response.ok) { setError("Could not remove that device. Try again."); return; }
    if (device.current) window.location.replace("/auth");
    else await load();
  }

  return (
    <Card className="bg-slate-900/80 border-emerald-500/30 p-5" data-testid="card-approved-devices">
      <h2 className="text-base font-semibold text-white mb-1">QR sign-in devices</h2>
      <p className="text-xs text-slate-400 mb-3">Removing a device signs it out. Changing your password removes them all.</p>
      {error && <p role="alert" className="text-xs text-red-300 mb-2">{error}</p>}
      {devices?.length === 0 && <p className="text-sm text-slate-400">No devices added. On the new device, open Sign in and choose Show QR code.</p>}
      <ul className="space-y-2">
        {devices?.map(device => (
          <li key={device.id} className="flex items-center justify-between gap-3">
            <span className="text-sm text-white">
              {device.label}{device.current && " (this device)"}
              <span className="block text-xs text-slate-500">Approval ends {new Date(device.expiresAt).toLocaleDateString()}</span>
            </span>
            <Button size="sm" variant="outline" onClick={() => remove(device)}>Remove</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
