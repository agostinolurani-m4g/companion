"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { fetchJson } from "@/lib/fetch-json";
import { formatFixAge, toDecimal, toDMSPair } from "@/lib/emergency";
import { AppAlertNote } from "@/components/v2/V2SosAlert";

type Dto = {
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

/** Dettaglio allerta per autore e destinatari: posizione, ora, mappa; "Ho visto, mi attivo". */
export default function V2SosAlertDetail({ initial }: { initial: Dto }) {
  const [a, setA] = useState<Dto>(initial);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const d = await fetchJson<{ alert: Dto }>(`/api/v2/safety/sos/${initial.id}`, { cache: "no-store" });
      setA(d.alert);
    } catch {
      /* offline: resta l'ultima versione */
    }
  }, [initial.id]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    const r = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30_000);
    return () => {
      clearInterval(t);
      clearInterval(r);
    };
  }, [refresh]);

  const act = async (action: "ack" | "resolve") => {
    setBusy(true);
    setError(null);
    try {
      const d = await fetchJson<{ alert: Dto }>(`/api/v2/safety/sos/${a.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      setA(d.alert);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore");
    } finally {
      setBusy(false);
    }
  };

  const active = a.status === "active";
  return (
    <div className="grid gap-3">
      <section className={`ui-card border-2 p-4 ${active ? "border-[color:var(--hmr-danger)]" : ""}`}>
        <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-danger)]">{active ? "Allerta SOS attiva" : "Allerta chiusa"}</p>
        <h1 className="mt-1 text-[22px] font-bold">{a.role === "author" ? "La tua allerta" : `${a.author} ha bisogno di aiuto`}</h1>
        {a.message ? <p className="mt-2 text-[15px]">«{a.message}»</p> : null}
        <p className="mt-3 break-words font-mono text-[22px] font-bold tabular-nums">{toDecimal(a.lat, a.lng)}</p>
        <p className="break-words font-mono text-[16px] tabular-nums text-[color:var(--hmr-muted)]">{toDMSPair(a.lat, a.lng)}</p>
        <p className="mt-2 text-[14px]">
          {a.alt != null ? <>Quota <b>{Math.round(a.alt)} m</b> · </> : null}
          {a.acc != null ? <>precisione <b>±{Math.round(a.acc)} m</b> · </> : null}
          posizione {formatFixAge(a.updated_at, now).replace("aggiornata", "aggiornata")}
        </p>
        <p className="text-[13px] text-[color:var(--hmr-muted)]">
          Allerta creata alle {new Date(a.created_at).toLocaleString("it-IT")}
          {a.status === "resolved" ? " · chiusa: la persona sta bene / risolto" : ""}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <a href={a.map_url} target="_blank" rel="noreferrer" className="ui-btn !min-h-[48px]">
            Apri la mappa
          </a>
          <a href="tel:112" className="ui-btn ui-btn-danger !min-h-[56px] text-[17px]">
            Chiama 112
          </a>
          {a.role === "recipient" && active ? (
            <button type="button" className="ui-btn ui-btn-primary !min-h-[52px]" disabled={busy || !!a.acked_at} onClick={() => void act("ack")}>
              {a.acked_at ? "Ti sei attivato ✓" : "Ho visto, mi attivo"}
            </button>
          ) : null}
          {a.role === "author" && active ? (
            <button type="button" className="ui-btn ui-btn-primary !min-h-[52px]" disabled={busy} onClick={() => void act("resolve")}>
              Sto bene / risolto
            </button>
          ) : null}
        </div>
        {a.role === "author" && a.recipients?.length ? (
          <ul className="mt-3 text-[13px]">
            {a.recipients.map((r) => (
              <li key={r.username}>
                {r.username}: {r.acked_at ? "ha visto, si attiva" : "non ancora visto"}
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p className="mt-2 text-[13px] text-[color:var(--hmr-danger)]" role="alert">
            {error}
          </p>
        ) : null}
      </section>
      <AppAlertNote />
      <Link href="/v2/sos" className="ui-btn !min-h-[44px] justify-self-start">
        Pagina SOS
      </Link>
    </div>
  );
}
