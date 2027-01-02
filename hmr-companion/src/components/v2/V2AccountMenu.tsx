"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Icon, { type IconName } from "@/components/v2/ui/Icon";
import { useConfirm } from "@/components/v2/ui/ConfirmDialog";
import { useV2Theme } from "@/components/v2/ui/theme";
import { forgetSavedAccount } from "@/lib/offline/app-shell";

/** Esce dall'account (POST alla route esistente) e ricarica la home. */
export async function logoutAndRedirect(): Promise<void> {
  try {
    const res = await fetch("/api/auth/logout", { method: "POST" });
    if (res.ok) await forgetSavedAccount();
  } catch {
    /* offline: si prova comunque a tornare alla home */
  }
  window.location.assign("/");
}

/** Conferma + logout, condiviso da menu account (desktop) e sheet "Altro" (mobile). */
export function useLogout(): [() => Promise<void>, React.ReactNode] {
  const [confirm, dialog] = useConfirm();
  const run = async () => {
    const ok = await confirm({ title: "Uscire dall'account?", confirmLabel: "Esci", cancelLabel: "Resta" });
    if (ok) await logoutAndRedirect();
  };
  return [run, dialog];
}

const itemCls =
  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[14px] text-[color:var(--hmr-text)] hover:bg-[color:var(--hmr-elev)] active:bg-[color:var(--hmr-elev)]";

type Props = { initial: string; username?: string; profileHref: string; active: boolean };

/** Menu account sull'avatar della rail desktop. */
export default function V2AccountMenu({ initial, username, profileHref, active }: Props) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const { theme, toggle } = useV2Theme();
  const [logout, logoutDialog] = useLogout();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const link = (href: string, label: string, icon: IconName) => (
    <Link href={href} role="menuitem" className={itemCls} onClick={() => setOpen(false)}>
      <Icon name={icon} size={18} />
      {label}
    </Link>
  );

  return (
    <div ref={boxRef} className="relative mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Menu account"
        title={username ?? "Account"}
        className={`grid h-9 w-9 place-items-center rounded-full border text-[13px] font-semibold ${
          active || open
            ? "border-[color:var(--hmr-accent)] bg-[color:var(--hmr-accent-dim)] text-[color:var(--hmr-accent)]"
            : "border-[color:var(--hmr-border)] text-[color:var(--hmr-text)] hover:border-[color:var(--hmr-faint)]"
        }`}
      >
        {initial}
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Account"
          className="absolute bottom-0 left-full z-50 ml-2 w-56 rounded-xl border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] p-1.5 shadow-xl"
        >
          {username ? <p className="truncate px-3 py-1.5 text-[12px] text-[color:var(--hmr-muted)]">{username}</p> : null}
          {link("/v2/me", "Il mio hub", "layers")}
          {link(profileHref, "Profilo", "user")}
          {link("/v2/professionisti", "Professionisti", "star")}
          <button
            type="button"
            role="menuitem"
            className={itemCls}
            onClick={() => {
              toggle();
              setOpen(false);
            }}
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
            {theme === "dark" ? "Tema chiaro" : "Tema scuro"}
          </button>
          <button
            type="button"
            role="menuitem"
            className={`${itemCls} text-[color:var(--hmr-danger)]`}
            onClick={() => {
              setOpen(false);
              void logout();
            }}
          >
            <Icon name="logout" size={18} />
            Esci
          </button>
        </div>
      ) : null}
      {logoutDialog}
    </div>
  );
}
