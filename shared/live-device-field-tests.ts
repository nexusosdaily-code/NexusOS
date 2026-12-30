/**
 * Approved public field-test disclosure, not an evidence store.
 * Keep participant identities, addresses, private evidence links and media out.
 * Audio/video results are participant-confirmed, not independent certification.
 */
export const LIVE_DEVICE_FIELD_TESTS = {
  date: "2026-10-29",
  displayDate: "29 October 2026",
  title: "Passed live video-and-audio call tests",
  result: {
    status: "passed",
    video: "participant-confirmed",
    audio: "participant-confirmed",
    label: "PASS · live video and audio",
    summary: "All four physical-device tests passed with live video and audio, confirmed by the participants. Privately supplied screenshots and recordings support these real-device results—not simulated-browser results or an independent certification. Arrows describe the reported test direction, not separately measured media flow in each direction.",
  },
  tests: [
    {
      setup: "Samsung Chrome → iPhone Chrome",
      network: "Samsung on mobile data; iPhone on Wi-Fi.",
      evidence: "Private video call reported passed. Screenshot and recording samples showed a connected private call with remote video and local preview.",
    },
    {
      setup: "iPhone Chrome → Samsung Chrome",
      network: "iPhone on Wi-Fi; Samsung on mobile data.",
      evidence: "Reverse-direction retest reported passed for broadcast viewing and private video calling. Screenshot and recording samples showed received video and a connected private call.",
    },
    {
      setup: "iPhone → iPad",
      network: "iPad provided a hotspot to the iPhone.",
      evidence: "Private video call reported passed. Screenshot and recording samples showed a connected private call with remote video and local preview. Browser pairing was not independently established for this test.",
    },
    {
      setup: "iPad → iPhone",
      network: "iPad on Wi-Fi; iPhone on mobile data.",
      evidence: "Private video call reported passed. The screenshot showed the completed connected call with remote video and local preview; recording samples showed broadcasting and private-call setup. Browser pairing was not independently established for this test.",
    },
  ],
  limitations: "Live video and audio passed in these tested setups. Front/rear camera switching and the selected network route were not separately established, and these results do not guarantee every browser, carrier or network. Choose Enable call sound if playback requires a tap. Broadcast frame/KB counters do not measure private-call media delivery.",
  history: "Historical note: an earlier iPhone-to-Samsung connection attempt failed; subsequent retests passed with live video and audio. That earlier attempt is not the current test status or evidence of an established recurring fault.",
  privacy: "Private footage, participant images, names, addresses and other personal details are not included in this disclosure. A working call is not proof of operator-inaccessible confidentiality or zero tracking.",
} as const;
