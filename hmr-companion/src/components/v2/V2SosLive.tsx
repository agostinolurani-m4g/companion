"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import { fetchJson } from "@/lib/fetch-json";
import V2EmergencyContacts from "@/components/v2/V2EmergencyContacts";
import V2SosAlert from "@/components/v2/V2SosAlert";
import {
  buildSosMessage,
  emergencyNumbersFor,
  formatFixAge,
  isIosUserAgent,
  isPoorAccuracy,
  POOR_ACCURACY_M,
  readCachedContacts,
  readLastFix,
  smsUri,
  toDecimal,
  toDMSPair,
  toUTM,
  waLink,
  writeCachedContacts,
  writeLastFix,
  type CachedContact,
  type SosFix,
} from "@/lib/emergency";

type GeoState = "waiting" | "ok" | "denied" | "unavailable";

/** watchPosition ad alta precisione; l'ultimo fix viene salvato (al massimo ogni 5 s). */
function useGeoFix() {
  const [fix, setFix] = useState<SosFix | null>(null);
  const [last, setLast] = useState<SosFix | null>(null);
  const [state, setState] = useState<GeoState>("waiting");
  const [now, setNow] = useState(() => Date.now());
  const savedAt = useRef(0);

  useEffect(() => {
    setLast(readLastFix());
    if (!("geolocation" in navigator)) {
      setState("unavailable");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const f: SosFix = {
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          alt: p.coords.altitude,
          acc: p.coords.accuracy,
          ts: p.timestamp || Date.now(),
        };
        setFix(f);
        setState("ok");
        if (Date.now() - savedAt.current > 5000) {
          savedAt.current = Date.now();
          writeLastFix(f);
        }
      },
      (err) => setState(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
    );
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      navigator.geolocation.clearWatch(id);
      clearInterval(t);
    };
  }, []);

  return { fix, last, state, now };
}

