"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { elevationBandLabel, type RegionBulletin } from "@/lib/avalanche-caaml";
import type { AvalanchePointPayload } from "@/lib/avalanche-bulletin";
import { fetchJson } from "@/lib/fetch-json";
import { lineLengthKm } from "@/lib/osrm-route";
import { hoursInDay, summarizeWindow, type PlanForecast, type PlanPointRequest } from "@/lib/precision-weather";
import { estimateDurationMin, formatDuration } from "@/lib/route-time";
import {
  assessSkiSafety,
  bulletinAttribution,
  minDistanceToTrackM,
  pickBulletinForDate,
  romeDate,
  SKI_SAFETY_DISCLAIMER,
  type BulletinState,
  type SafetyIncident,
  type SafetyReport,
  type SafetyStation,
  type SafetyVerdict,
  type SafetyWeather,
  type SteepStretch,
  type TerrainInput,
} from "@/lib/ski-safety";
import { sunTimes } from "@/lib/sun";
import { InfoSheet } from "@/components/v2/ui/InfoSheet";
import V2RouteVisibility, { computeRouteVisibility } from "@/components/v2/V2RouteVisibility";
import type { ProfileCloudBand } from "@/lib/visibility";
import type { AvalancheIncidentDto } from "@/lib/avalanche-incidents/types";
import type { FieldReportDto } from "@/lib/field-reports";
import type { SnowStationDto } from "@/lib/snow-stations/types";

type Coords = [number, number][];

type Props = {
  ascentCoords: Coords | null;
  descentCoords: Coords | null;
  /** Punti di terreno dal pannello terreno (null finché non pronti / in errore). */
  terrain: TerrainInput | null;
  terrainStatus: "idle" | "loading" | "ready" | "error";
  /** Data gita (YYYY-MM-DD) dalla pianificazione, se già scelta. */
  date: string | null;
  /** Ora di partenza HH:MM dalla pianificazione, se scelta. */
  startTime: string | null;
  elevGainM: number;
  elevLossM: number;
  /** Evidenzia un tratto sul profilo altimetrico (km del profilo combinato). */
  onHighlightRange?: (range: { lo: number; hi: number } | null) => void;
  /** Centra la mappa su un punto. */
  onFocusPoint?: (lng: number, lat: number) => void;
  /** Strati di nube all'ora di passaggio, per il profilo altimetrico (null = nessun dato). */
  onCloudBands?: (bands: ProfileCloudBand[] | null) => void;
};

const VERDICT_STYLE: Record<SafetyVerdict, { bg: string; glyph: string }> = {
  avoid: { bg: "#b91c1c", glyph: "✕" },
  expert: { bg: "#c2410c", glyph: "▲" },
  caution: { bg: "#b45309", glyph: "!" },
  favorable: { bg: "#166534", glyph: "✓" },
  incomplete: { bg: "#475569", glyph: "?" },
};

const SEV_LABEL = { avoid: "Sconsigliato", expert: "Esperto", caution: "Attenzione", info: "Info" } as const;
const SEV_DOT = { avoid: "#b91c1c", expert: "#c2410c", caution: "#b45309", info: "var(--hmr-faint)" } as const;

type Fetched<T> = { key: string; value: T | null; failed: boolean };

function trackBounds(all: Coords) {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [x, y] of all) {
    w = Math.min(w, x);
    e = Math.max(e, x);
    s = Math.min(s, y);
    n = Math.max(n, y);
  }
  return { w, s, e, n };
}

