"use client";

import { useMemo, useState } from "react";
import type { PlanForecast } from "@/lib/precision-weather";
import { buildEtaModel } from "@/lib/route-eta";
import type { TerrainInput } from "@/lib/ski-safety";
import { formatRomeTime } from "@/lib/ski-safety";
import type { TerrainPoint } from "@/lib/ski-terrain";
import {
  analyzeRouteVisibility,
  hourlyAtElevation,
  layersText,
  resampleProfile,
  summarizeRouteVisibility,
  VIS_FACTOR_LABEL,
  VIS_LEVEL_COLOR,
  VIS_LEVEL_LABEL,
  type RouteVisibility,
  type VisibilitySummary,
  type VisStretch,
} from "@/lib/visibility";

/** Partenza ipotizzata quando la gita non ha ancora un orario. */
export const DEFAULT_SKI_START = "08:00";
const SAMPLE_STEP_KM = 0.1;
const STRIP_FROM_H = 6;
const STRIP_TO_H = 19;

/** Dove, con poca visibilità, ci si perde o si cade: dal terreno già analizzato sul DEM. */
function navCritical(p: TerrainPoint | undefined): string | null {
  if (!p) return null;
  if (p.slope != null && p.slope >= 40) return "pendii molto ripidi o salti di roccia";
  if (p.shape === "ridge") return "cresta (cornici)";
  if (p.slope != null && p.slope >= 30) return "pendio ripido";
  return null;
}

export type RouteVisibilityResult = {
  route: RouteVisibility;
  summary: VisibilitySummary;
  /** Quota massima della traccia, per la striscia oraria. */
  topEle: number;
};

/** Visibilità all'ora di passaggio, lungo salita + discesa (km del profilo combinato). */
export function computeRouteVisibility(input: {
  terrain: TerrainInput | null;
  ascentLenKm: number;
  forecast: PlanForecast | null;
  date: string;
  startTime: string | null;
}): RouteVisibilityResult | null {
  const { terrain, forecast } = input;
  if (!terrain || !forecast || forecast.status !== "ok" || !forecast.points.length) return null;
  const pts: { p: TerrainPoint; km: number }[] = [
    ...terrain.ascent.map((p) => ({ p, km: p.km })),
    ...terrain.descent.map((p) => ({ p, km: p.km + input.ascentLenKm })),
  ].filter((x) => x.p.ele != null);
  if (pts.length < 2) return null;
  const profile = pts.map((x) => [x.p.lng, x.p.lat, x.p.ele, x.km] as const);
  const criticalAt = (km: number) => {
    let best = pts[0];
    for (const x of pts) if (Math.abs(x.km - km) < Math.abs(best.km - km)) best = x;
    return navCritical(best.p);
  };
  const samples = resampleProfile(profile, SAMPLE_STEP_KM, criticalAt);
  if (samples.length < 2) return null;
  const assumed = input.startTime && /^\d{2}:\d{2}$/.test(input.startTime) ? null : DEFAULT_SKI_START;
  const eta = buildEtaModel(profile, "ski", { startDate: input.date, startTime: input.startTime && !assumed ? input.startTime : DEFAULT_SKI_START });
  const route = analyzeRouteVisibility({
    samples,
    etaMsAtKm: (km) => eta.etaAtKm(km).getTime(),
    sources: forecast.points.map((p) => ({ ele: p.ele ?? p.model_elevation_m, hours: p.hourly })),
  });
  if (!route.points.length) return null;
  return { route, summary: summarizeRouteVisibility(route, assumed), topEle: Math.round(Math.max(...samples.map((s) => s.ele))) };
}

type Props = {
  result: RouteVisibilityResult;
  forecast: PlanForecast;
  date: string;
  onPickStretch?: (s: VisStretch | null) => void;
};

