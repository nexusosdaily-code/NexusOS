import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowUpRight, ChevronDown, Command, Home, QrCode, Search, Send, Sparkles, Waves, X } from "lucide-react";
import { navigationGroups } from "./nexus-navigation-catalogue";
import { toggleGuide } from "@/lib/guide-launcher";

const TELEGRAM_URL = "https://t.me/troglodytememe";

type Destination = (typeof navigationGroups)[number]["destinations"][number];

function isCurrent(path: string, href: string) {
  return href === "/" ? path === "/" || path === "/hub" : path === href || path.startsWith(`${href}/`);
}

export default function NexusNavigation() {
  const [path] = useLocation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [mobileSearch, setMobileSearch] = useState(false);
  const mobileInputRef = useRef<HTMLInputElement>(null);
  const desktopInputRef = useRef<HTMLInputElement>(null);
  const exploreRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);

  const filteredGroups = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return navigationGroups
      .map(group => ({
        ...group,
        destinations: group.destinations.filter(item =>
          !term || `${item.label} ${item.purpose} ${group.label}`.toLocaleLowerCase().includes(term),
        ),
      }))
      .filter(group => group.destinations.length > 0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setQuery("");
        setMobileSearch(false);
        exploreRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    setOpen(false);
    setQuery("");
    setMobileSearch(false);
  }, [path]);

  useEffect(() => {
    if (open && mobileSearch) mobileInputRef.current?.focus();
  }, [open, mobileSearch]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
        const mobile = window.matchMedia("(max-width: 639px)").matches;
        setMobileSearch(mobile);
        if (!mobile) desktopInputRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);

  if (path === "/auth") return null;

  return (
    <nav
      ref={navRef}
      aria-label="NexusOS navigation"
      className="relative z-30 border-b border-cyan-900/40 bg-[#101b20] text-[#e7efed]"
    >
      <div className="mx-auto flex min-h-14 max-w-[1500px] items-center gap-3 px-3 py-2 sm:px-6">
        <Link href="/" aria-label="NexusOS home" className="group flex shrink-0 items-center gap-2.5 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300">
          <span className="grid h-8 w-8 place-items-center rounded-lg border border-cyan-300/30 bg-cyan-300/10 text-cyan-200 transition-transform duration-200 group-hover:-rotate-6">
            <Waves className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="hidden sm:block">
            <span className="block text-[13px] font-semibold tracking-[0.1em]">NEXUS<span className="text-cyan-300">OS</span></span>
            <span className="block text-[9px] uppercase tracking-[0.18em] text-slate-400">Your ecosystem</span>
          </span>
        </Link>

        <span className="hidden h-7 w-px bg-white/10 sm:block" aria-hidden="true" />
        <Link
          href="/"
          aria-label="Home"
          aria-current={isCurrent(path, "/") ? "page" : undefined}
          className={`flex min-h-10 shrink-0 items-center gap-2 rounded-md px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${isCurrent(path, "/") ? "bg-cyan-200/10 text-cyan-100" : "text-slate-300 hover:bg-white/5 hover:text-white"}`}
        >
          <Home className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Home</span>
        </Link>

        <div className="ml-auto flex min-w-0 items-center gap-2">
          {mobileSearch && (
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-cyan-200/20 bg-[#0b1418] px-3 py-2 sm:hidden">
              <Search className="h-4 w-4 shrink-0 text-cyan-200" aria-hidden="true" />
              <span className="sr-only">Search destinations</span>
              <input
                ref={mobileInputRef}
                value={query}
                onChange={event => setQuery(event.target.value)}
                onFocus={() => setOpen(true)}
                placeholder="Find a place…"
                className="w-full min-w-0 bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
              />
            </label>
          )}
          <label className="hidden w-[min(34vw,310px)] items-center gap-2 rounded-md border border-white/10 bg-[#0b1418] px-3 py-2 transition-colors focus-within:border-cyan-200/40 sm:flex">
            <Search className="h-4 w-4 shrink-0 text-cyan-200/75" aria-hidden="true" />
            <span className="sr-only">Search destinations</span>
            <input
              ref={desktopInputRef}
              value={query}
              onChange={event => { setQuery(event.target.value); setOpen(true); }}
              onFocus={() => setOpen(true)}
              placeholder="Where do you want to go?"
              className="w-full min-w-0 bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
              aria-controls="nexus-navigation-destinations"
              aria-expanded={open}
            />
            <span aria-hidden="true" className="flex shrink-0 items-center gap-1 text-[10px] text-slate-500"><Command className="h-3 w-3" />K</span>
          </label>
          <button
            type="button"
            aria-label={mobileSearch ? "Close search" : "Search destinations"}
            aria-expanded={mobileSearch}
            onClick={() => {
              setMobileSearch(value => !value);
              setOpen(true);
            }}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-white/10 text-slate-300 transition-colors hover:border-cyan-200/30 hover:bg-cyan-200/5 hover:text-cyan-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 sm:hidden"
          >
            {mobileSearch ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => { setOpen(false); setMobileSearch(false); toggleGuide(); }}
            aria-label="Ask NexusOS"
            title="Ask NexusOS"
            className="flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-md border border-violet-300/25 bg-violet-400/10 px-2.5 text-sm font-medium text-violet-100 transition-colors hover:bg-violet-400/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-300"
            data-testid="button-guide-bot-open"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span className="hidden md:inline">Ask NexusOS</span>
          </button>
          <button
            ref={exploreRef}
            type="button"
            aria-expanded={open}
            aria-controls="nexus-navigation-destinations"
            onClick={() => { setOpen(value => !value); setMobileSearch(false); }}
            className="flex min-h-10 shrink-0 items-center gap-2 rounded-md border border-cyan-200/25 bg-cyan-200/10 px-3 text-sm font-medium text-cyan-100 transition-colors hover:bg-cyan-200/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            <span>Explore</span>
            <ChevronDown className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {open && (
        <div
          id="nexus-navigation-destinations"
          className="border-t border-cyan-900/40 bg-[#101b20]"
        >
          <div className="mx-auto max-h-[min(72dvh,620px)] max-w-[1500px] overflow-y-auto px-3 py-4 sm:px-6">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-cyan-200/80">NexusOS directory</p>
                <p className="mt-1 text-xs text-slate-400">Everyday places first. Specialist tools stay separate.</p>
              </div>
              <button type="button" onClick={() => { setOpen(false); setQuery(""); setMobileSearch(false); exploreRef.current?.focus(); }} aria-label="Close navigation" className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-white/5 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">
                <X className="h-4 w-4" />
              </button>
            </div>
            {filteredGroups.length ? (
              <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {filteredGroups.map(group => (
                  <section key={group.id} aria-labelledby={`nav-group-${group.id}`} className="min-w-0">
                    <h2 id={`nav-group-${group.id}`} className="border-b border-white/10 pb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-200">
                      {group.label}
                    </h2>
                    <p className="mb-2 mt-1.5 text-[11px] text-slate-500">{group.description}</p>
                    <ul className="space-y-1">
                      {group.destinations.map((destination: Destination) => {
                        const Icon = destination.icon;
                        const current = isCurrent(path, destination.href);
                        return (
                          <li key={destination.href}>
                            <Link
                              href={destination.href}
                              onClick={() => { setOpen(false); setQuery(""); setMobileSearch(false); }}
                              aria-current={current ? "page" : undefined}
                              className={`group flex min-h-11 items-start gap-2.5 rounded-md px-2.5 py-2 transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 motion-reduce:transition-none ${current ? "bg-cyan-200/10 text-cyan-100" : "text-slate-300 hover:bg-white/[0.045] hover:text-white"}`}
                            >
                              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${current ? "text-cyan-200" : "text-slate-500 group-hover:text-cyan-200"}`} aria-hidden="true" />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-2 text-[13px] font-medium">
                                  {destination.label}
                                  {current && <span className="rounded-full bg-cyan-200/15 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-cyan-100">You’re here</span>}
                                </span>
                                <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">{destination.purpose}</span>
                              </span>
                              <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-white/10 bg-white/[0.025] px-4 py-6 text-sm text-slate-400">
                No destinations match “{query}”. Try a shorter search.
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
              <span className="flex flex-wrap items-center gap-1">
                <Link href="/workspace/wls-files" onClick={() => { setOpen(false); setQuery(""); setMobileSearch(false); }} className="inline-flex min-h-9 items-center gap-2 rounded-md px-3 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300">
                  <QrCode className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />WLS Files QR
                </Link>
                <button type="button" onClick={() => { setOpen(false); setQuery(""); setMobileSearch(false); toggleGuide(); }} className="inline-flex min-h-9 items-center gap-2 rounded-md px-3 text-xs font-medium text-violet-100 transition-colors hover:bg-violet-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-300">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />Ask NexusOS
                </button>
                <a href={TELEGRAM_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-2 rounded-md px-3 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300">
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />Join Telegram
                </a>
              </span>
              <Link href="/" className="inline-flex min-h-9 items-center gap-2 rounded-md px-3 text-xs font-medium text-cyan-100 transition-colors hover:bg-cyan-200/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">
                <Home className="h-3.5 w-3.5" aria-hidden="true" />Return home
              </Link>
            </div>
          </div>
        </div>
      )}
    </nav>
  );
}