/** Controllo sicurezza pre-gita: aggrega bollettino, terreno, segnalazioni, incidenti, neve, meteo e tempi. */
export default function V2SkiSafetyCheck({
  ascentCoords,
  descentCoords,
  terrain,
  terrainStatus,
  date: dateProp,
  startTime,
  elevGainM,
  elevLossM,
  onHighlightRange,
  onFocusPoint,
  onCloudBands,
}: Props) {
  const today = useMemo(() => romeDate(Date.now()), []);
  const [dateLocal, setDateLocal] = useState<string>(dateProp || today);
  useEffect(() => {
    if (dateProp) setDateLocal(dateProp);
  }, [dateProp]);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateLocal) ? dateLocal : today;

  const all = useMemo<Coords>(() => [...(ascentCoords ?? []), ...(descentCoords ?? [])], [ascentCoords, descentCoords]);
  const hasTrack = all.length >= 2;
  const ascentLenKm = useMemo(() => (ascentCoords && ascentCoords.length >= 2 ? lineLengthKm(ascentCoords) : 0), [ascentCoords]);
  const lengthKm = useMemo(() => ascentLenKm + (descentCoords && descentCoords.length >= 2 ? lineLengthKm(descentCoords) : 0), [ascentLenKm, descentCoords]);

  // Chiave della traccia: cambia solo se bbox o partenza cambiano in modo significativo.
  const trackKey = useMemo(() => {
    if (!hasTrack) return "";
    const b = trackBounds(all);
    return [b.w, b.s, b.e, b.n, all[0][0], all[0][1], all.length].map((v) => Number(v).toFixed(4)).join("|");
  }, [all, hasTrack]);

  const [point, setPoint] = useState<Fetched<AvalanchePointPayload>>({ key: "", value: null, failed: false });
  const [reports, setReports] = useState<Fetched<FieldReportDto[]>>({ key: "", value: null, failed: false });
  const [incidents, setIncidents] = useState<Fetched<AvalancheIncidentDto[]>>({ key: "", value: null, failed: false });
  const [stations, setStations] = useState<Fetched<SnowStationDto[]>>({ key: "", value: null, failed: false });
  const [forecast, setForecast] = useState<Fetched<PlanForecast>>({ key: "", value: null, failed: false });

  // Dati legati alla traccia (non alla data): bollettino, segnalazioni, incidenti, stazioni.
  useEffect(() => {
    if (!hasTrack) return;
    let alive = true;
    const b = trackBounds(all);
    const start = all[0];
    const key = trackKey;
    const t = setTimeout(() => {
      fetchJson<{ point: AvalanchePointPayload }>(`/api/v2/ski/avalanche?lat=${start[1].toFixed(5)}&lng=${start[0].toFixed(5)}`)
        .then((r) => alive && setPoint({ key, value: r.point, failed: false }))
        .catch(() => alive && setPoint({ key, value: null, failed: true }));

      const pad = 0.012; // ≈ 1,3 km
      const spanOk = b.e - b.w <= 0.6 && b.n - b.s <= 0.6;
      if (spanOk) {
        fetchJson<{ reports: FieldReportDto[] }>(
          `/api/v2/reports?bbox=${[b.s - pad, b.w - pad, b.n + pad, b.e + pad].map((v) => v.toFixed(5)).join(",")}`,
        )
          .then((r) => alive && setReports({ key, value: r.reports ?? [], failed: false }))
          .catch(() => alive && setReports({ key, value: null, failed: true }));
      } else {
        setReports({ key, value: null, failed: true });
      }

      const cLat = (b.s + b.n) / 2;
      const cLng = (b.w + b.e) / 2;
      const halfDiagKm = Math.hypot((b.e - b.w) * 111 * Math.cos((cLat * Math.PI) / 180), (b.n - b.s) * 111) / 2;
      const radius = Math.min(50, Math.max(3, Math.ceil(halfDiagKm + 3.5)));
      fetchJson<{ incidents: AvalancheIncidentDto[] }>(`/api/v2/avalanche-incidents?lat=${cLat.toFixed(5)}&lng=${cLng.toFixed(5)}&radius=${radius}`)
        .then((r) => alive && setIncidents({ key, value: r.incidents ?? [], failed: false }))
        .catch(() => alive && setIncidents({ key, value: null, failed: true }));
      fetchJson<{ stations: SnowStationDto[] }>(`/api/v2/snow-stations?lat=${start[1].toFixed(5)}&lng=${start[0].toFixed(5)}&radius=20`)
        .then((r) => alive && setStations({ key, value: r.stations ?? [], failed: false }))
        .catch(() => alive && setStations({ key, value: null, failed: true }));
    }, 700);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // all e trackKey sono derivati dalle stesse coordinate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey]);

  // Meteo: dipende da traccia e data.
  const highest = useMemo(() => {
    let best: { lng: number; lat: number; ele: number } | null = null;
    for (const p of [...(terrain?.ascent ?? []), ...(terrain?.descent ?? [])]) {
      if (p.ele != null && (!best || p.ele > best.ele)) best = { lng: p.lng, lat: p.lat, ele: p.ele };
    }
    return best;
  }, [terrain]);
  const weatherKey = hasTrack ? `${trackKey}|${date}|${highest ? Math.round(highest.ele) : "-"}` : "";
  useEffect(() => {
    if (!hasTrack) return;
    let alive = true;
    const start = all[0];
    const key = weatherKey;
    const t = setTimeout(() => {
      const points: PlanPointRequest[] = [{ id: "start", label: "Partenza", kind: "start", day: 1, lat: start[1], lng: start[0], ele: null }];
      if (highest) points.push({ id: "high", label: "Punto più alto", kind: "high", day: 1, lat: highest.lat, lng: highest.lng, ele: Math.round(highest.ele) });
      fetchJson<{ forecast: PlanForecast }>("/api/v2/conditions/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ start_date: date, days: 1, points }),
      })
        .then((r) => alive && setForecast({ key, value: r.forecast, failed: false }))
        .catch(() => alive && setForecast({ key, value: null, failed: true }));
    }, 900);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weatherKey]);

  /* --- visibilità all'ora di passaggio ------------------------------- */
  const visibility = useMemo(
    () =>
      computeRouteVisibility({
        terrain: terrainStatus === "ready" ? terrain : null,
        ascentLenKm,
        forecast: forecast.key === weatherKey ? forecast.value : null,
        date,
        startTime,
      }),
    [terrain, terrainStatus, ascentLenKm, forecast, weatherKey, date, startTime],
  );
  useEffect(() => {
    onCloudBands?.(visibility?.route.bands ?? null);
  }, [visibility, onCloudBands]);
  useEffect(() => () => onCloudBands?.(null), [onCloudBands]);

  /* --- ingressi puri ------------------------------------------------- */
  const result = useMemo(() => {
    if (!hasTrack) return null;
    const now = Date.now();

    // bollettino
    const p = point.key === trackKey ? point.value : null;
    let bulletinState: BulletinState;
    let bulletin: RegionBulletin | null = null;
    if (point.key !== trackKey) bulletinState = "loading";
    else if (point.failed || !p) bulletinState = "error";
    else if (p.status === "outside_coverage") bulletinState = "outside_coverage";
    else {
      bulletin = pickBulletinForDate([p.bulletin, p.nextBulletin], date);
      bulletinState = bulletin ? "ok" : p.status === "no_bulletin" && !p.nextBulletin ? "no_bulletin" : "not_valid_for_date";
    }

    // segnalazioni
    const reportRows: SafetyReport[] | null =
      reports.key === trackKey && reports.value
        ? reports.value
            .map((r) => ({
              kind: r.kind as string,
              status: r.status,
              ageHours: Math.max(0, (now - r.created_at) / 3_600_000),
              distanceM: minDistanceToTrackM(r.lng, r.lat, all),
              description: r.description || null,
            }))
            .filter((r) => r.distanceM <= 1500)
        : null;

    const incidentRows: SafetyIncident[] | null =
      incidents.key === trackKey && incidents.value
        ? incidents.value.map((i) => ({
            distanceKm: minDistanceToTrackM(i.lng, i.lat, all) / 1000,
            date: i.date,
            aspect: i.aspect,
            elevationM: i.elevation_m,
            killed: i.killed,
            caught: i.caught,
            activity: i.activity,
            dangerLevel: i.danger_level,
          }))
        : null;

    const stationRows: SafetyStation[] | null =
      stations.key === trackKey && stations.value
        ? stations.value.map((s) => ({
            name: s.name,
            distanceKm: s.distance_km,
            hn24Cm: s.hn24_cm,
            hn72Cm: s.hn72_cm,
            hsCm: s.hs_cm,
            observedAt: s.observed_at,
          }))
        : null;

    // meteo (giorno: 6-18)
    let weather: SafetyWeather | null = null;
    const f = forecast.key === weatherKey ? forecast.value : null;
    if (f && f.status === "ok") {
      let snow: number | null = null;
      let gust: number | null = null;
      let wind: number | null = null;
      let fl: number | null = null;
      for (const pt of f.points) {
        const w = summarizeWindow(hoursInDay(pt.hourly, date, 6, 18));
        if (!w) continue;
        snow = Math.max(snow ?? 0, w.snowfall_cm);
        if (w.gust_max_kmh != null) gust = Math.max(gust ?? 0, w.gust_max_kmh);
        if (w.wind_max_kmh != null) wind = Math.max(wind ?? 0, w.wind_max_kmh);
        if (w.freezing_level_max_m != null) fl = Math.max(fl ?? -Infinity, w.freezing_level_max_m);
      }
      if (snow != null || gust != null || fl != null || visibility)
        weather = { snowfallCm: snow, gustMaxKmh: gust, windMaxKmh: wind, freezingLevelMaxM: fl, visibility: visibility?.summary ?? null };
    }

    // tempi
    const sun = sunTimes(all[0][1], all[0][0], date);
    const timing = {
      durationMin: estimateDurationMin("ski", lengthKm, elevGainM, elevLossM),
      startTime: startTime && /^\d{2}:\d{2}$/.test(startTime) ? startTime : null,
      sunriseMs: sun.sunrise ? Date.parse(sun.sunrise) : null,
      sunsetMs: sun.sunset ? Date.parse(sun.sunset) : null,
    };

    return assessSkiSafety({
      date,
      now,
      bulletin: { state: bulletinState, bulletin },
      terrain: terrainStatus === "ready" ? terrain : null,
      reports: reportRows,
      incidents: incidentRows,
      stations: stationRows,
      weather,
      timing,
    });
  }, [hasTrack, point, reports, incidents, stations, forecast, trackKey, weatherKey, date, all, terrain, terrainStatus, lengthKm, elevGainM, elevLossM, startTime, visibility]);

  const loading = hasTrack && (terrainStatus === "loading" || point.key !== trackKey);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);

  if (!hasTrack || !result) {
    return (
      <section className="rounded-lg border border-[color:var(--hmr-border)] p-3 text-[13px]" aria-label="Controllo sicurezza">
        <p className="font-semibold">Controllo sicurezza</p>
        <p className="mt-1 text-[color:var(--hmr-muted)]">
          Traccia l&apos;itinerario (almeno due tappe): confronto bollettino valanghe, pendii, segnalazioni, neve, meteo e luce.
        </p>
        <p className="mt-2 text-[11.5px] leading-snug text-[color:var(--hmr-faint)]">{SKI_SAFETY_DISCLAIMER}</p>
      </section>
    );
  }

  const style = VERDICT_STYLE[result.verdict];
  const SEV_ORDER = { avoid: 0, expert: 1, caution: 2, info: 3 } as const;
  const important = result.reasons.filter((r) => r.severity !== "info").sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  const infos = result.reasons.filter((r) => r.severity === "info");
  const m = result.metrics;
  const stretches = m ? [...m.stretches].sort((a, b) => Number(b.flagged) - Number(a.flagged) || b.maxSlope - a.maxSlope) : [];
  const topIssues = important.slice(0, 3);
  const hiddenIssues = important.length - topIssues.length;

  const pickStretch = (s: SteepStretch, i: number, closeSheet = false) => {
    const off = s.leg === "descent" ? ascentLenKm : 0;
    if (selected === i) {
      setSelected(null);
      onHighlightRange?.(null);
      return;
    }
    setSelected(i);
    onHighlightRange?.({ lo: off + s.kmStart, hi: off + s.kmEnd });
    onFocusPoint?.(s.mid.lng, s.mid.lat);
    // Dal popup si chiude, così il tratto scelto si vede sulla mappa.
    if (closeSheet) setDetailsOpen(false);
  };

  const fmtDay = new Date(`${date}T12:00:00Z`).toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" });
  const detailCount = important.length + infos.length + result.missing.length + stretches.length + (result.bulletin ? 1 : 0);

  const stretchList = (list: SteepStretch[], inSheet: boolean) => (
    <ul className="space-y-1.5">
      {list.map((s) => {
        const i = stretches.indexOf(s);
        return (
          <li key={`${s.leg}-${s.kmStart}`}>
            <button
              type="button"
              onClick={() => pickStretch(s, i, inSheet)}
              aria-pressed={selected === i}
              className={`flex min-h-11 w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12.5px] ${
                selected === i ? "border-[color:var(--hmr-accent)] bg-[color:var(--hmr-accent-dim)]" : "border-[color:var(--hmr-border)]"
              }`}
            >
              <span
                aria-hidden
                className="grid h-7 min-w-7 shrink-0 place-items-center rounded-md px-1 text-[12px] font-bold text-white"
                style={{ background: s.slopeClass === 40 ? "#a21caf" : s.slopeClass === 35 ? "#dc2626" : "#ea580c" }}
              >
                {s.maxSlope}°
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {s.legLabel} km {s.kmStart.toFixed(2)}–{s.kmEnd.toFixed(2)}
                  {s.aspects.length ? ` · ${s.aspects.join("-")}` : ""}
                  {s.eleMin != null && s.eleMax != null ? ` · ${s.eleMin}–${s.eleMax} m` : ""}
                </span>
                <span className="block text-[11.5px] text-[color:var(--hmr-muted)]">
                  {s.flagged ? "Zona critica del bollettino" : s.critical ? "Esposizione/quota del bollettino" : "Fuori dalle zone critiche"}
                  {s.threatenedFromAbove ? " · pendio ripido a monte" : ""}
                  {s.danger != null ? ` · pericolo ${s.danger}` : ""}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <section className="space-y-3 rounded-lg border border-[color:var(--hmr-border)] p-3 text-[13px]" aria-label="Controllo sicurezza">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px] font-semibold">Controllo sicurezza</p>
        <label className="flex items-center gap-2 text-[12px] text-[color:var(--hmr-muted)]">
          Data gita
          <input
            type="date"
            value={date}
            min={today}
            onChange={(e) => setDateLocal(e.target.value)}
            className="min-h-11 rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-bg)] px-2 text-[13px] text-[color:var(--hmr-text)]"
          />
        </label>
      </div>

      <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">
        Sintesi fattori di rischio · non è un via libera
      </p>
      <div className="rounded-lg p-3 text-white" style={{ background: style.bg }} role="status" aria-live="polite">
        <p className="flex items-center gap-2 text-[16px] font-bold leading-tight">
          <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/20 text-[13px]">
            {style.glyph}
          </span>
          {loading && result.verdict === "incomplete" ? "Controllo in corso…" : result.label}
        </p>
        <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-white/90">
          {result.hint}
          {result.partialFloor ? ` Con i dati disponibili: ${partialText(result.partialFloor)}.` : ""}
        </p>
        <p className="mt-1.5 text-[11.5px] text-white/80">
          {fmtDay}
          {result.dangerUsed != null ? ` · pericolo valanghe ${result.dangerUsed}` : ""}
          {m ? ` · max ${m.maxSlope ?? "—"}°` : ""}
        </p>
      </div>

      {topIssues.length ? (
        <ul className="space-y-2" aria-label="Principali motivi dell'esito">
          {topIssues.map((r, i) => (
            <li key={`${r.code}-${i}`} className="flex gap-2 leading-snug">
              <span className="mt-0.5 inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-[color:var(--hmr-border)] px-1.5 text-[10.5px] font-bold uppercase tracking-wide">
                <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: SEV_DOT[r.severity] }} />
                {SEV_LABEL[r.severity]}
              </span>
              <span className="line-clamp-2 min-w-0 flex-1">{r.text}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {result.missing.length ? (
        <p className="text-[12px] text-[color:var(--hmr-warn)]">
          {result.missing.length} {result.missing.length === 1 ? "dato mancante" : "dati mancanti"}: l&apos;esito è parziale.
        </p>
      ) : null}

      {m && stretches.length ? (
        <div>
          <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">
            Terreno · {m.km30.toFixed(1)} km oltre 30°
          </p>
          <div className="mt-1">{stretchList(stretches.slice(0, 3), false)}</div>
          {stretches.length > 3 ? <p className="mt-1 text-[11.5px] text-[color:var(--hmr-faint)]">Altri {stretches.length - 3} tratti nei dettagli.</p> : null}
        </div>
      ) : null}

      {visibility && forecast.value ? (
        <V2RouteVisibility
          result={visibility}
          forecast={forecast.value}
          date={date}
          onPickStretch={(st) => {
            setSelected(null);
            onHighlightRange?.(st ? { lo: st.fromKm, hi: st.toKm } : null);
            if (st) onFocusPoint?.(st.mid.lng, st.mid.lat);
          }}
        />
      ) : null}

      <button
        type="button"
        onClick={() => setDetailsOpen(true)}
        aria-haspopup="dialog"
        className="min-h-11 w-full rounded-lg border border-[color:var(--hmr-border)] px-3 text-left text-[13px] font-medium"
      >
        Tutti i dettagli{hiddenIssues > 0 ? ` (altri ${hiddenIssues} motivi)` : ""}
        <span className="block text-[11.5px] font-normal text-[color:var(--hmr-muted)]">
          Controlli, pendii, bollettino ufficiale e dati considerati{detailCount ? ` · ${detailCount} voci` : ""}
        </span>
      </button>

      <p className="rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-elev)]/70 px-2.5 py-2 text-[11px] leading-snug text-[color:var(--hmr-muted)]" role="note">
        <strong className="text-[color:var(--hmr-text)]">Limiti modello (DEM ~10 m):</strong> non rileva micro-terreno, cornici, salti di roccia &lt;15 m, crepacci su ghiacciaio né accumuli eolici locali. Con <em>strati deboli persistenti</em> il distacco a distanza è possibile anche sotto i 30°.
      </p>

      <p className="text-[11.5px] leading-snug text-[color:var(--hmr-muted)]" role="note">
        {SKI_SAFETY_DISCLAIMER}{" "}
        <Link href="/v2/sicurezza" className="underline">
          Checklist e soccorso
        </Link>
      </p>

      <InfoSheet open={detailsOpen} onClose={() => setDetailsOpen(false)} title="Controllo sicurezza · dettagli" subtitle={`${style.glyph} ${result.label} · ${fmtDay}`} wide>
        <div className="space-y-3 text-[13px]">
          {result.missing.length ? (
            <div className="rounded-lg border border-[color:var(--hmr-warn)]/50 bg-[color:var(--hmr-warn)]/10 p-2.5 text-[12.5px]">
              <p className="font-semibold">Dati mancanti</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[color:var(--hmr-muted)]">
                {result.missing.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {important.length ? (
            <ul className="space-y-2" aria-label="Motivi dell'esito">
              {important.map((r, i) => (
                <li key={`${r.code}-${i}`} className="flex gap-2 leading-snug">
                  <span className="mt-0.5 inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-[color:var(--hmr-border)] px-1.5 text-[10.5px] font-bold uppercase tracking-wide">
                    <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: SEV_DOT[r.severity] }} />
                    {SEV_LABEL[r.severity]}
                  </span>
                  <span className="min-w-0 flex-1">{r.text}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {m ? (
            <div>
              <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">Terreno</p>
              <dl className="mt-1 grid grid-cols-3 gap-2 text-center">
                {[
                  ["> 30°", m.km30],
                  ["> 35°", m.km35],
                  ["> 40°", m.km40],
                ].map(([label, km]) => (
                  <div key={label as string} className="rounded-lg bg-[color:var(--hmr-elev)] px-1 py-2">
                    <dt className="text-[11.5px] text-[color:var(--hmr-muted)]">{label}</dt>
                    <dd className="text-[15px] font-bold tabular-nums">{(km as number).toFixed(2)} km</dd>
                  </div>
                ))}
              </dl>
              {stretches.length ? (
                <div className="mt-2">
                  <p className="mb-1 text-[11.5px] text-[color:var(--hmr-muted)]">Tocca un tratto per vederlo sulla mappa.</p>
                  {stretchList(stretches.slice(0, 10), true)}
                </div>
              ) : (
                <p className="mt-2 text-[12.5px] text-[color:var(--hmr-muted)]">Nessun tratto con versante ≥ 30° lungo la traccia.</p>
              )}
              {stretches.length > 10 ? <p className="mt-1 text-[11.5px] text-[color:var(--hmr-faint)]">Mostrati i 10 tratti più rilevanti su {stretches.length}.</p> : null}
            </div>
          ) : null}

          {result.bulletin ? <OfficialBulletin b={result.bulletin} /> : null}

          {infos.length ? (
            <div>
              <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">Dati considerati ({infos.length})</p>
              <ul className="mt-1 space-y-1.5 text-[12.5px] text-[color:var(--hmr-muted)]">
                {infos.map((r, i) => (
                  <li key={`${r.code}-${i}`} className="leading-snug">
                    {r.text}
                  </li>
                ))}
                {result.verdict !== "incomplete" && m ? <li>Durata stimata di sola marcia: {formatDuration(estimateDurationMin("ski", lengthKm, elevGainM, elevLossM))}.</li> : null}
              </ul>
            </div>
          ) : null}

          <p className="text-[11.5px] leading-snug text-[color:var(--hmr-muted)]" role="note">
            {SKI_SAFETY_DISCLAIMER}{" "}
            <Link href="/v2/sicurezza" className="underline">
              Checklist e soccorso
            </Link>
          </p>
        </div>
      </InfoSheet>

    </section>
  );
}

/** Bollettino ufficiale: testi riprodotti invariati, separati dalla nostra analisi, con attribuzione e licenza. */
function OfficialBulletin({ b }: { b: RegionBulletin }) {
  const attr = bulletinAttribution(b.regionId, b.provider.name, b.provider.website);
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
  return (
    <details className="rounded-lg border border-[color:var(--hmr-border)] p-0">
      <summary className="min-h-11 cursor-pointer list-none px-3 py-3 text-[13px] font-semibold">Bollettino ufficiale · {b.regionName}</summary>
      <div className="space-y-2 border-t border-[color:var(--hmr-border)] px-3 py-3 text-[12.5px]">
        <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
          Contenuto originale del servizio valanghe, non modificato. Emesso {fmt(b.publicationTime)} · valido fino a {fmt(b.validUntil)}.
        </p>
        <ul className="space-y-1">
          {b.ratings.map((r, i) => (
            <li key={i}>
              Pericolo {r.level ?? r.raw} · {elevationBandLabel(r.elevation)}
              {r.aspects.length ? ` · ${r.aspects.join(", ")}` : ""}
            </li>
          ))}
          {b.problems.map((p, i) => (
            <li key={`p${i}`}>
              {p.label} · {elevationBandLabel(p.elevation)}
              {p.aspects.length ? ` · ${p.aspects.join(", ")}` : ""}
              {p.comment ? <span className="block text-[color:var(--hmr-muted)]">{p.comment}</span> : null}
            </li>
          ))}
        </ul>
        {b.highlights ? <p>{b.highlights}</p> : null}
        {b.snowpackComment ? <p>{b.snowpackComment}</p> : null}
        {b.activityComment ? <p>{b.activityComment}</p> : null}
        <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
          Fonte: {attr.text}
          {attr.license ? (
            <>
              {" · "}
              <a href={attr.licenseUrl ?? "#"} target="_blank" rel="noopener noreferrer" className="underline">
                {attr.license}
              </a>
            </>
          ) : null}
          {attr.sourceUrl ? (
            <>
              {" · "}
              <a href={attr.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">
                open data
              </a>
            </>
          ) : null}
          {b.provider.website ? (
            <>
              {" · "}
              <a href={b.provider.website} target="_blank" rel="noopener noreferrer" className="underline">
                bollettino originale
              </a>
            </>
          ) : null}
          . Non implica approvazione da parte del servizio.{attr.note ? ` ${attr.note}` : ""}
        </p>
      </div>
    </details>
  );
}

function partialText(v: Exclude<SafetyVerdict, "incomplete">): string {
  return { avoid: "sconsigliato", expert: "serve valutazione esperta", caution: "attenzione", favorable: "nessun elemento critico finora" }[v];
}
