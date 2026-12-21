"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import BikeOnTrainBox from "@/components/v2/help/BikeOnTrainBox";
import HelpItemRow from "@/components/v2/help/HelpItemRow";
import { emergencyNumbersFor, isPoorAccuracy, readLastFix, writeLastFix, type SosFix } from "@/lib/emergency";
import {
  HELP_CACHE_KEY,
  cacheAgeText,
  formatRadius,
  primaryEmergencyNumber,
  readHelpCache,
  shouldReload,
  type HelpCache,
} from "@/lib/help-ui";
import type { HelpNearbyResponse } from "@/lib/help-types";

type GeoState = "waiting" | "ok" | "denied" | "unavailable";

/** watchPosition: l'ultimo fix serve anche alla pagina SOS (stessa chiave di cache). */
function useGeo(attempt: number) {
  const [fix, setFix] = useState<SosFix | null>(null);
  const [state, setState] = useState<GeoState>("waiting");
  const savedAt = useRef(0);
  useEffect(() => {
    setState("waiting");
    if (!("geolocation" in navigator)) {
      setState("unavailable");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const f: SosFix = { lat: p.coords.latitude, lng: p.coords.longitude, alt: p.coords.altitude, acc: p.coords.accuracy, ts: p.timestamp || Date.now() };
        setFix(f);
        setState("ok");
        if (Date.now() - savedAt.current > 5000) {
          savedAt.current = Date.now();
          writeLastFix(f);
        }
      },
      (err) => setState(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [attempt]);
  return { fix, state };
}

export default function V2HelpNearby() {
  const [attempt, setAttempt] = useState(0);
  const { fix, state } = useGeo(attempt);
  const [data, setData] = useState<HelpNearbyResponse | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lastPos, setLastPos] = useState<{ lat: number; lng: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const loadedAt = useRef<{ lat: number; lng: number } | null>(null);
  const inflight = useRef(false);

  // Cache all'avvio: mostrata subito, poi sostituita dal dato fresco.
  useEffect(() => {
    const c = readHelpCache(localStorage.getItem(HELP_CACHE_KEY));
    if (c) {
      setData(c.data);
      setSavedAt(c.savedAt);
      setOffline(true);
    }
    const l = readLastFix();
    if (l) setLastPos({ lat: l.lat, lng: l.lng });
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async (p: { lat: number; lng: number }) => {
    if (inflight.current) return;
    inflight.current = true;
    loadedAt.current = p;
    setLoading(true);
    setFailed(false);
    try {
      const r = await fetch(`/api/v2/help/nearby?lat=${p.lat.toFixed(5)}&lng=${p.lng.toFixed(5)}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as HelpNearbyResponse;
      if (!Array.isArray(d.groups)) throw new Error("bad");
      const t = Date.now();
      setData(d);
      setSavedAt(t);
      setOffline(false);
      try {
        localStorage.setItem(HELP_CACHE_KEY, JSON.stringify({ savedAt: t, data: d } satisfies HelpCache));
      } catch {
        /* storage pieno o non disponibile */
      }
    } catch {
      setFailed(true);
      setOffline(true);
    } finally {
      inflight.current = false;
      setLoading(false);
    }
  }, []);

  // Ricarica solo se ti sposti di oltre ~300 m dall'ultimo caricamento.
  useEffect(() => {
    if (!fix) return;
    setLastPos({ lat: fix.lat, lng: fix.lng });
    if (shouldReload(loadedAt.current, fix)) void load(fix);
  }, [fix, load]);

  // Al ritorno della rete riprova una volta.
  useEffect(() => {
    const on = () => {
      const p = fix ?? lastPos;
      if (p) void load(p);
    };
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, [fix, lastPos, load]);

  const pos = fix ?? lastPos;
  const emergency = primaryEmergencyNumber(pos?.lat, pos?.lng);
  const allNumbers = pos ? emergencyNumbersFor(pos.lat, pos.lng).groups : [];
  const poor = isPoorAccuracy(fix?.acc);
  const dataPos = data?.at;

  const refresh = () => {
    if (fix) void load(fix);
    else if (lastPos && state !== "ok") void load(lastPos);
    else setAttempt((a) => a + 1);
  };

  let status: string;
  if (state === "ok" && fix) status = `Posizione trovata${fix.acc != null ? `, precisione ±${Math.round(fix.acc)} m` : ""}.`;
  else if (state === "waiting") status = "Cerco la tua posizione…";
  else if (state === "denied") status = "Posizione negata: consentila nelle impostazioni del browser.";
  else status = "Posizione non disponibile.";

  return (
    <div className="grid gap-3">
      <header>
        <h1 className="text-xl font-semibold">Aiuto qui</h1>
        <p className="text-[13px] text-[color:var(--hmr-muted)]">Cosa c&apos;è di utile vicino a te, adesso.</p>
      </header>

      <div className="grid gap-2">
        <a
          href={`tel:${emergency.number}`}
          className="flex min-h-[64px] w-full items-center justify-center gap-3 rounded-xl px-4 text-[22px] font-extrabold text-white active:opacity-90 active:scale-[0.99]"
          style={{ background: "#c62828" }}
        >
          Chiama {emergency.number}
        </a>
        <p className="text-[13px] text-[color:var(--hmr-muted)]">
          {emergency.country}: {emergency.label}. In emergenza chiama prima, poi cerca qui.{" "}
          <Link href="/v2/sos" className="inline-flex min-h-[44px] items-center font-semibold text-[color:var(--hmr-accent)] underline">
            Apri SOS
          </Link>
        </p>
        {allNumbers.length > 1 ? (
          <ul className="flex flex-wrap gap-x-4 text-[13px]">
            {allNumbers.flatMap((g) => g.numbers.map((n) => ({ ...n, g: g.name }))).filter((n, i, a) => a.findIndex((x) => x.number === n.number) === i).map((n) => (
              <li key={n.number} className="flex items-center gap-1">
                <a href={`tel:${n.number}`} className="inline-flex min-h-[44px] items-center pr-1 font-mono text-[16px] font-bold text-[color:var(--hmr-accent)]">{n.number}</a> <span className="text-[color:var(--hmr-muted)]">{n.g}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="ui-card flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <p className="text-[13px]" role="status">
          {status}
          {poor ? <span className="block text-[color:var(--hmr-warn)]">Precisione scarsa: le distanze sono indicative.</span> : null}
        </p>
        <button type="button" className="ui-btn !min-h-[44px]" onClick={refresh} disabled={loading}>
          {loading ? "Aggiorno…" : state === "denied" || state === "unavailable" ? "Riprova" : "Aggiorna"}
        </button>
      </div>

      {offline && data && savedAt ? (
        <p className="rounded-lg border border-[color:var(--hmr-warn)] px-3 py-2 text-[13px]" role="status">
          {failed ? "Rete assente. " : ""}Dati di {cacheAgeText(savedAt, now)}, posizione di allora
          {dataPos ? ` (${dataPos.lat.toFixed(3)}, ${dataPos.lng.toFixed(3)})` : ""}.
        </p>
      ) : null}

      {!data && failed ? (
        <div className="ui-card p-4 text-[13.5px]">
          <b>Non riesco a caricare i luoghi vicini.</b> Manca la rete e non ho dati salvati. Usa i numeri di emergenza qui sopra e riprova con &quot;Aggiorna&quot; appena torna il segnale.
        </div>
      ) : null}
      {!data && !failed && (loading || state === "waiting") ? (
        <p className="text-[13px] text-[color:var(--hmr-muted)]">Carico i luoghi vicini…</p>
      ) : null}

      {data?.groups.map((g) => (
        <section key={g.id} className="ui-card overflow-hidden" aria-labelledby={`help-${g.id}`}>
          <h2 id={`help-${g.id}`} className="px-4 pt-3 text-[15px] font-semibold">
            {g.label}
          </h2>
          {g.items.length ? (
            <ul className="divide-y divide-[color:var(--hmr-border)]">
              {g.items.map((it) => (
                <HelpItemRow key={it.id} item={it} />
              ))}
            </ul>
          ) : (
            <p className="px-4 pb-3 pt-1 text-[13px] text-[color:var(--hmr-muted)]">Niente nel raggio di {formatRadius(g.radiusM)}.</p>
          )}
          {g.id === "bailout" ? <BikeOnTrainBox rules={data.bikeOnTrain} /> : null}
        </section>
      ))}

      <p className="text-[12px] text-[color:var(--hmr-muted)]">
        Dati da OpenStreetMap: possono essere incompleti o non aggiornati. Gli orari non confermati sono in grigio, non darli per aperti. In emergenza chiama il numero di emergenza.
      </p>
    </div>
  );
}
