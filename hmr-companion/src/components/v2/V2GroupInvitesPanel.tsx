"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { timeAgoIt } from "@/lib/feed/pure";

type Invite = { username: string; invited_by: string; created_at: number };

/** Inviti in attesa di risposta (per gli admin del gruppo), con possibilità di annullarli. */
export default function V2GroupInvitesPanel({ groupId, refreshKey }: { groupId: string; refreshKey: number }) {
  const [items, setItems] = useState<Invite[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const base = `/api/v2/groups/${encodeURIComponent(groupId)}/invites`;

  const load = useCallback(async () => {
    try {
      const d = await fetchJson<{ invites: Invite[] }>(base);
      setItems(d.invites);
    } catch {
      setItems([]);
    }
  }, [base]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const cancel = async (u: string) => {
    setErr(null);
    try {
      await fetchJson(`${base}?username=${encodeURIComponent(u)}`, { method: "DELETE" });
      setItems((cur) => cur?.filter((i) => i.username !== u) ?? cur);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  if (!items?.length) return null;
  return (
    <section className="mb-4" aria-label="Inviti in attesa">
      <h3 className="ui-eyebrow mb-2">Inviti in attesa · {items.length}</h3>
      <ul className="space-y-1.5">
        {items.map((i) => (
          <li key={i.username} className="ui-card flex min-h-[44px] items-center gap-2 px-3 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1 truncate">
              @{i.username} <span className="text-[11.5px] text-[color:var(--hmr-muted)]">· invitato {timeAgoIt(i.created_at)}</span>
            </span>
            <button type="button" onClick={() => void cancel(i.username)} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px]">
              Annulla
            </button>
          </li>
        ))}
      </ul>
      {err ? <p className="mt-1 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
    </section>
  );
}