function Copyable({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`ui-btn !min-h-[44px] ${className}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          /* clipboard non disponibile */
        }
      }}
    >
      {done ? "Copiato ✓" : label}
    </button>
  );
}

export default function V2SosLive({ loggedIn }: { loggedIn: boolean }) {
  const { fix, last, state, now } = useGeoFix();
  const [contacts, setContacts] = useState<CachedContact[]>([]);
  const [showContacts, setShowContacts] = useState(false);
  const [platform, setPlatform] = useState<"ios" | "android">("android");
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    setContacts(readCachedContacts());
    setPlatform(isIosUserAgent(navigator.userAgent) ? "ios" : "android");
    if (!loggedIn) return;
    // Aggiorna la cache locale dei contatti; offline o sessione scaduta resta quella salvata.
    let alive = true;
    fetchJson<{ contacts: CachedContact[] }>("/api/v2/safety/contacts", { cache: "no-store" })
      .then((d) => {
        if (!alive) return;
        setContacts(d.contacts);
        writeCachedContacts(d.contacts);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [loggedIn]);

  const shown = fix ?? last;
  const stale = !fix && !!last;
  const utm = useMemo(() => (shown ? toUTM(shown.lat, shown.lng) : null), [shown]);
  const numbers = useMemo(() => (shown ? emergencyNumbersFor(shown.lat, shown.lng) : null), [shown]);

  const message = shown
    ? buildSosMessage(shown, stale ? "(ultima posizione nota, il GPS non risponde)" : undefined)
    : "SOS – ho bisogno di aiuto. Non riesco a rilevare la mia posizione.";
  const phones = contacts.map((c) => c.phone).filter((p): p is string => !!p);

  const share = async () => {
    setShareNote(null);
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: "SOS", text: message });
        return;
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(message);
      setShareNote("Condivisione non disponibile: messaggio copiato.");
    } catch {
      setShareNote("Condivisione non disponibile.");
    }
  };

  const onContacts = useCallback((c: CachedContact[]) => setContacts(c), []);

  return (
    <div className="grid gap-3">
      <section className="ui-card p-4" aria-live="polite">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold">La tua posizione</h2>
          {state === "ok" && fix ? (
            <span className="text-[13px] text-[color:var(--hmr-muted)]">{formatFixAge(fix.ts, now)}</span>
          ) : null}
        </div>

        {shown ? (
          <div className="mt-2">
            {stale ? (
              <p className="mb-2 rounded-md bg-[color:var(--hmr-warn)]/10 px-3 py-2 text-[13px] font-medium text-[color:var(--hmr-warn)]">
                {state === "denied"
                  ? "Posizione non consentita al browser."
                  : "Il GPS non risponde."}{" "}
                Ultima posizione nota: {new Date(shown.ts).toLocaleString("it-IT")} ({formatFixAge(shown.ts, now).replace("aggiornata", "").trim()}).
              </p>
            ) : null}
            <p className="break-words font-mono text-[24px] font-bold leading-tight tabular-nums">{toDecimal(shown.lat, shown.lng)}</p>
            <p className="mt-1 break-words font-mono text-[16px] tabular-nums text-[color:var(--hmr-muted)]">{toDMSPair(shown.lat, shown.lng)}</p>
            {utm ? (
              <p className="mt-1 break-words font-mono text-[16px] tabular-nums text-[color:var(--hmr-muted)]">
                UTM WGS84 · zona {utm.zone}
                {utm.band} · E {utm.easting} · N {utm.northing}
              </p>
            ) : null}
            <p className="mt-2 text-[14px]">
              {shown.alt != null && Number.isFinite(shown.alt) ? <>Quota <b>{Math.round(shown.alt)} m</b> · </> : null}
              {shown.acc != null ? <>precisione <b>±{Math.round(shown.acc)} m</b></> : null}
            </p>
            {!stale && isPoorAccuracy(shown.acc) ? (
              <p className="mt-2 rounded-md bg-[color:var(--hmr-warn)]/10 px-3 py-2 text-[13px] font-medium text-[color:var(--hmr-warn)]" role="alert">
                Precisione scarsa (oltre {POOR_ACCURACY_M} m): spostati all&apos;aperto, lontano da pareti e bosco fitto, e attendi qualche secondo. Comunica
                all&apos;operatore anche punti di riferimento.
              </p>
            ) : null}
            <div className="mt-3 grid gap-2">
              <Copyable text={`${toDecimal(shown.lat, shown.lng)}`} label="Copia coordinate" className="!min-h-[52px] w-full" />
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[14px] text-[color:var(--hmr-muted)]">
            {state === "waiting"
              ? "Rilevo la posizione… all'aperto ci vogliono pochi secondi. Intanto puoi già chiamare il 112."
              : state === "denied"
                ? "Il browser non ha il permesso di usare la posizione. Abilitalo dalle impostazioni del sito e ricarica; intanto descrivi il luogo a voce al 112."
                : "Posizione non disponibile. Descrivi il luogo a voce al 112: sentiero, rifugio, vetta più vicina."}
          </p>
        )}
      </section>

      {numbers ? (
        <section className="ui-card p-4">
          <h2 className="text-[15px] font-semibold">Numeri per questa zona</h2>
          {numbers.match.nearBorder ? (
            <p className="mt-1 text-[13px] text-[color:var(--hmr-muted)]">Sei vicino a un confine: ecco i numeri dei paesi vicini.</p>
          ) : null}
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {numbers.groups.map((g) => (
              <div key={g.code}>
                <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">{g.name}</p>
                <ul className="mt-1 grid gap-1">
                  {g.numbers.map((n) => (
                    <li key={n.number} className="flex items-baseline gap-2.5 text-[13.5px]">
                      <a href={`tel:${n.number}`} className="inline-flex min-h-[44px] min-w-[56px] items-center font-mono text-[18px] font-bold text-[color:var(--hmr-accent)]">
                        {n.number}
                      </a>
                      <span>{n.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-1 text-[13px] text-[color:var(--hmr-muted)]">{numbers.note}</p>
        </section>
      ) : null}

      <section className="ui-card p-4">
        <h2 className="text-[15px] font-semibold">Avvisa i miei contatti</h2>
        <p className="mt-1 text-[13px] text-[color:var(--hmr-muted)]">
          Messaggio con posizione, quota, ora e link alla mappa. L&apos;SMS parte dal tuo telefono e funziona anche senza dati. Non avvisa i soccorsi.
        </p>
        <pre className="mt-2 max-h-40 overflow-auto overscroll-contain whitespace-pre-wrap break-words rounded-md bg-[color:var(--hmr-elev)] p-3 text-[13px] leading-snug">{message}</pre>
        <div className="mt-3 flex flex-wrap gap-2">
          {phones.length ? (
            <a href={smsUri(phones, message, platform)} className="ui-btn ui-btn-primary !min-h-[52px] w-full">
              <Icon name="users" size={16} />
              SMS a tutti ({phones.length})
            </a>
          ) : null}
          <button type="button" className="ui-btn !min-h-[44px]" onClick={() => void share()}>
            Condividi
          </button>
          <Copyable text={message} label="Copia messaggio" />
        </div>
        {shareNote ? (
          <p className="mt-2 text-[13px] text-[color:var(--hmr-muted)]" role="status">
            {shareNote}
          </p>
        ) : null}
        {contacts.length ? (
          <ul className="mt-3 grid gap-2">
            {contacts.map((c) => {
              const wa = c.phone ? waLink(c.phone, message) : null;
              return (
                <li key={c.id || c.name} className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--hmr-border)] px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{c.name}</span>
                  {c.phone ? (
                    <>
                      <a href={`tel:${c.phone}`} className="ui-btn !min-h-[44px]">
                        Chiama
                      </a>
                      <a href={smsUri([c.phone], message, platform)} className="ui-btn !min-h-[44px]">
                        SMS
                      </a>
                    </>
                  ) : (
                    <span className="text-[12px] text-[color:var(--hmr-muted)]">nessun telefono</span>
                  )}
                  {wa ? (
                    <a href={wa} target="_blank" rel="noreferrer" className="ui-btn !min-h-[44px]">
                      WhatsApp
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-3 text-[13px] text-[color:var(--hmr-muted)]">
            Nessun contatto salvato su questo dispositivo.{" "}
            {loggedIn ? "Aggiungili qui sotto: restano disponibili anche offline." : "Accedi all'app per salvare i contatti di emergenza."}
          </p>
        )}
        {loggedIn ? (
          <button type="button" className="ui-btn ui-btn-ghost mt-3 !min-h-[44px]" onClick={() => setShowContacts((v) => !v)} aria-expanded={showContacts}>
            {showContacts ? "Nascondi i contatti" : "Gestisci i contatti di emergenza"}
          </button>
        ) : null}
      </section>

      {loggedIn && showContacts ? <V2EmergencyContacts compact onChange={onContacts} /> : null}
      {loggedIn ? <V2SosAlert fix={fix ?? last} /> : null}
    </div>
  );
}
