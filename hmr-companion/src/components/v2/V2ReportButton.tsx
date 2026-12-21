"use client";

import { useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { REPORT_REASON_LABELS, REPORT_REASONS, type ReportReason, type ReportTarget } from "@/lib/social-moderation-labels";

type Props = {
  targetType: ReportTarget;
  targetId: string;
  label?: string;
  className?: string;
};

/** "Segnala" con scelta del motivo, in un piccolo pannello inline. */
export default function V2ReportButton({ targetType, targetId, label = "Segnala", className }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>("offensive");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      await fetchJson("/api/v2/moderation/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target_type: targetType, target_id: targetId, reason, note }),
      });
      setDone(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) return <span className="text-[12px] text-[color:var(--hmr-muted)]">Segnalato, grazie.</span>;
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? "inline-flex min-h-[44px] items-center px-1 text-[12px] text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-danger)] active:text-[color:var(--hmr-danger)]"}
      >
        {label}
      </button>
    );
  }
  return (
    <span className="mt-1 block w-full max-w-sm rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] p-2.5 text-[13px]">
      <span className="block font-semibold">Perché lo segnali?</span>
      <span className="mt-1.5 grid gap-1">
        {REPORT_REASONS.map((r) => (
          <label key={r} className="flex min-h-[44px] items-center gap-2">
            <input type="radio" name={`reason-${targetId}`} checked={reason === r} onChange={() => setReason(r)} />
            {REPORT_REASON_LABELS[r]}
          </label>
        ))}
      </span>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value.slice(0, 500))}
        rows={2}
        placeholder="Dettagli (facoltativo)"
        aria-label="Dettagli della segnalazione"
        className="mt-1.5 w-full rounded-md border border-[color:var(--hmr-border)] bg-transparent px-2 py-1.5 text-[16px]"
      />
      {err ? <span className="mt-1 block text-[13px] text-[color:var(--hmr-danger)]" role="alert">{err}</span> : null}
      <span className="mt-2 flex gap-2">
        <button type="button" disabled={busy} onClick={() => void send()} className="ui-btn ui-btn-primary min-h-[44px]">
          Invia segnalazione
        </button>
        <button type="button" onClick={() => setOpen(false)} className="ui-btn ui-btn-ghost min-h-[44px]">
          Annulla
        </button>
      </span>
    </span>
  );
}
