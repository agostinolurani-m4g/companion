"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Icon, { type IconName } from "@/components/v2/ui/Icon";
import { activeNavId, mobileBarLinks, V2_NAV_LINKS } from "@/lib/v2-nav";
import { useV2Theme, V2ThemeProvider } from "@/components/v2/ui/theme";
import V2NotificationBell, { useUnreadNotifications } from "@/components/v2/V2Notifications";
import V2AccountMenu from "@/components/v2/V2AccountMenu";
import V2MoreSheet from "@/components/v2/V2MoreSheet";
import V2CheckinBanner from "@/components/v2/V2CheckinBanner";
import V2Onboarding from "@/components/v2/V2Onboarding";
import { keepAppOffline } from "@/lib/offline/app-shell";

function ThemeToggle() {
  const { theme: stored, toggle } = useV2Theme();
  // La nav sta in un Suspense e può idratarsi dopo che il provider ha già letto il tema salvato:
  // fino al mount si mostra la variante resa dal server (scuro), altrimenti l'idratazione fallisce.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const theme = mounted ? stored : "dark";
  return (
    <button
      type="button"
      onClick={toggle}
      className="ui-icon-btn mb-1 text-[color:var(--hmr-faint)] hover:text-[color:var(--hmr-text)]"
      title={theme === "dark" ? "Tema chiaro" : "Tema scuro"}
      aria-label={theme === "dark" ? "Passa al tema chiaro" : "Passa al tema scuro"}
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} size={19} />
    </button>
  );
}

function ThemedRoot({ children }: { children: React.ReactNode }) {
  const { theme } = useV2Theme();
  // Allinea la barra di stato del browser al tema scelto nell'app (non a quello di sistema).
  useEffect(() => {
    const color = theme === "light" ? "#e7e4de" : "#131619";
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", color));
  }, [theme]);
  return <div className={`v2-theme ${theme === "light" ? "v2-light" : ""} flex h-[100dvh] min-h-0 print:block print:h-auto`}>{children}</div>;
}

type Props = {
  children: React.ReactNode;
  username?: string;
  isAdmin?: boolean;
};

export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <span
      className="grid place-items-center rounded-[6px] bg-[color:var(--hmr-accent)] text-[color:var(--hmr-accent-ink)]"
      style={{ width: size, height: size }}
    >
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M2 20 9.2 7.6a1 1 0 0 1 1.7 0l3 5.1 1.6-2.6a1 1 0 0 1 1.7 0L22 20H2Z" />
      </svg>
    </span>
  );
}

function RailLink({ href, label, icon, active, demo }: { href: string; label: string; icon: IconName; active: boolean; demo?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`relative flex w-full flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors ${
        active ? "text-[color:var(--hmr-text)]" : "text-[color:var(--hmr-faint)] hover:text-[color:var(--hmr-text)]"
      }`}
    >
      {active ? <span className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-[color:var(--hmr-accent)]" aria-hidden /> : null}
      <span className="relative">
        <Icon name={icon} size={20} strokeWidth={active ? 2 : 1.7} />
        {demo ? (
          <span className="absolute -right-5 -top-1.5 rounded-full bg-[color:var(--hmr-accent)] px-1 text-[8px] font-bold uppercase leading-3 text-[color:var(--hmr-accent-ink)]">
            Demo
          </span>
        ) : null}
      </span>
      {label}
    </Link>
  );
}

/** Pulsante SOS sempre raggiungibile: nella rail (desktop) e nella barra in basso (mobile), senza coprire la mappa. */
function SosLink({ variant }: { variant: "rail" | "tab" }) {
  return (
    <Link
      href="/v2/sos"
      prefetch
      aria-label="SOS emergenza"
      title="SOS emergenza"
      className={
        variant === "rail"
          ? "mb-2 grid h-11 w-12 place-items-center rounded-lg bg-[#c62828] text-[13px] font-extrabold tracking-wide text-white hover:bg-[#b71c1c]"
          : "my-auto mr-1.5 ml-1 grid h-11 min-w-[48px] shrink-0 place-items-center rounded-lg bg-[#c62828] px-2 text-[13px] font-extrabold tracking-wide text-white active:bg-[#b71c1c]"
      }
    >
      SOS
    </Link>
  );
}

