"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import type { RouteColoredSegment } from "@/lib/ors-route-tech";
import type { RoutePreference } from "@/lib/openrouteservice-route";
import {
  durationMinFromLengthKm,
  lengthRangeKm,
  loopToWaypoints,
  quickLengthsKm,
  type RoundTripResponse,
  type RoundTripVariant,
} from "@/lib/roundtrip";
import { formatDuration } from "@/lib/route-time";
import type { UserRouteActivity } from "@/lib/sports";

type Pt = [number, number];

type Props = {
  activity: UserRouteActivity;
  preference: RoutePreference;
  /** Primo punto del percorso, se già fissato: la partenza del giro. */
  firstWaypoint: { lng: number; lat: number } | null;
  /** Area visibile della mappa (per la partenza "centro mappa"). */
  viewport: { south: number; west: number; north: number; east: number } | null;
  /** Tappe del planner già presenti (per avvisare che verranno sostituite). */
  waypointCount: number;
  /** Anteprima dei giri sulla mappa (null = nessuna). */
  onPreview: (segments: RouteColoredSegment[] | null) => void;
  /** Inquadra l'area [west, south, east, north]. */
  onFit: (bbox: [number, number, number, number]) => void;
  /** Applica il giro scelto: nuove tappe per il planner. */
  onApply: (waypoints: { lng: number; lat: number; label?: string }[]) => void;
  onClose: () => void;
};

const COLOR_ACTIVE = "#e8453c";
const COLOR_OTHER = "#7c8594";
const TIME_QUICK_MIN = [60, 120, 180, 300];
const TIME_QUICK_MIN_BIKE = [60, 120, 180, 240];

type Mode = "km" | "time";
type StartMode = "gps" | "map";

