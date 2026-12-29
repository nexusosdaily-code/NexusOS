/** Read the decoder belonging to the actual component's remote video track.
 * Hidden videos may stop painting, so playback-quality paint counts alone are
 * not a portable measure of ongoing RTC decoding.
 */
export async function callEvidence(peers: RTCPeerConnection[]) {
  const video = document.querySelector<HTMLVideoElement>('[data-testid="private-call-remote"]');
  const stream = video?.srcObject;
  if (!(stream instanceof MediaStream)) throw new Error("Remote call has no native stream");
  const track = stream.getVideoTracks()[0];
  const peer = peers.find(peer => peer.getReceivers().some(receiver => receiver.track === track));
  if (!peer) throw new Error("Displayed remote track has no native receiving peer");
  let decoded = 0;
  const stats = await peer.getStats(track);
  stats.forEach(report => {
    if (report.type === "inbound-rtp" && (report.kind === "video" || report.mediaType === "video"))
      decoded += report.framesDecoded ?? 0;
  });
  return {
    decoded, time: video!.currentTime, width: video!.videoWidth, paused: video!.paused,
    muted: video!.muted, connection: peer.connectionState,
  };
}