function ShellNav({ username, isAdmin }: { username?: string; isAdmin: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const active = activeNavId(pathname, searchParams.get("mode"));
  const profileHref = username ? `/v2/u/${encodeURIComponent(username)}` : "/v2/me";
  const initial = (username ?? "?").slice(0, 1).toUpperCase();
  const unread = useUnreadNotifications();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = !mobileBarLinks().some((l) => l.id === active) && active !== null;

  // Cambio pagina: chiude lo sheet "Altro".
  useEffect(() => setMoreOpen(false), [pathname]);

  // Online: prefetch della pagina SOS e del suo chunk, così il service worker li tiene per l'uso offline.
  useEffect(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    router.prefetch("/v2/sos");
    router.prefetch("/v2/aiuto");
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    const warm = () => {
      void import("@/components/v2/V2SosLive").catch(() => {});
      void import("@/components/v2/V2HelpNearby").catch(() => {});
    };
    if (idle) idle(warm);
    else setTimeout(warm, 3000);
  }, [router]);

  // Con l'accesso fatto l'app e la pagina aperta si salvano sul telefono; dopo qualche secondo, per non rallentare la mappa.
  useEffect(() => {
    if (!username) return;
    const t = setTimeout(() => keepAppOffline(pathname, username), 3000);
    return () => clearTimeout(t);
  }, [pathname, username]);

  return (
    <>
      <aside className="z-30 hidden h-full w-[76px] shrink-0 flex-col items-center print:!hidden border-r border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] py-3 lg:flex">
        <Link href="/v2/plan" className="mb-3 shrink-0" aria-label="Amaro Explore · home">
          <BrandMark />
        </Link>
        <div className="ui-scroll flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto">
          {V2_NAV_LINKS.map((l) => (
            <RailLink key={l.id} href={l.href} label={l.label} icon={l.icon} active={active === l.id} demo={l.demo} />
          ))}
        </div>
        <div className="mt-2 flex shrink-0 flex-col items-center border-t border-[color:var(--hmr-border)]/60 pt-2">
          <SosLink variant="rail" />
          <V2NotificationBell />
          <ThemeToggle />
          {isAdmin ? <RailLink href="/v2/admin" label="Admin" icon="settings" active={active === "admin"} /> : null}
          <V2AccountMenu initial={initial} username={username} profileHref={profileHref} active={active === "profile"} />
        </div>
      </aside>

      <nav
        className="fixed inset-x-0 bottom-0 z-50 flex print:hidden border-t border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] lg:hidden"
        style={{ paddingBottom: "var(--safe-bottom)", height: "calc(var(--v2-tabbar) + var(--safe-bottom))" }}
        aria-label="Navigazione principale"
      >
        {mobileBarLinks().map((l) => {
          const on = active === l.id;
          return (
            <Link
              key={l.id}
              href={l.href}
              aria-current={on ? "page" : undefined}
              className={`relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium focus-visible:outline-offset-[-3px]! active:bg-[color:var(--hmr-elev)] ${
                on ? "font-semibold text-[color:var(--hmr-text)]" : "text-[color:var(--hmr-muted)]"
              }`}
            >
              <span
                className={`relative grid h-7 w-12 place-items-center rounded-full transition-colors ${
                  on ? "bg-[color:var(--hmr-accent-dim)] text-[color:var(--hmr-accent)]" : ""
                }`}
              >
                <Icon name={l.icon} size={22} strokeWidth={on ? 2 : 1.7} />
              </span>
              <span className="max-w-full truncate px-0.5">{l.short ?? l.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          className={`relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium focus-visible:outline-offset-[-3px]! active:bg-[color:var(--hmr-elev)] ${
            moreActive ? "font-semibold text-[color:var(--hmr-text)]" : "text-[color:var(--hmr-muted)]"
          }`}
        >
          <span
            className={`relative grid h-7 w-12 place-items-center rounded-full transition-colors ${
              moreActive ? "bg-[color:var(--hmr-accent-dim)] text-[color:var(--hmr-accent)]" : ""
            }`}
          >
            <Icon name="grip" size={22} strokeWidth={moreActive ? 2 : 1.7} />
            {unread > 0 ? (
              <span
                className="absolute right-1 top-0 grid h-4 min-w-4 place-items-center rounded-full bg-[color:var(--hmr-danger)] px-1 text-[10px] font-bold text-white"
                aria-label={`${unread} notifiche non lette`}
              >
                {unread > 9 ? "9+" : unread}
              </span>
            ) : null}
          </span>
          <span className="max-w-full truncate px-0.5">Altro</span>
        </button>
        <SosLink variant="tab" />
      </nav>
      <V2MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)} profileHref={profileHref} isAdmin={isAdmin} unread={unread} />
    </>
  );
}

export default function V2Shell({ children, username, isAdmin = false }: Props) {
  return (
    <V2ThemeProvider>
      <ThemedRoot>
        <Suspense fallback={<aside className="hidden w-[76px] shrink-0 lg:block" />}>
          <ShellNav username={username} isAdmin={isAdmin} />
        </Suspense>
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col print:block print:pb-0 pb-[calc(var(--v2-tabbar)+var(--safe-bottom))] lg:pb-0">
          <div className="empty:hidden shrink-0 print:hidden px-2 pt-[max(0.5rem,var(--safe-top))] lg:px-3 lg:pt-2">
            <V2CheckinBanner />
          </div>
          {children}
        </main>
        {username ? <div className="print:hidden"><V2Onboarding /></div> : null}
      </ThemedRoot>
    </V2ThemeProvider>
  );
}
