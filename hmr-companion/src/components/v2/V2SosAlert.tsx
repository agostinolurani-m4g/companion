"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { fetchJson } from "@/lib/fetch-json";
import { SOS_APP_ALERT_NOTE } from "@/lib/content/safety";
import { formatFixAge, toDecimal, type SosFix } from "@/lib/emergency";

type AlertDto = {
  id: string;
  author: string;
  lat: number;
  lng: number;
  alt: number | null;
  acc: number | null;
  message: string;
  status: "active" | "resolved";
  created_at: number;
  updated_at: number;
  role: "author" | "recipient";
  map_url: string;
  recipients?: { username: string; acked_at: number | null }[];
  acked_at?: number | null;
};

type SosState = { mine: AlertDto | null; incoming: AlertDto[]; groups: { id: string; name: string }[] };

const UPDATE_EVERY_MS = 60_000;

export function AppAlertNote() {
  return (
    <p className="rounded-md bg-[color:var(--hmr-warn)]/10 px-3 py-2 text-[13px] font-semibold text-[color:var(--hmr-warn)]">{SOS_APP_ALERT_NOTE}</p>
  );
}

/** Allerta in app (solo utenti loggati, serve connessione). Non avvisa i soccorsi. */
export default function V2SosAlert({ fix }: { fix: SosFix | null }) {
  const [state, setState] = useState<SosState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [groupId, setGroupId] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const fixRef = useRef<SosFix | null>(fix);
  useEffect(() => {
    fixRef.current = fix;
  }, [fix]);

  const load = useCallback(async () => {
    try {
      setState(await fetchJson<SosState>("/api/v2/safety/sos", { cache: "no-store" }));
      setError(null);
    } catch (e) {
      setError(typeof navigator !== "undefined" && !navigator.onLine ? "Sei offline: l'allerta in app non è disponibile. Usa SMS e 112." : e instanceof Error ? e.message : "Errore");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeId = state?.mine?.status === "active" ? state.mine.id : null;

  // Pagina aperta + allerta attiva: ogni ~60 s invia la posizione corrente e ricarica lo stato.
  useEffect(() => {
    const t = setInterval(async () => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const t = setInterval(async () => {
      const f = fixRef.current;
      if (activeId && f) {
        try {
          await fetchJson(`/api/v2/safety/sos/${activeId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "position", lat: f.lat, lng: f.lng, alt: f.alt, acc: f.acc }),
          });
        } catch {
          /* offline: riprova al prossimo giro */
        }
      }
      void load();
    }, UPDATE_EVERY_MS);
    return () => clearInterval(t);
  }, [activeId, load]);

  const create = async () => {
    if (!fix) return;
    setBusy(true);
    setError(null);
    try {
      await fetchJson("/api/v2/safety/sos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat: fix.lat, lng: fix.lng, alt: fix.alt, acc: fix.acc, message: note, groupId: groupId || undefined }),
      });
      setNote("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore");
    } finally {
      setBusy(false);
    }
  };

  const act = async (id: string, action: "ack" | "resolve") => {
    setBusy(true);
    setError(null);
    try {
      await fetchJson(`/api/v2/safety/sos/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore");
    } finally {
      setBusy(false);
    }
  };

  const mine = state?.mine ?? null;

  return (
    <section className="ui-card p-4" aria-labelledby="sos-app-title">
      <h2 id="sos-app-title" className="text-[15px] font-semibold">
        Allerta in app
      </h2>
      <div className="mt-2">
        <AppAlertNote />
      </div>

      {mine ? (
        <div className="mt-3 rounded-lg border border-[color:var(--hmr-danger)] p-3">
          <p className="text-[14px] font-semibold text-[color:var(--hmr-danger)]">Allerta attiva</p>
          <p className="mt-1 text-[13px] text-[color:var(--hmr-muted)]">
            Posizione inviata: {toDecimal(mine.lat, mine.lng)} · {formatFixAge(mine.updated_at, now)}. Finché questa pagina resta aperta la posizione si aggiorna circa ogni
            minuto.
          </p>
          {mine.recipients?.length ? (
            <ul className="mt-2 grid gap-0.5 text-[13px]">
              {mine.recipients.map((r) => (
                <li key={r.username}>
                  {r.username}: {r.acked_at ? <b className="text-[color:var(--hmr-accent)]">ha visto, si attiva</b> : <span className="text-[color:var(--hmr-muted)]">non ancora visto</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-[13px] text-[color:var(--hmr-muted)]">Nessun destinatario nell&apos;app: avvisa i contatti con SMS.</p>
          )}
          <button type="button" className="ui-btn ui-btn-primary mt-3 !min-h-[52px] w-full" disabled={busy} onClick={() => void act(mine.id, "resolve")}>
            Sto bene / risolto
          </button>
        </div>
      ) : (
        <div className="mt-3 grid gap-2">
          <p className="text-[13px] text-[color:var(--hmr-muted)]">
            Notifica i tuoi contatti che usano l&apos;app{state?.groups.length ? " e, se vuoi, i membri di un gruppo" : ""}. Serve connessione dati.
          </p>
          <input
            className="ui-input !min-h-[44px] w-full !text-[16px]"
            enterKeyHint="send"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Messaggio facoltativo (cosa è successo)"
            maxLength={280}
            aria-label="Messaggio facoltativo"
          />
          {state?.groups.length ? (
            <select className="ui-input !min-h-[44px] w-full !text-[16px]" value={groupId} onChange={(e) => setGroupId(e.target.value)} aria-label="Gruppo da avvisare">
              <option value="">Nessun gruppo</option>
              {state.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  Avvisa il gruppo: {g.name}
                </option>
              ))}
            </select>
          ) : null}
          <button type="button" className="ui-btn ui-btn-danger !min-h-[52px] w-full" disabled={busy || !fix} onClick={() => void create()}>
            {fix ? "Invia allerta in app" : "Attendo la posizione…"}
          </button>
        </div>
      )}

      {state?.incoming.length ? (
        <div className="mt-4">
          <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-danger)]">Allerte ricevute</p>
          <ul className="mt-1 grid gap-2">
            {state.incoming.map((a) => (
              <li key={a.id} className="rounded-lg border border-[color:var(--hmr-danger)] p-3 text-[13.5px]">
                <p className="font-semibold">{a.author} ha bisogno di aiuto</p>
                <p className="text-[13px] tabular-nums text-[color:var(--hmr-muted)]">
                  {toDecimal(a.lat, a.lng)} · {formatFixAge(a.updated_at, now)}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Link href={`/v2/sos/alert/${a.id}`} className="ui-btn !min-h-[48px]">
                    Apri
                  </Link>
                  <button type="button" className="ui-btn ui-btn-primary !min-h-[48px]" disabled={busy || !!a.acked_at} onClick={() => void act(a.id, "ack")}>
                    {a.acked_at ? "Ti sei attivato" : "Ho visto, mi attivo"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? (
        <p className="mt-3 text-[13px] text-[color:var(--hmr-danger)]" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
