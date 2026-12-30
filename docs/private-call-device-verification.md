# Pre-join private-call device selection

The optional **Choose camera and microphone** disclosure is available after an
invitation and before joining. Opening it enumerates only what the browser
allows; it does not capture media. Hidden labels receive generic names.

**Allow device access to list devices** is a separate, explicit permission
gesture. The accompanying text warns that it briefly activates the camera and
microphone. Tracks are stopped immediately on resolution, including after a
decline, call termination or unmount. An already-authorised host broadcast with
both live inputs is not recaptured or stopped. Permission preparation never
adds tracks to RTC or sends a join message.

The existing **Join with camera and microphone** gesture remains required.
Selected inputs use exact device IDs, without automatic capture fallback.
When a selected input disappears, the picker clears it and reports the removal;
no replacement opens automatically. Joining again requires an explicit gesture.
Choices remain in component memory only, not browser storage or server data.
The in-call front/rear camera control is unchanged.

Host reuse is per input: matching authorised tracks are cloned; a differently
selected input is acquired independently. Cleanup owns only the clones and new
tracks, never the original broadcast source.

## Local verification

- `npm run test:client -- client/src/components/private-call-devices.test.tsx client/src/components/live-camera-switch-control.test.tsx`
- `npm run test:browser-private-call-devices`
- `npm run test:browser-live-video -- -t 'private|denial and retries|native camera/microphone'`
- `npm run check:types`

The standalone Chromium picker fixture bundles the real component and
application stylesheet, but does not mount the app shell or import auth,
database or wallet code. It supplies synthetic device lists, canvas tracks,
permission failures, an in-memory signaling socket and a fake RTC boundary.
It checks device removal, denied-access retry, exact input constraints,
late-track cleanup, 390px layout and 44px selectors. Its network guards reject
and assert against non-fixture requests and all WebSocket connections.

The component fixtures additionally cover hidden device details, unsupported
listing, default joining, matching and mixed host sources, failed capture
cleanup, and permission completion after decline, call end and unmount.
The existing native Chromium call tests separately cover real RTC isolation,
join consent, native permission denial and media cleanup.

For a visual-only fixture:
`node_modules/.bin/node scripts/test-browser-private-call-devices.mjs --serve`
serves port 5175; `/?preview` opens a synthetic invitation and the picker.
This does not bypass authentication in the application.

These checks are not physical USB/headset hot-plug, Safari, iOS or Android
evidence. Real hardware selection and simultaneous two-way calling still
require independent device checks; earlier one-way broadcast results do not
verify this new picker.

## Integration with microphone-only calls

The picker also feeds the explicit **Join with microphone only** action.
That path ignores any camera selection, requests `video: false`, and clones only
a matching host microphone. It preserves the microphone-only signaling mode,
retry wording, receive-video negotiation and hidden local camera controls.
**Allow microphone access to list microphones** prepares microphone permission
without requesting camera access. Both Join buttons remain disabled while a
permission preparation request is pending. Local component checks cover selected
microphone constraints, permission denial and retry, and host camera isolation.
