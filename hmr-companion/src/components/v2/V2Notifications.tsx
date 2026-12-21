"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import { timeAgoIt } from "@/lib/feed/pure";
import { groupByDay } from "@/lib/social-pure";

export type NotificationDto = {
  id: string;
  kind: "segment_pr" | "segment_crown" | "segment_crown_lost" | "kudos" | "comment" | "mention" | "report_confirmed" | "report_resolved" | "group_invite" | "sos" | "sos_ack" | "checkin_due" | "checkin_overdue" | "certification_approved" | "certification_rejected" | "group_mention" | "group_join_request" | "group_join_approved" | "group_role";
  title: string;
  body: string;
  href: string | null;
  created_at: number;
  read_at: number | null;
};

const POLL_MS = 120_000;
const EVENT = "hmr:notifications";

async function fetchNotifications(): Promise<{ notifications: NotificationDto[]; unread: number } | null> {
  try {
    const r = await fetch("/api/v2/notifications", { cache: "no-store" });
    return r.ok ? ((await r.json()) as { notifications: NotificationDto[]; unread: number }) : null;
  } catch {
    return null;
  }
}

/** Conteggio non lette (badge), aggiornato ogni 2 minuti e quando la campanella le segna lette. */
export function useUnreadNotifications(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void fetchNotifications().then((d) => {
        if (alive && d) setN(d.unread);
      });
    load();
    const id = window.setInterval(load, POLL_MS);
    const onEvt = (e: Event) => setN((e as CustomEvent<number>).detail);
    window.addEventListener(EVENT, onEvt);
    return () => {
      alive = false;
      window.clearInterval(id);
      window.removeEventListener(EVENT, onEvt);
    };
  }, []);
  return n;
}

const KIND_ICON: Record<NotificationDto["kind"], string> = {
  segment_pr: "⏱",
  segment_crown: "👑",
  segment_crown_lost: "⚔",
  kudos: "👏",
  comment: "💬",
  mention: "@",
  report_confirmed: "✔",
  report_resolved: "✅",
  group_invite: "👥",
  sos: "🆘",
  sos_ack: "🤝",
  checkin_due: "⏰",
  checkin_overdue: "⚠",
  certification_approved: "🎖",
  certification_rejected: "✖",
  group_mention: "@",
  group_join_request: "🙋",
  group_join_approved: "👥",
  group_role: "⭐",
};

/** Elenco notifiche raggruppate per giorno (campanella e pagina profilo). Non segna lette da solo. */
export function V2NotificationsList({ onNavigate }: { onNavigate?: () => void }) {
  const [items, setItems] = useState<NotificationDto[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const d = await fetchNotifications();
    setItems(d?.notifications ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (ids?: string[]) => {
    setBusy(true);
    const r = await fetch("/api/v2/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ids ? { ids } : {}),
    }).catch(() => null);
    setBusy(false);
    if (!r?.ok) return;
    const d = (await r.json().catch(() => null)) as { unread?: number } | null;
    const now = Date.now();
    setItems((cur) => cur?.map((n) => (!ids || ids.includes(n.id) ? { ...n, read_at: n.read_at ?? now } : n)) ?? cur);
    window.dispatchEvent(new CustomEvent(EVENT, { detail: d?.unread ?? 0 }));
  };

  if (items == null) {
    return (
      <div className="animate-pulse space-y-2 p-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className="block h-10 rounded bg-[color:var(--hmr-elev)]" />
        ))}
      </div>
    );
  }
  if (!items.length) {
    return (
      <p className="p-3 text-xs text-[color:var(--hmr-muted)]">
        Nessuna notifica. Qui trovi complimenti, commenti, menzioni e aggiornamenti sulle tue uscite.
      </p>
    );
  }
  const unread = items.filter((n) => !n.read_at).length;
  return (
    <div>
      {unread > 0 ? (
        <div className="flex items-center justify-between border-b border-[color:var(--hmr-border)] px-3 py-1.5">
          <span className="text-[12px] text-[color:var(--hmr-muted)]">{unread} non lette</span>
          <button type="button" disabled={busy} onClick={() => void markRead()} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px]">
            Segna tutte come lette
          </button>
        </div>
      ) : null}
      {groupByDay(items).map((g) => (
        <section key={g.key} aria-label={g.label}>
          <h3 className="bg-[color:var(--hmr-elev)] px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--hmr-muted)]">{g.label}</h3>
          <ul className="divide-y divide-[color:var(--hmr-border)]">
            {g.items.map((n) => {
              const inner = (
                <div className={`flex min-h-[44px] gap-2.5 px-3 py-2.5 ${n.read_at ? "" : "bg-[color:var(--hmr-accent-dim)]"}`}>
                  <span className="w-5 text-center text-base leading-5" aria-hidden>
                    {KIND_ICON[n.kind] ?? "•"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[12.5px] leading-snug ${n.read_at ? "" : "font-semibold"}`}>{n.title}</span>
                    {n.body ? <span className="block truncate text-[12px] text-[color:var(--hmr-muted)]">{n.body}</span> : null}
                    <span className="block text-[11px] text-[color:var(--hmr-faint)]">{timeAgoIt(n.created_at)}</span>
                  </span>
                  {!n.read_at ? <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[color:var(--hmr-accent)]" aria-label="Non letta" /> : null}
                </div>
              );
              return (
                <li key={n.id}>
                  {n.href ? (
                    <Link
                      href={n.href}
                      onClick={() => {
                        if (!n.read_at) void markRead([n.id]);
                        onNavigate?.();
                      }}
                      className="block hover:bg-[color:var(--hmr-elev)] active:bg-[color:var(--hmr-elev)]"
                    >
                      {inner}
                    </Link>
                  ) : (
                    <button type="button" className="block w-full text-left" onClick={() => !n.read_at && void markRead([n.id])}>
                      {inner}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Campanella nella barra laterale (desktop): badge + pannello. */
export default function V2NotificationBell() {
  const unread = useUnreadNotifications();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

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

  return (
    <div ref={boxRef} className="relative mb-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="ui-icon-btn relative text-[color:var(--hmr-faint)] hover:text-[color:var(--hmr-text)]"
        aria-label={unread ? `Notifiche, ${unread} non lette` : "Notifiche"}
        aria-expanded={open}
        title="Notifiche"
      >
        <Icon name="bell" size={19} />
        {unread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[color:var(--hmr-danger)] px-1 text-[10px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="absolute bottom-0 left-full z-50 ml-2 max-h-[70dvh] w-80 overflow-y-auto rounded-xl border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] shadow-xl">
          <p className="border-b border-[color:var(--hmr-border)] px-3 py-2 text-[12.5px] font-semibold">Notifiche</p>
          <V2NotificationsList onNavigate={() => setOpen(false)} />
        </div>
      ) : null}
    </div>
  );
}