/** Sezione "Visibilità" del controllo sicurezza: striscia oraria in quota + tratti a rischio whiteout. */
export default function V2RouteVisibility({ result, forecast, date, onPickStretch }: Props) {
  const { route, topEle } = result;
  const [hourSel, setHourSel] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);

  // Striscia: punto di previsione più alto, valutato alla quota massima della traccia.
  const strip = useMemo(() => {
    const src = [...forecast.points].sort((a, b) => (b.ele ?? b.model_elevation_m ?? 0) - (a.ele ?? a.model_elevation_m ?? 0))[0];
    return src ? hourlyAtElevation(src.hourly, date, topEle, STRIP_FROM_H, STRIP_TO_H) : [];
  }, [forecast, date, topEle]);
  const sel = strip.find((h) => h.hour === hourSel) ?? null;
  const stretches = useMemo(
    () => [...route.stretches].sort((a, b) => Number(b.level === "poor") - Number(a.level === "poor") || b.toKm - b.fromKm - (a.toKm - a.fromKm)),
    [route.stretches],
  );

  const pick = (i: number) => {
    const next = picked === i ? null : i;
    setPicked(next);
    onPickStretch?.(next == null ? null : stretches[i]);
  };

  return (
    <div aria-label="Visibilità">
      <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">Visibilità · a {topEle} m</p>
      {strip.length ? (
        <>
          <div className="mt-1 flex gap-0.5" role="group" aria-label="Visibilità ora per ora alla quota massima">
            {strip.map((h) => (
              <button
                key={h.time}
                type="button"
                onClick={() => setHourSel(hourSel === h.hour ? null : h.hour)}
                aria-pressed={hourSel === h.hour}
                aria-label={`Ore ${h.hour}: ${VIS_LEVEL_LABEL[h.a.level]}`}
                className={`flex h-11 min-w-0 flex-1 items-end justify-center rounded-[4px] pb-0.5 text-[10px] font-semibold tabular-nums text-white ${
                  hourSel === h.hour ? "ring-2 ring-[color:var(--hmr-text)] ring-offset-1 ring-offset-[color:var(--hmr-bg)]" : ""
                }`}
                style={{ background: VIS_LEVEL_COLOR[h.a.level] }}
              >
                {h.hour}
              </button>
            ))}
          </div>
          <p className="mt-1 min-h-[2.5em] text-[12px] leading-snug text-[color:var(--hmr-muted)]" aria-live="polite">
            {sel ? (
              <>
                <strong className="text-[color:var(--hmr-text)]">
                  {String(sel.hour).padStart(2, "0")}:00 · {VIS_LEVEL_LABEL[sel.a.level]}
                </strong>
                {sel.a.factors.length ? ` · ${sel.a.factors.map((f) => VIS_FACTOR_LABEL[f]).join(", ")}` : ""}
                {` · nubi: ${layersText(sel.layers)}`}
              </>
            ) : (
              <>
                <span className="inline-flex flex-wrap gap-x-2">
                  {(["good", "reduced", "poor"] as const).map((l) => (
                    <span key={l} className="inline-flex items-center gap-1">
                      <span aria-hidden className="inline-block h-2 w-2.5 rounded-sm" style={{ background: VIS_LEVEL_COLOR[l] }} />
                      {VIS_LEVEL_LABEL[l]}
                    </span>
                  ))}
                </span>
                <span className="block">Tocca un&apos;ora per quota delle nubi e motivi.</span>
              </>
            )}
          </p>
        </>
      ) : null}

      {stretches.length ? (
        <ul className="mt-1.5 space-y-1.5">
          {stretches.slice(0, 3).map((s, i) => (
            <li key={`${s.fromKm}-${s.level}`}>
              <button
                type="button"
                onClick={() => pick(i)}
                aria-pressed={picked === i}
                className={`flex min-h-11 w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12.5px] ${
                  picked === i ? "border-[color:var(--hmr-accent)] bg-[color:var(--hmr-accent-dim)]" : "border-[color:var(--hmr-border)]"
                }`}
              >
                <span aria-hidden className="h-7 w-1.5 shrink-0 rounded-full" style={{ background: VIS_LEVEL_COLOR[s.level] }} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {VIS_LEVEL_LABEL[s.level]} · {formatRomeTime(s.fromMs)}
                    {formatRomeTime(s.toMs) !== formatRomeTime(s.fromMs) ? `–${formatRomeTime(s.toMs)}` : ""} · {Math.round(s.eleMin)}–{Math.round(s.eleMax)} m
                  </span>
                  <span className="block text-[11.5px] text-[color:var(--hmr-muted)]">
                    km {s.fromKm.toFixed(1)}–{s.toKm.toFixed(1)} · {s.factors.slice(0, 3).map((f) => VIS_FACTOR_LABEL[f]).join(", ")}
                    {s.criticalLabels.length ? ` · su ${s.criticalLabels.slice(0, 2).join(", ")}` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-[12.5px]">Nessun tratto con visibilità ridotta all&apos;ora di passaggio.</p>
      )}
      {stretches.length > 3 ? <p className="mt-1 text-[11.5px] text-[color:var(--hmr-faint)]">Altri {stretches.length - 3} tratti.</p> : null}
      <p className="mt-1.5 text-[11px] leading-snug text-[color:var(--hmr-faint)]">
        {result.summary.assumedStart ? `Partenza ipotizzata alle ${result.summary.assumedStart}: scegli l'orario nella gita per tempi precisi. ` : ""}
        Nubi stimate dall&apos;umidità del modello per quota (±200–300 m): il giorno stesso controlla webcam e cielo.
        {route.missingKm > 0.2 ? ` ${route.missingKm.toFixed(1)} km senza previsione oraria.` : ""}
      </p>
    </div>
  );
}
