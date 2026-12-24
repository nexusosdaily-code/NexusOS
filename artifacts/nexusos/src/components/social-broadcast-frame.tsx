import type { ReactNode } from "react";
import { Link } from "wouter";
import { ArrowLeftRight, ArrowUpRight, Download, HardDrive, Radio, Send, Signal } from "lucide-react";

export default function SocialBroadcastFrame({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-[100dvh] bg-[#eeede5] text-[#25332f]" data-testid="social-broadcast-frame">
      <div className="mx-auto max-w-[1120px] px-4 pb-16 pt-5 sm:px-7 lg:px-10">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d7d5ca] pb-4">
          <div className="flex items-center gap-3">
            <Link href="/" className="grid h-9 w-9 place-items-center rounded-xl border border-[#d6d4c9] bg-[#f7f6ef] text-[#68776f] transition hover:text-[#155b50]" aria-label="Back home" data-testid="link-home">
              <ArrowLeftRight className="h-4 w-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[#4f8e72]" />
                <span className="text-[10px] font-bold uppercase tracking-[.22em] text-[#587469]">NexusOS · Wave network</span>
              </div>
              <h1 className="mt-0.5 font-[var(--font-display)] text-xl font-semibold tracking-tight text-[#273a34] sm:text-2xl">Social Broadcast</h1>
            </div>
          </div>
          <nav className="flex flex-wrap items-center gap-2" aria-label="Related">
            <Link href="/workspace/transmission?p2p=receive" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-[#526b60] transition hover:bg-[#e4e5da] hover:text-[#2f5146]" data-testid="link-receive">
              <Download className="h-3.5 w-3.5" /> Receive files
            </Link>
            <Link href="/streaming?create=private" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#155b50] px-3 py-2 text-xs font-semibold text-[#f4f3e8] transition hover:bg-[#0e493f]" data-testid="link-go-live">
              <Radio className="h-3.5 w-3.5" /> Go Live <ArrowUpRight className="h-3 w-3" />
            </Link>
          </nav>
        </header>

        <section className="relative mt-6 overflow-hidden rounded-[26px] border border-[#ced6c8] bg-[#dae3d4] p-5 sm:p-8">
          <div aria-hidden className="pointer-events-none absolute -right-16 -top-28 h-[340px] w-[340px] rounded-full border border-[#92aa98]/40" />
          <div aria-hidden className="pointer-events-none absolute right-10 top-6 h-[120px] w-[120px] rounded-full border border-[#92aa98]/35" />
          <div className="relative">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#8fad9a]/50 bg-[#edf1e7]/70 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[.15em] text-[#4e7464]">
              <Signal className="h-3 w-3" /> Direct NexusOS sharing
            </div>
            <h2 className="mt-5 max-w-3xl font-[var(--font-display)] text-3xl font-semibold leading-[1.04] tracking-[-.04em] text-[#244038] sm:text-5xl">
              Saving keeps it yours.<br /><span className="text-[#54806b]">Sending is a choice.</span>
            </h2>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-[#b9cbbb]/70 bg-[#f4f4ea]/70 p-4">
                <div className="flex items-center gap-2 text-[#54786a]"><HardDrive className="h-4 w-4" /><span className="text-[10px] font-semibold uppercase tracking-[.12em]">Save</span></div>
                <p className="mt-2 text-sm leading-relaxed text-[#4f6358]">Uploads are private drafts. Saving does not offer the file to anyone.</p>
              </div>
              <div className="rounded-2xl border border-[#e2c89d] bg-[#f7eedc]/80 p-4">
                <div className="flex items-center gap-2 text-[#86622c]"><Send className="h-4 w-4" /><span className="text-[10px] font-semibold uppercase tracking-[.12em]">Send</span></div>
                <p className="mt-2 text-sm leading-relaxed text-[#6e5a3a]">Offer a file to one wave address or to eligible online peers. Each recipient chooses whether to accept.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-[#d6d3c8] bg-[#f8f7f1] p-4 sm:p-6" aria-label="Share controls">
          {children}
        </section>
      </div>
    </main>
  );
}
