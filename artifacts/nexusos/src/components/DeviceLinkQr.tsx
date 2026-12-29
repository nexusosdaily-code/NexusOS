import { useEffect, useId, useRef, useState } from "react";
import type { Html5Qrcode } from "html5-qrcode";

/** Draws the "add another device" link as a QR code. Nothing is sent anywhere. */
export function DeviceLinkQrCode({ value }: { value: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    void import("qrcode-generator").then(({ default: create }) => {
      const target = canvas.current;
      if (!current || !target) return;
      const qr = create(0, "M");
      qr.addData(value); qr.make();
      const modules = qr.getModuleCount(), margin = 4;
      const unit = Math.max(2, Math.floor(208 / (modules + 2 * margin)));
      target.width = target.height = (modules + 2 * margin) * unit;
      const ctx = target.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, target.width, target.height);
      ctx.fillStyle = "#000";
      for (let y = 0; y < modules; y++) for (let x = 0; x < modules; x++) {
        if (qr.isDark(y, x)) ctx.fillRect((x + margin) * unit, (y + margin) * unit, unit, unit);
      }
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [value]);
  return error
    ? <p role="alert" className="text-[11px]">Could not draw the QR code. Type the code instead.</p>
    : <canvas ref={canvas} className="h-auto w-full max-w-[208px] rounded-md bg-white" role="img" aria-label="QR code for adding another device" data-testid="vault-device-link-qr" />;
}

/** Reads a QR code with the camera; stops the camera as soon as one is read or on close. */
export function DeviceLinkQrCamera({ onRead }: { onRead: (text: string) => void }) {
  const id = "vault-device-camera-" + useId().replace(/[^a-z0-9-]/gi, "");
  const [error, setError] = useState(false);
  const read = useRef(onRead);
  read.current = onRead;
  useEffect(() => {
    let closed = false, running = false, delivered = false;
    let scanner: Html5Qrcode | undefined;
    const stop = async () => {
      if (!running || !scanner) return;
      running = false;
      try { await scanner.stop(); } catch { /* tracks are also stopped below */ }
    };
    const tracks = () => {
      const video = document.getElementById(id)?.querySelector("video");
      if (typeof MediaStream !== "undefined" && video?.srcObject instanceof MediaStream)
        video.srcObject.getTracks().forEach(track => track.stop());
    };
    void (async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
        if (closed) return;
        scanner = new Html5Qrcode(id, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
        await scanner.start({ facingMode: "environment" }, { fps: 8 }, result => {
          if (closed || delivered) return;
          delivered = true;
          read.current(result);
          void stop();
        }, () => {});
        running = true;
        if (closed || delivered) await stop();
      } catch {
        if (!closed) setError(true);
      }
    })();
    return () => { closed = true; if (running) void stop(); else tracks(); };
  }, [id]);
  return <div className="w-full max-w-xs overflow-hidden rounded-lg">
    <div id={id} aria-label="Camera for scanning the device code" />
    {error && <p role="alert" className="text-[11px]">Camera unavailable. Type the code instead.</p>}
  </div>;
}
