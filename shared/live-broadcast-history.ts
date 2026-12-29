/**
 * Approved public broadcast summaries only, not private evidence.
 * Keep these earlier broadcast results separate from the later call-test record:
 * later participant-confirmed call audio does not establish earlier Safari audio.
 */
export const LIVE_BROADCAST_HISTORY = {
  date: "2026-10-28",
  displayDate: "28 October 2026",
  title: "Confirmed on 28 October 2026",
  sameWifi: "The user confirmed an iPhone broadcaster using Chrome and a Samsung receiver using Chrome, both on the same Wi-Fi. The receiver got actual live video and heard both the broadcaster’s voice and TV sound. This confirms that specific direction and setup only.",
  safari: "The user also confirmed live broadcasting from iPhone Safari to iPad Safari. Audio and front/rear camera switching were not separately reported for that earlier Safari-to-Safari broadcast test.",
  crossNetwork: "On 29 October 2026, physical-device tests passed with live video and audio, confirmed by the participants: Samsung/iPhone in both reported directions across mobile data and Wi-Fi, plus iPhone/iPad setups. See the dated passed-test summary below.",
  compatibility: "Safari-to-Safari worked in the reported iPhone-to-iPad broadcast test. The newer private-call tests passed with live video and audio in their listed setups. These passes do not establish every browser or network combination.",
} as const;
