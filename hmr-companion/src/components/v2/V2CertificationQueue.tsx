"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { timeAgoIt } from "@/lib/feed/pure";
import { formatDateIt } from "@/lib/certifications";

type Item = {
  id: string;
  username: string;
  title_label: string;
  issuer: string;
  region: string;
  license_number: string;
  valid_until: string | null;
  created_at: number;
  has_document?: boolean;
};

/** Coda admin delle richieste di verifica titolo. */
export default function V2CertificationQueue() {
  const [pending, setPending] = useState<Item[] | null>(null);
  const [approved, setApproved] = useState<Item[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showApproved, setShowApproved] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await fetchJson<{ pending: Item[]; approved: Item[] }>("/api/v2/certifications/queue");
      setPending(d.pending);
      setApproved(d.approved);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setPending([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (it: Item, action: "approve" | "reject" | "revoke") => {
    if (action === "reject" && !(notes[it.id] ?? "").trim()) return setErr("Scrivi il motivo del rifiuto nella nota");
    if (action === "revoke" && !window.confirm(`Revocare il titolo di ${it.username}?`)) return;
    setBusyId(it.id);
    setErr(null);
    try {
      await fetchJson(`/api/v2/certifications/${it.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: notes[it.id] ?? "" }),
      });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const noteField = (it: Item) => (
    <input
      value={notes[it.id] ?? ""}
      onChange={(e) => setNotes((n) => ({ ...n, [it.id]: e.target.value }))}
      maxLength={300}
      placeholder="Nota (obbligatoria per il rifiuto)"
      aria-label="Nota di verifica"
      autoComplete="off"
      enterKeyHint="done"
      className="min-h-[44px] w-full rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-elev)] px-3 text-[16px]"
    />
  );

  return (
    <section className="space-y-3" aria-label="Verifica titoli">
      <h2 className="text-[15px] font-semibold">Verifica titoli</h2>
      <p className="text-[12.5px] text-[color:var(--hmr-muted)]">Verifica il numero con il collegio regionale / la sezione prima di approvare.</p>
      {err ? <p role="alert" className="text-[13px] text-[color:var(--hmr-danger)]">{err}</p> : null}
      {pending == null ? (
        <span className="block h-20 animate-pulse rounded-lg bg-[color:var(--hmr-elev)]" aria-hidden />
      ) : !pending.length ? (
        <p className="ui-card p-4 text-[13px] text-[color:var(--hmr-muted)]">Nessuna richiesta in verifica.</p>
      ) : (
        <ul className="space-y-2">
          {pending.map((it) => (
            <li key={it.id} className="ui-card space-y-2 break-words p-3.5 text-[13px]">
              <p>
                <strong>{it.title_label}</strong> · {it.username} <span className="text-[12px] text-[color:var(--hmr-muted)]">{timeAgoIt(it.created_at)}</span>
              </p>
              <p className="text-[12.5px] text-[color:var(--hmr-muted)]">
                {it.issuer} ({it.region}) · n. albo <strong className="text-[color:var(--hmr-fg,inherit)]">{it.license_number}</strong>
                {it.valid_until ? ` · scade il ${formatDateIt(it.valid_until)}` : ""}
              </p>
              {it.has_document ? (
                <a href={`/api/v2/certifications/${it.id}/document`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center underline">
                  Vedi il tesserino
                </a>
              ) : (
                <p className="text-[12px] text-[color:var(--hmr-muted)]">Nessun documento allegato.</p>
              )}
              {noteField(it)}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busyId === it.id} onClick={() => void act(it, "approve")} className="ui-btn ui-btn-sm ui-btn-primary min-h-[44px]">
                  Approva
                </button>
                <button type="button" disabled={busyId === it.id} onClick={() => void act(it, "reject")} className="ui-btn ui-btn-sm min-h-[44px]">
                  Rifiuta
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => setShowApproved((s) => !s)} aria-expanded={showApproved} className="min-h-[44px] text-[13px] underline">
        {showApproved ? "Nascondi" : "Mostra"} titoli approvati ({approved.length})
      </button>
      {showApproved ? (
        <ul className="space-y-2">
          {approved.map((it) => (
            <li key={it.id} className="ui-card space-y-2 break-words p-3.5 text-[13px]">
              <p>
                <strong>{it.title_label}</strong> · {it.username} · {it.issuer} ({it.region}) · n. albo {it.license_number}
                {it.valid_until ? ` · scade il ${formatDateIt(it.valid_until)}` : ""}
              </p>
              {noteField(it)}
              <button type="button" disabled={busyId === it.id} onClick={() => void act(it, "revoke")} className="ui-btn ui-btn-sm min-h-[44px]">
                Revoca
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
