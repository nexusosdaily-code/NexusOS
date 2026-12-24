import { ArrowDown, ArrowRight, Bluetooth, FileText, LockKeyhole, Smartphone } from "lucide-react";
import { Link } from "wouter";
import { usePageMeta } from "@/hooks/use-page-meta";
import { WLS_NEARBY_RECEIPTS_PATH, WLS_OFFLINE_DEVICE_LINK, WLS_OFFLINE_RECEIPTS_LINK } from "@shared/wls-offline-links";

const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#315f46]";
const primary = `${action} bg-[#315f46] text-white hover:bg-[#244c37]`;
const secondary = `${action} border border-[#a8bfae] bg-[#f9fbf7] text-[#274837] hover:bg-[#e3eee2]`;
const panel = "min-w-0 rounded-2xl border border-[#cbd9cd] bg-[#f9fbf7] p-5 sm:p-6";

export default function P2PTerminalPage() {
  usePageMeta({
    title: "Bluetooth & Offline Sharing — NexusOS",
    description: "Bluetooth development, older-Android expansion and native BLE testing are stopped. Retained evidence, online WLS sharing and offline proof verification.",
  });

  return (
    <main className="min-h-[100dvh] bg-[#edf3eb] px-4 pb-20 pt-6 text-[#203b30] sm:px-7 sm:pt-10">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="rounded-2xl border border-[#b9cfbd] bg-[#e3eee2] p-6 sm:p-9">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#315f46]">
            <Bluetooth aria-hidden="true" size={19} className="shrink-0" />
            NexusOS · WLS nearby sharing
          </div>
          <h1 className="mt-4 max-w-2xl text-3xl font-semibold tracking-tight sm:text-5xl">Bluetooth &amp; Offline Sharing</h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-[#375646]">
            The native pilot is designed to send files directly between a Samsung Galaxy and an iPad, then save a private receipt when either participant reconnects. This website does not discover devices, pair them, or transfer files over Bluetooth.
          </p>
          <p className="mt-4 inline-block rounded-md bg-[#fcf1d8] px-3 py-1.5 text-sm font-semibold text-[#6b481d]" data-testid="status-offline-pilot">
            Bluetooth stopped · No public download
          </p>
          <p className="mt-4 text-sm leading-relaxed text-[#375646]" data-testid="bluetooth-stopped">
            Further Bluetooth development, Android legacy expansion and native BLE testing are stopped unless the founder explicitly restarts them.
            Existing code and historical evidence are preserved. No successful physical BLE delivery is claimed.
            Working online sharing and offline proof verification remain available within their existing access and release boundaries.
          </p>
          <nav aria-label="Offline sharing guide" className="mt-5 grid gap-3 sm:flex sm:flex-wrap">
            <a href="#pilot-setup" className={primary} data-testid="link-pilot-setup">
              Retained pilot guidance <ArrowDown aria-hidden="true" size={16} className="shrink-0" />
            </a>
            <a href="#private-receipts" className={secondary} data-testid="link-private-receipts-guide">
              Find private receipts <ArrowDown aria-hidden="true" size={16} className="shrink-0" />
            </a>
          </nav>
        </header>

        <section aria-labelledby="offline-phases" className="space-y-3">
          <h2 id="offline-phases" className="text-xl font-semibold">Retained offline design — not physical delivery evidence</h2>
          <ol className="grid gap-3 md:grid-cols-2">
            <li className={panel}>
              <h3 className="flex items-center gap-2 text-base font-semibold"><Bluetooth aria-hidden="true" size={18} className="shrink-0" /> 1. Transfer and verify offline</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#455f50]">
                The apps use Bluetooth Low Energy only, with no Wi-Fi, cellular, or relay fallback. The recipient checks the received bytes against the sender’s SHA-256 digest before acknowledging. Save or export the verified file before closing the app.
              </p>
            </li>
            <li className={panel}>
              <h3 className="flex items-center gap-2 text-base font-semibold"><LockKeyhole aria-hidden="true" size={18} className="shrink-0" /> 2. Reconnect to record the receipt</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#455f50]">
                When either participant reconnects and syncs, the server checks both participants’ signed evidence and saves one private receipt for the transfer. Retrying the same accepted evidence does not create a second receipt. The file is not uploaded or sent again.
              </p>
            </li>
          </ol>
        </section>

        <section id="pilot-setup" aria-labelledby="pilot-setup-title" className={`${panel} scroll-mt-24`}>
          <h2 id="pilot-setup-title" className="flex items-center gap-2 text-xl font-semibold"><Smartphone aria-hidden="true" size={20} className="shrink-0" /> Historical pilot setup — stopped</h2>
          <p className="mt-3 text-sm font-semibold text-[#6b481d]">
            Retained for reference only. These instructions and installed-app links do not authorise new installation, activation, compatibility work or native testing.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-[#455f50]">
            The pilot targets a <strong>Samsung Galaxy on Android 12 or later</strong> and an <strong>iPad with CoreBluetooth peripheral support and a Secure Enclave</strong>. The Galaxy always scans and connects; the iPad always advertises. Either can send the file.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-[#455f50]">
            Unavailable in browsers and Expo Go. iPhones, older Galaxy versions, other models, and reversed Bluetooth roles are outside this pilot. There is no App Store or Play Store release.
          </p>
          <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-relaxed text-[#455f50]">
            <li><strong>Prepare a test service.</strong> Use a dedicated HTTPS NexusOS development service with a disposable PostgreSQL database and two test accounts with distinct registered wave addresses. The project runbook, <code className="break-words">docs/wls-offline-pilot.md</code>, covers the schema setup and development-only <code>WLS_OFFLINE_PILOT=1</code> opt-in. The normal service does not enable this pilot.</li>
            <li><strong>Build, install, and launch.</strong> Use the <code className="break-words">artifacts/nexusos-offline</code> project. Set <code className="break-words">EXPO_PUBLIC_DOMAIN</code> to the test service hostname at build time. Install the custom native build with Android SDK/Gradle and USB debugging or trusted sideloading on the Galaxy, and Mac/Xcode, Apple Development signing, device provisioning, and Developer Mode on the iPad. Open <strong>NexusOS Offline Sharing</strong> from the device launcher. For a disconnected launch, use a signed internal build with JavaScript bundled in the app; a Metro preview needs a connection.</li>
            <li><strong>Enroll both devices while online.</strong> In <strong>Device</strong>, use <strong>Start online enrolment</strong>, open NexusOS approval in the browser, and approve with the code shown in the app. Return to <strong>Finish sign-in</strong>. Compare the exact wave addresses and device IDs in person, then use <strong>Prepare peer</strong> on both devices.</li>
            <li><strong>Run the nearby test.</strong> Allow Nearby devices on Galaxy and Bluetooth on iPad. In system settings, turn off Wi-Fi and mobile data on both devices; leave Bluetooth on. Keep both apps in the foreground and start with the iPad, in either file direction. Use non-sensitive files up to <strong>64 KiB</strong>. Approve, accept, and acknowledge in the app; compare the exported file with the original independently.</li>
          </ol>
          <a href={WLS_OFFLINE_DEVICE_LINK} className={`${primary} mt-4`} data-testid="link-native-offline-device">
            Open Device in installed pilot <ArrowRight aria-hidden="true" size={16} className="shrink-0" />
          </a>
          <p className="mt-2 text-sm text-[#455f50]">If the link does not open, use the installed app’s Device tab. There is no browser or upload fallback.</p>
          <div className="mt-5 rounded-xl border border-[#cadbcb] bg-[#edf3eb] p-4" data-testid="text-pilot-verification">
            <h3 className="text-sm font-semibold">What was actually verified</h3>
            <p className="mt-1 text-sm leading-relaxed text-[#455f50]">
              Workspace tests moved 65,536 bytes in both directions over an in-memory test channel and exercised private receipt sync with a disposable database. No physical Galaxy or iPad model or OS version was verified. Bluetooth transfer with Wi-Fi and mobile data off, independent on-device byte comparison, offline relaunch, and receipt sync from physical devices remain unverified.
            </p>
          </div>
        </section>

        <section id="private-receipts" aria-labelledby="private-receipts-title" className={`${panel} scroll-mt-24`}>
          <h2 id="private-receipts-title" className="flex items-center gap-2 text-xl font-semibold"><FileText aria-hidden="true" size={20} className="shrink-0" /> Private offline receipts</h2>
          <p className="mt-3 text-sm leading-relaxed text-[#455f50]">
            The sender and recipient can open the same saved receipt in the installed pilot, signed in to the account that took part. If this link cannot open the app, launch it from your device and select <strong>Receipts</strong>. Use <strong>Check and sync receipts</strong> while connected. If prompted, go to <strong>Device → Sign in to sync only</strong>, then return to <strong>Receipts</strong>.
          </p>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="font-semibold">Verified on this device</dt><dd className="text-[#455f50]">The recipient’s byte check passed. This is not a server receipt.</dd></div>
            <div><dt className="font-semibold">Waiting to sync</dt><dd className="text-[#455f50]">Signed evidence is queued. The file is not part of the queue.</dd></div>
            <div><dt className="font-semibold">Private receipt saved</dt><dd className="text-[#455f50]">The server accepted the evidence and recorded the receipt.</dd></div>
            <div><dt className="font-semibold">Needs review</dt><dd className="text-[#455f50]">The app flagged evidence rather than confirming a receipt. This does not undo a local byte check.</dd></div>
          </dl>
          <p className="mt-4 text-sm leading-relaxed text-[#455f50]">
            Sync does not create a public Explorer block. In WLS Files, either participant can open the saved receipt and separately choose to include a blinded record. This guide does not request or display private records.
          </p>
          <a href={WLS_OFFLINE_RECEIPTS_LINK} className={`${secondary} mt-4`} data-testid="link-native-offline-receipts">
            Open Receipts in installed pilot <ArrowRight aria-hidden="true" size={16} className="shrink-0" />
          </a>
          <a href={WLS_NEARBY_RECEIPTS_PATH} className={`${secondary} mt-4 sm:ml-3`}>Find nearby receipts in WLS Files</a>
        </section>

        <section className={panel} aria-labelledby="offline-verifier-setup">
          <h2 id="offline-verifier-setup" className="text-xl font-semibold">Prepare WLS Verifier while connected</h2>
          <p className="mt-2 text-sm leading-relaxed text-[#455f50]">
            Open WLS Verifier on the browser you will use offline and choose <strong>Prepare offline</strong>. Wait for <strong>Ready offline</strong>. After optional inclusion, open the exact block in Explorer and save its signed proof and public block reference. A prepared Verifier can compare those files without a new transfer or a live history or revocation check.
          </p>
          <a href="/wls-verifier/" className={`${secondary} mt-4`}>Open WLS Verifier</a>
        </section>

        <nav aria-label="Related tools" className={`${panel} grid gap-3 sm:flex sm:flex-wrap`}>
          <Link href="/development-record#disclosure-roadmap-overview" className={secondary}>WLS source and trust roadmap</Link>
          <Link href="/p2p-sync-simulator" className={secondary} data-testid="link-p2p-sync-simulator">P2P Sync Simulator</Link>
          <Link href="/workspace/wls-files" className={secondary} data-testid="link-online-wls-files">WLS Files (online)</Link>
          <p className="basis-full text-sm text-[#455f50]">The simulator runs Alpha/Beta in the browser. It does not transfer files or create receipts.</p>
        </nav>
      </div>
    </main>
  );
}
