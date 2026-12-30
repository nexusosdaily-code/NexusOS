// setParameters transactions must be serial for each sender. Keep no SDP,
// account data or media content here; closed peers and ended tracks are ignored.
const queues = new WeakMap<RTCRtpSender, Promise<void>>();

export async function applyVideoBitrateLimit(pc: RTCPeerConnection, kbps: number): Promise<void> {
  if (!Number.isSafeInteger(kbps) || kbps <= 0 || !Number.isSafeInteger(kbps * 1000))
    throw new Error("Invalid video bitrate limit");
  if (pc.connectionState === "closed") return;
  const senders = pc.getSenders().filter(sender => sender.track?.kind === "video" && sender.track.readyState !== "ended");
  const senderBudget = Math.floor(kbps * 1000 / senders.length);
  await Promise.all(senders.map(sender => {
    const pending = (queues.get(sender) ?? Promise.resolve()).catch(() => {}).then(async () => {
      if (pc.connectionState === "closed" || sender.track?.readyState === "ended") return;
      // Always get fresh transaction parameters after earlier updates complete.
      const parameters = sender.getParameters();
      if (!parameters.encodings?.length) throw new Error("Video bitrate control unavailable");
      const active = parameters.encodings.filter(encoding => encoding.active !== false);
      const encodingBudget = Math.floor(senderBudget / Math.max(1, active.length));
      for (const encoding of active) encoding.maxBitrate = encodingBudget;
      await sender.setParameters(parameters);
    });
    queues.set(sender, pending);
    return pending;
  }));
}