function hmm(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

function isBike(a: UserRouteActivity): boolean {
  return a === "road" || a === "gravel" || a === "mtb" || a === "ebike" || a === "bikepacking";
}

export default function V2RoundTripPanel({
  activity,
  preference,
  firstWaypoint,
  viewport,
  waypointCount,
  onPreview,
  onFit,
  onApply,
  onClose,
}: Props) {
  const range = useMemo(() => lengthRangeKm(activity), [activity]);
  const quick = useMemo(() => quickLengthsKm(activity), [activity]);
  const timeQuick = isBike(activity) ? TIME_QUICK_MIN_BIKE : TIME_QUICK_MIN;

  const [mode, setMode] = useState<Mode>("km");
  const [km, setKm] = useState(() => quickLengthsKm(activity)[1] ?? 10);
  const [minutes, setMinutes] = useState(120);
  const [startMode, setStartMode] = useState<StartMode>("map");
  const [gps, setGps] = useState<Pt | null>(null);
  const [gpsState, setGpsState] = useState<"idle" | "asking" | "denied">("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RoundTripResponse | null>(null);
  const [active, setActive] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  // Lo sport cambia: la lunghezza torna a un valore sensato per quello sport.
  useEffect(() => {
    setKm(quickLengthsKm(activity)[1] ?? 10);
    setResult(null);
  }, [activity]);

  const askGps = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsState("denied");
      setStartMode("map");
      return;
    }
    setGpsState("asking");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setGps([p.coords.longitude, p.coords.latitude]);
        setGpsState("idle");
        setStartMode("gps");
      },
      () => {
        setGpsState("denied");
        setStartMode("map");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  }, []);

  // Senza prima tappa si prova a usare la posizione dell'utente.
  useEffect(() => {
    if (!firstWaypoint) askGps();
  }, [firstWaypoint, askGps]);

  const start = useMemo((): { pt: Pt; label: string } | null => {
    if (firstWaypoint) return { pt: [firstWaypoint.lng, firstWaypoint.lat], label: "Dal primo punto del percorso" };
    if (startMode === "gps" && gps) return { pt: gps, label: "Dalla tua posizione" };
    if (viewport) {
      return {
        pt: [(viewport.west + viewport.east) / 2, (viewport.south + viewport.north) / 2],
        label: "Dal centro della mappa",
      };
    }
    return null;
  }, [firstWaypoint, startMode, gps, viewport]);

  // L'anteprima segue la selezione (hover o tocco) e sparisce con il pannello.
  useEffect(() => {
    const variants = result?.variants ?? [];
    if (variants.length === 0) {
      onPreview(null);
      return;
    }
    const segs: RouteColoredSegment[] = variants.map((v, i) => ({
      coordinates: v.coordinates,
      color: i === active ? COLOR_ACTIVE : COLOR_OTHER,
      surface: "unknown",
    }));
    // La variante evidenziata per ultima: resta sopra le altre.
    segs.push(segs.splice(active, 1)[0]!);
    onPreview(segs);
  }, [result, active, onPreview]);
  useEffect(() => () => onPreview(null), [onPreview]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const propose = useCallback(async () => {
    if (!start) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/v2/route/roundtrip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          start: start.pt,
          activity,
          preference,
          count: 3,
          ...(mode === "km" ? { lengthKm: km } : { durationMin: minutes }),
        }),
        signal: ctrl.signal,
      });
      const text = await res.text();
      let data: (RoundTripResponse & { error?: string }) | null = null;
      try {
        data = text ? (JSON.parse(text) as RoundTripResponse & { error?: string }) : null;
      } catch {
        data = null;
      }
      if (ctrl.signal.aborted) return;
      if (!res.ok || !data) throw new Error(data?.error ?? "Il server non ha risposto: riprova tra poco.");
      setResult(data);
      setActive(0);
      if (data.variants.length > 0) {
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const v of data.variants) {
          for (const [x, y] of v.coordinates) {
            if (x < w) w = x;
            if (x > e) e = x;
            if (y < s) s = y;
            if (y > n) n = y;
          }
        }
        onFit([w, s, e, n]);
      }
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setError(e instanceof Error ? e.message : "Errore nella generazione dei giri");
    } finally {
      if (abortRef.current === ctrl) setBusy(false);
    }
  }, [start, activity, preference, mode, km, minutes, onFit]);

  const use = useCallback(
    (v: RoundTripVariant) => {
      if (!result) return;
      // Se la partenza è una tappa dell'utente resta lì; altrimenti il punto dove il giro parte davvero.
      const origin: Pt = firstWaypoint ? [firstWaypoint.lng, firstWaypoint.lat] : v.coordinates[0]!;
      const pts = loopToWaypoints(v.coordinates, origin, v.length_km);
      onApply(pts.map(([lng, lat], i) => ({ lng, lat, label: i === 0 ? "Partenza" : i === pts.length - 1 ? "Arrivo" : undefined })));
    },
    [result, firstWaypoint, onApply],
  );

  const targetLabel =
    mode === "km" ? `${km} km` : `${formatDuration(minutes)} (circa ${result ? result.target_km : "—"} km)`;

  return (
    <div className="v2-anim-in mt-2 rounded-xl border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] p-3" role="group" aria-label="Giro ad anello">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[13.5px] font-bold">
          <Icon name="loop" size={16} />
          Giro ad anello
        </h4>
        <button type="button" className="ui-icon-btn" onClick={onClose} aria-label="Chiudi" title="Chiudi">
          <Icon name="x" size={16} />
        </button>
      </div>

      {/* Partenza */}
      <div className="mt-2 text-[12.5px] text-[color:var(--hmr-muted)]">
        {start ? start.label : "Muovi la mappa o tocca per fissare la partenza"}
        {!firstWaypoint ? (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              className="ui-chip !px-2 !text-[12px]"
              aria-pressed={startMode === "gps" && !!gps}
              disabled={gpsState === "asking"}
              onClick={() => (gps ? setStartMode("gps") : askGps())}
            >
              {gpsState === "asking" ? "Cerco…" : "La mia posizione"}
            </button>
            <button
              type="button"
              className="ui-chip !px-2 !text-[12px]"
              aria-pressed={startMode === "map" || !gps}
              onClick={() => setStartMode("map")}
            >
              Centro mappa
            </button>
          </span>
        ) : null}
        {gpsState === "denied" && !firstWaypoint ? (
          <span className="mt-1 block text-[11.5px] text-[color:var(--hmr-faint)]">Posizione non disponibile: uso il centro della mappa.</span>
        ) : null}
      </div>

      {/* Obiettivo */}
      <div className="ui-seg mt-3" role="tablist" aria-label="Obiettivo del giro">
        <button type="button" role="tab" aria-selected={mode === "km"} onClick={() => setMode("km")}>
          Distanza
        </button>
        <button type="button" role="tab" aria-selected={mode === "time"} onClick={() => setMode("time")}>
          Durata
        </button>
      </div>

      {mode === "km" ? (
        <div className="mt-3">
          <div className="flex items-baseline justify-between">
            <span className="text-[22px] font-bold leading-none tabular-nums">
              {km}
              <span className="ml-1 text-[13px] font-medium text-[color:var(--hmr-muted)]">km</span>
            </span>
            <span className="text-[12px] text-[color:var(--hmr-muted)]">circa {formatDuration(durationMinFromLengthKm(activity, km))}</span>
          </div>
          <input
            type="range"
            min={range.min}
            max={range.max}
            step={range.step}
            value={km}
            onChange={(e) => setKm(Number(e.target.value))}
            aria-label="Distanza in km"
            className="mt-2 h-8 w-full touch-pan-y accent-[color:var(--hmr-accent)]"
          />
          <div className="mt-1 flex flex-wrap gap-1.5">
            {quick.map((q) => (
              <button key={q} type="button" className="ui-chip" aria-pressed={km === q} onClick={() => setKm(q)}>
                {q} km
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <div className="flex items-baseline justify-between">
            <span className="text-[22px] font-bold leading-none tabular-nums">
              {hmm(minutes)}
              <span className="ml-1 text-[13px] font-medium text-[color:var(--hmr-muted)]">h:mm</span>
            </span>
          </div>
          <input
            type="range"
            min={30}
            max={600}
            step={15}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
            aria-label="Durata (ore e minuti)"
            className="mt-2 h-8 w-full touch-pan-y accent-[color:var(--hmr-accent)]"
          />
          <div className="mt-1 flex flex-wrap gap-1.5">
            {timeQuick.map((q) => (
              <button key={q} type="button" className="ui-chip" aria-pressed={minutes === q} onClick={() => setMinutes(q)}>
                {hmm(q)}
              </button>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        className="ui-btn ui-btn-primary mt-3 w-full justify-center"
        disabled={busy || !start}
        onClick={() => void propose()}
      >
        {busy ? (
          <>
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            Cerco giri…
          </>
        ) : result ? (
          "Proponi altri giri"
        ) : (
          "Proponi giri"
        )}
      </button>

      {error ? (
        <p role="alert" className="mt-2 flex items-start gap-2 rounded-lg bg-[color:var(--hmr-danger)]/10 px-2.5 py-1.5 text-[12.5px] text-[color:var(--hmr-danger)]">
          <Icon name="alert" size={15} className="mt-px shrink-0" />
          {error}
        </p>
      ) : null}

      {result && result.variants.length === 0 && !error ? (
        <p className="mt-2 text-[12.5px] text-[color:var(--hmr-muted)]">
          {result.message ?? "Nessun giro adatto: prova un'altra lunghezza o un'altra partenza."}
        </p>
      ) : null}

      {result && result.variants.length > 0 ? (
        <div className="mt-3 space-y-2" role="listbox" aria-label={`Giri proposti da ${targetLabel}`}>
          {result.variants.map((v, i) => {
            const pct = v.popularity?.has_community_data ? Math.round(v.popularity.community_pct) : null;
            const on = i === active;
            return (
              <div
                key={i}
                role="option"
                aria-selected={on}
                tabIndex={0}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onClick={() => setActive(i)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActive(i);
                  }
                }}
                className={`cursor-pointer rounded-xl border px-3 py-2 transition-colors ${
                  on
                    ? "border-[color:var(--hmr-accent)] bg-[color:var(--hmr-accent-dim)]"
                    : "border-[color:var(--hmr-border)] hover:border-[color:var(--hmr-faint)]"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: on ? COLOR_ACTIVE : COLOR_OTHER }} aria-hidden />
                  <span className="text-[13px] font-bold">Giro {i + 1}</span>
                  <span className="ml-auto text-[11.5px] text-[color:var(--hmr-faint)]">
                    {Math.round(v.overlap * 100) > 5 ? `${Math.round(v.overlap * 100)}% ripassi` : "anello pulito"}
                  </span>
                </div>
                <div className="mt-1.5 grid grid-cols-3 gap-2 text-[12.5px] tabular-nums">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--hmr-faint)]">Distanza</div>
                    <div className="font-semibold">{v.length_km.toFixed(v.length_km < 10 ? 1 : 0)} km</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--hmr-faint)]">Salita</div>
                    <div className="font-semibold">{v.ascent_m != null ? `${v.ascent_m.toLocaleString("it")} m` : "—"}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--hmr-faint)]">Tempo</div>
                    <div className="font-semibold">{formatDuration(v.duration_min)}</div>
                  </div>
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-[11.5px] text-[color:var(--hmr-muted)]">
                  <span className="shrink-0">Frequentato</span>
                  <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[color:var(--hmr-border)]" aria-hidden>
                    <span className="block h-full rounded-full bg-[color:var(--hmr-accent)]" style={{ width: `${pct ?? 0}%` }} />
                  </span>
                  <span className="w-9 shrink-0 text-right">{pct != null ? `${pct}%` : "—"}</span>
                </div>
                {on ? (
                  <button
                    type="button"
                    className="ui-btn ui-btn-primary mt-2 w-full justify-center"
                    onClick={(e) => {
                      e.stopPropagation();
                      use(v);
                    }}
                  >
                    Usa questo
                  </button>
                ) : null}
              </div>
            );
          })}
          {waypointCount > 1 ? (
            <p className="text-[11.5px] text-[color:var(--hmr-faint)]">Sostituisce le tappe attuali: puoi annullare.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
