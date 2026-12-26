import { useEffect, useRef, useState } from "react";

/** Device discovery never implies consent to join or retain capture. */
export function usePrivateCallDevices(active: boolean) {
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [camera, setCamera] = useState("");
  const [microphone, setMicrophone] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const selected = useRef({ camera, microphone });
  selected.current = { camera, microphone };
  const epoch = useRef(0);
  const discovery = useRef(0);
  const working = useRef(false);
  const cancel = () => {
    epoch.current++;
    discovery.current++;
    working.current = false;
    setBusy(false);
  };

  const refresh = async () => {
    const request = ++discovery.current;
    try {
      if (!navigator.mediaDevices?.enumerateDevices) {
        throw new Error("Device listing is not supported in this browser.");
      }
      // The browser controls which devices and labels permission allows.
      const listed = await navigator.mediaDevices.enumerateDevices();
      if (request !== discovery.current) return false;
      const inputs = listed.filter(d => d.kind === "videoinput" || d.kind === "audioinput");
      setDevices(inputs);
      if (selected.current.camera && !inputs.some(d => d.kind === "videoinput" && d.deviceId === selected.current.camera)) {
        setNotice("The selected camera was removed. Choose another device or use the browser default before joining.");
        setCamera("");
      }
      if (selected.current.microphone && !inputs.some(d => d.kind === "audioinput" && d.deviceId === selected.current.microphone)) {
        setNotice("The selected microphone was removed. Choose another device or use the browser default before joining.");
        setMicrophone("");
      }
      return true;
    } catch (error) {
      if (request === discovery.current) setNotice(error instanceof Error ? error.message : "Device listing failed. You can still join using browser defaults.");
      return false;
    }
  };

  const allow = async (host?: MediaStream | null, mode: "audio" | "video" = "video") => {
    if (working.current) return;
    const attempt = epoch.current;
    working.current = true;
    setBusy(true); setNotice("");
    try {
      const alreadyAuthorised = host?.getAudioTracks().some(t => t.readyState === "live") &&
        (mode === "audio" || host.getVideoTracks().some(t => t.readyState === "live"));
      // Do not open a second capture over an already-authorised broadcast.
      if (!alreadyAuthorised) {
        const temporary = await navigator.mediaDevices.getUserMedia({ video: mode === "video", audio: true });
        // Even cancelled/unmounted requests must release late permission results.
        temporary.getTracks().forEach(track => track.stop());
      }
      if (attempt !== epoch.current) return;
      const listed = await refresh();
      if (listed && attempt === epoch.current) setNotice("Device access checked. No private-call capture is kept until you join.");
    } catch {
      if (attempt === epoch.current) setNotice("Device access was denied or unavailable. Check browser permissions, then try again. Nothing is shared; you can decline and keep watching.");
    } finally {
      if (attempt === epoch.current) { working.current = false; setBusy(false); }
    }
  };

  useEffect(() => {
    if (!open || !active) return;
    void refresh();
    const changed = () => { void refresh(); };
    navigator.mediaDevices?.addEventListener?.("devicechange", changed);
    return () => {
      discovery.current++;
      navigator.mediaDevices?.removeEventListener?.("devicechange", changed);
    };
  }, [open, active]);
  useEffect(() => () => { epoch.current++; discovery.current++; }, []);

  return { open, setOpen, devices, camera, setCamera, microphone, setMicrophone, busy, notice, allow, cancel };
}

/** Clone only matching authorised host tracks; own all other capture independently. */
export async function acquirePrivateCallMedia(
  host: MediaStream | null | undefined, camera: string, microphone: string, mode: "audio" | "video" = "video",
): Promise<MediaStream> {
  const matches = (kind: "video" | "audio", selected: string) =>
    host?.getTracks().find(track => track.kind === kind && track.readyState === "live" &&
      (!selected || track.getSettings().deviceId === selected));
  const video = mode === "video" ? matches("video", camera) : undefined;
  const audio = matches("audio", microphone);
  const owned: MediaStreamTrack[] = [];
  try {
    if (video) owned.push(video.clone());
    if (audio) owned.push(audio.clone());
    if ((mode === "video" && !video) || !audio) {
      const captured = await navigator.mediaDevices.getUserMedia({
        video: mode === "audio" || video ? false : camera ? { deviceId: { exact: camera } } : { facingMode: "user" },
        audio: audio ? false : microphone ? { deviceId: { exact: microphone } } : true,
      });
      owned.push(...captured.getTracks());
    }
    return new MediaStream(owned);
  } catch (error) {
    owned.forEach(track => track.stop());
    throw error;
  }
}
