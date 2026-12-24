"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { timeAgoIt } from "@/lib/feed/pure";
import { REPORT_REASON_LABELS, type ReportReason, type ReportTarget } from "@/lib/social-moderation-labels";

type Report = {
  id: string;
  reporter: string;
  reporter_label: string;
  owner_label: string;
  target_type: ReportTarget;
  target_id: string;
  target_owner: string;
  reason: ReportReason;
  note: string;
  snapshot: string;
  status: "open" | "resolved" | "dismissed";
  created_at: number;
  reports_on_target: number;
  action_note: string;
};

const TARGET_LABEL: Record<ReportTarget, string> = { comment: "Commento", group_message: "Messaggio di gruppo", outing: "Gita", user: "Utente" };
const STATUSES = [
  { id: "open", label: "Da gestire" },
  { id: "resolved", label: "Risolte" },
  { id: "dismissed", label: "Archiviate" },
] as const;

/** Coda delle segnalazioni della community (solo admin). */
export default function V2ModerationQueue() {
  const [status, setStatus] = useState<"open" | "resolved" | "dismissed">("open");
  const [items, setItems] = useState<Report[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setItems(null);
    setErr(null);
    try {
      const d = await fetchJson<{ reports: Report[] }>(`/api/v2/moderation/queue?status=${status}`);
      setItems(d.reports);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setItems([]);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (r: Report, action: "resolve" | "dismiss", remove = false) => {
    setBusyId(r.id);
    try {
      await fetchJson("/api/v2/moderation/queue", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: r.id, action, remove }),
      });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-3" aria-label="Segnalazioni della community">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold">Segnalazioni</h2>
        <div className="inline-flex max-w-full overflow-hidden rounded-lg border border-[color:var(--hmr-border)]" role="group" aria-label="Stato">
          {STATUSES.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={status === s.id}
              onClick={() => setStatus(s.id)}
              className={`min-h-[44px] px-3 text-[12.5px] font-medium ${
                status === s.id ? "bg-[color:var(--hmr-accent)] text-[color:var(--hmr-accent-ink)]" : "text-[color:var(--hmr-muted)]"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      {err ? <p role="alert" className="text-[13px] text-[color:var(--hmr-danger)]">{err}</p> : null}
      {items == null ? (
        <div className="animate-pulse space-y-2" aria-hidden>
          <span className="block h-20 rounded-lg bg-[color:var(--hmr-elev)]" />
          <span className="block h-20 rounded-lg bg-[color:var(--hmr-elev)]" />
        </div>
      ) : !items.length ? (
        <p className="ui-card p-4 text-[13px] text-[color:var(--hmr-muted)]">
          {status === "open" ? "Nessuna segnalazione da gestire. Quando qualcuno segnala un commento, un messaggio o una gita, la trovi qui." : "Niente da mostrare."}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((r) => (
            <li key={r.id} className="ui-card space-y-1.5 break-words p-3.5 text-[13px]">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <strong>{TARGET_LABEL[r.target_type]}</strong>
                <span className="rounded-full bg-[color:var(--hmr-elev)] px-2 py-0.5 text-[12px]">{REPORT_REASON_LABELS[r.reason]}</span>
                {r.reports_on_target > 1 ? <span className="text-[12px] text-[color:var(--hmr-danger)]">{r.reports_on_target} segnalazioni</span> : null}
                <span className="ml-auto text-[12px] text-[color:var(--hmr-muted)]">{timeAgoIt(r.created_at)}</span>
              </p>
              {r.snapshot ? <p className="whitespace-pre-line break-words rounded-md bg-[color:var(--hmr-elev)] p-2 text-[12.5px]">{r.snapshot}</p> : null}
              {r.note ? <p className="text-[12.5px] text-[color:var(--hmr-muted)]">Nota: {r.note}</p> : null}
              <p className="text-[12px] text-[color:var(--hmr-muted)]">
                Di{" "}
                {r.target_owner ? (
                  <Link href={`/v2/u/${encodeURIComponent(r.target_owner)}`} className="inline-flex min-h-[44px] items-center underline">
                    {r.owner_label}
                  </Link>
                ) : (
                  "?"
                )}{" "}
                · segnalato da {r.reporter_label}
                {r.target_type === "outing" ? (
                  <>
                    {" "}
                    ·{" "}
                    <Link href={`/v2/gite/${r.target_id}`} className="inline-flex min-h-[44px] items-center underline">
                      apri
                    </Link>
                  </>
                ) : null}
              </p>
              {r.status === "open" ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  {r.target_type === "comment" || r.target_type === "group_message" ? (
                    <button type="button" disabled={busyId === r.id} onClick={() => void act(r, "resolve", true)} className="ui-btn ui-btn-sm ui-btn-primary min-h-[44px]">
                      Rimuovi contenuto
                    </button>
                  ) : null}
                  <button type="button" disabled={busyId === r.id} onClick={() => void act(r, "resolve")} className="ui-btn ui-btn-sm min-h-[44px]">
                    Segna risolta
                  </button>
                  <button type="button" disabled={busyId === r.id} onClick={() => void act(r, "dismiss")} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px]">
                    Archivia
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
