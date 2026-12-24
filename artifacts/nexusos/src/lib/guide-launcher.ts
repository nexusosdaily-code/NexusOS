// The NexusOS Guide is opened from the top navigation instead of a floating
// button, so it never covers page controls on phones.
export const GUIDE_TOGGLE_EVENT = "nexus:guide-toggle";

export function toggleGuide() {
  window.dispatchEvent(new Event(GUIDE_TOGGLE_EVENT));
}
