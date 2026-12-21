"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Icon, { type IconName } from "@/components/v2/ui/Icon";
import { useV2Theme } from "@/components/v2/ui/theme";
import { moreSheetLinks } from "@/lib/v2-nav";
import { V2NotificationsList } from "@/components/v2/V2Notifications";
import { useLogout } from "@/components/v2/V2AccountMenu";

type Props = {
  open: boolean;
  onClose: () => void;
  profileHref: string;
  isAdmin: boolean;
  unread: number;
};

const rowCls =
  "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] text-[color:var(--hmr-text)] active:bg-[color:var(--hmr-elev)]";

export function DemoBadge() {
  return (
    <span className="rounded-full bg-[color:var(--hmr-accent-dim)] px-1.5 py-px text-[11px] font-bold uppercase tracking-wide text-[color:var(--hmr-accent)]">
      Demo
    </span>
  );
}

/** Bottom sheet "Altro" della barra mobile: hub, profilo, notifiche, sezioni secondarie, tema, admin, esci. */
export default function V2MoreSheet({ open, onClose, profileHref, isAdmin, unread }: Props) {
  const { theme, toggle } = useV2Theme();
  const [showNotes, setShowNotes] = useState(false);
  const [logout, logoutDialog] = useLogout();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    panelRef.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && panelRef.current) {
        const f = Array.from(panelRef.current.querySelectorAll<HTMLElement>("a[href],button:not([disabled])"));
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return logoutDialog;

  const link = (href: string, label: string, icon: IconName, extra?: React.ReactNode) => (
    <Link key={href} href={href} className={rowCls} onClick={onClose}>
      <Icon name={icon} size={21} />
      <span className="flex-1">{label}</span>
      {extra}
    </Link>
  );

  return (
    <>
      <div className="fixed inset-0 z-[60] lg:hidden" role="presentation">
        <div className="absolute inset-0 bg-black/55" onPointerDown={onClose} aria-hidden />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label="Altro"
          className="absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] px-2 pt-2"
          style={{ paddingBottom: "calc(var(--safe-bottom) + 12px)" }}
        >
          <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-[color:var(--hmr-border)]" aria-hidden />
          <div className="flex items-center justify-between px-3 pb-1">
            <p className="text-[13px] font-semibold text-[color:var(--hmr-muted)]">Altro</p>
            <button type="button" onClick={onClose} className="ui-icon-btn" aria-label="Chiudi">
              <Icon name="x" size={19} />
            </button>
          </div>

          {link("/v2/me", "Il mio hub", "layers")}
          {link(profileHref, "Profilo", "user")}
          <button type="button" className={rowCls} aria-expanded={showNotes} onClick={() => setShowNotes((v) => !v)}>
            <Icon name="bell" size={21} />
            <span className="flex-1">Notifiche</span>
            {unread > 0 ? (
              <span
                className="grid h-5 min-w-5 place-items-center rounded-full bg-[color:var(--hmr-danger)] px-1 text-[11px] font-bold text-white"
                aria-label={`${unread} non lette`}
              >
                {unread > 9 ? "9+" : unread}
              </span>
            ) : null}
            <Icon name={showNotes ? "chevronUp" : "chevronDown"} size={18} />
          </button>
          {showNotes ? (
            <div className="mx-1 mb-1 max-h-[45dvh] overflow-y-auto overscroll-contain rounded-lg border border-[color:var(--hmr-border)]">
              <V2NotificationsList onNavigate={onClose} />
            </div>
          ) : null}

          <div className="my-1 border-t border-[color:var(--hmr-border)]" />
          {moreSheetLinks().map((l) => link(l.href, l.label, l.icon, l.demo ? <DemoBadge /> : null))}
          {link("/v2/professionisti", "Professionisti", "star")}

          <div className="my-1 border-t border-[color:var(--hmr-border)]" />
          <button type="button" className={rowCls} onClick={toggle}>
            <Icon name={theme === "dark" ? "sun" : "moon"} size={21} />
            {theme === "dark" ? "Tema chiaro" : "Tema scuro"}
          </button>
          {isAdmin ? link("/v2/admin", "Admin", "settings") : null}
          <button
            type="button"
            className={`${rowCls} text-[color:var(--hmr-danger)]`}
            onClick={() => {
              onClose();
              void logout();
            }}
          >
            <Icon name="logout" size={21} />
            Esci
          </button>
        </div>
      </div>
      {logoutDialog}
    </>
  );
}
