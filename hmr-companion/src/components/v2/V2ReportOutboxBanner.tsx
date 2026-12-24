"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { REPORT_KIND_LABELS, type FieldReportKind } from "@/lib/field-reports";
import {
  discardOutboxEntry,
  getOutboxSnapshot,
  pendingCount,
  startOutboxAutoFlush,
  subscribeOutbox,
  type OutboxEntry,
} from "@/lib/report-outbox";

/* File separato da V2ReportSheet: la mappa lo monta subito senza caricare tutto lo sheet (lazy). */

const EMPTY: OutboxEntry[] = [];

export function useReportOutbox(): OutboxEntry[] {
  return useSyncExternalStore(subscribeOutbox, getOutboxSnapshot, () => EMPTY);
}

/**
 * Banner "N segnalazioni in attesa di invio". Montalo una volta (es. nella mappa):
 * avvia anche il reinvio automatico all'evento `online` e all'apertura.
 */
export function V2ReportOutboxBanner({ onSynced }: { onSynced?: () => void }) {
  const entries = useReportOutbox();
  const cb = useRef(onSynced);
  useEffect(() => {
    cb.current = onSynced;
  }, [onSynced]);
  useEffect(() => startOutboxAutoFlush(() => cb.current?.()), []);
  const waiting = pendingCount(entries);
  const failed = entries.filter((e) => e.failed);
  if (!waiting && !failed.length) return null;
  return (
    <div
      role="status"
      className="pointer-events-auto fixed left-3 right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-40 mx-auto max-w-md rounded-xl border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] px-3 py-2 text-[13px] shadow-lg"
    >
      {waiting ? (
        <p>
          <span aria-hidden>⏳ </span>
          {waiting === 1 ? "1 segnalazione in attesa di invio" : `${waiting} segnalazioni in attesa di invio`}
          <span className="text-[color:var(--hmr-muted)]"> · parte appena torni online</span>
        </p>
      ) : null}
      {failed.map((e) => (
        <p key={e.id} className="mt-1 flex items-center justify-between gap-2 text-[color:var(--hmr-danger)]">
          <span>
            Non inviata ({REPORT_KIND_LABELS[e.payload.kind as FieldReportKind] ?? e.payload.kind}): {e.last_error}
          </span>
          <button type="button" onClick={() => void discardOutboxEntry(e.id)} className="min-h-11 px-2 underline">
            Scarta
          </button>
        </p>
      ))}
    </div>
  );
}

export default V2ReportOutboxBanner;
