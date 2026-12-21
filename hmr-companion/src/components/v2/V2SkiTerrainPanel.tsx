"use client";

import { useEffect, useMemo, useState } from "react";
import type { RegionBulletin } from "@/lib/avalanche-caaml";
import { bulletinToInput, type TerrainInput } from "@/lib/ski-safety";
import { demSamplerForBbox } from "@/lib/dem-sample";
import type { RouteColoredSegment } from "@/lib/ors-route-tech";
import { InfoButton } from "@/components/v2/ui/InfoSheet";
import V2SlopeProfile from "@/components/v2/V2SlopeProfile";
import { analyzeTerrainInWorker } from "@/lib/avalanche-sim/terrain-client";
import type { ModelImage } from "@/lib/avalanche-sim/exposure";
import { steepSectionsOfPoints } from "@/lib/ski-track";
import {
  analyzeTrack,
  ASPECT_IT,
  ASPECT_ORDER,
  overallRisk,
  RISK_COLORS,
  RISK_LABELS,
  riskSections,
  SLOPE_CLASSES,
  summarizeTerrain,
  windFromHourly,
  type BulletinInput,
  type RiskLevel,
  type WindInput,
  type RiskSection,
  type TerrainPoint,
} from "@/lib/ski-terrain";
import { SLOPE_BREAKS, slopeClassIndex, SLOPE_COLOR_CLASSES } from "@/lib/slope/classes";

type Props = {
  ascentCoords: [number, number][] | null;
  descentCoords: [number, number][] | null;
  /** Tratti colorati per rischio da mostrare sulla mappa (null = colori normali). */
  onRiskSegments: (segments: RouteColoredSegment[] | null) => void;
  /** Punti di terreno analizzati (per il controllo sicurezza): null finché non pronti o in caso di errore. */
  onTerrain?: (terrain: TerrainInput | null, status: "idle" | "loading" | "ready" | "error") => void;
  /** Raster del modello (zone di distacco e scorrimento) da stendere sulla mappa; null = nascosto. */
  onModelImage?: (image: ModelImage | null) => void;
};

/** Rosa delle esposizioni: spicchio = km sul versante; pieno = tratti ≥ 30°. */
function AspectRose({ all, steep }: { all: Record<string, number>; steep: Record<string, number> }) {
  const max = Math.max(0.05, ...Object.values(all));
  const R = 52;
  const C = 64;
  const wedge = (i: number, frac: number) => {
    const r = Math.max(2, frac * R);
    const a0 = ((i * 45 - 22.5 - 90) * Math.PI) / 180;
    const a1 = ((i * 45 + 22.5 - 90) * Math.PI) / 180;
    return `M${C},${C} L${C + r * Math.cos(a0)},${C + r * Math.sin(a0)} A${r},${r} 0 0 1 ${C + r * Math.cos(a1)},${C + r * Math.sin(a1)} Z`;
  };
  return (
    <svg viewBox="0 0 128 128" className="h-32 w-32 shrink-0" aria-label="Rosa delle esposizioni">
      {[0.33, 0.66, 1].map((f) => (
        <circle key={f} cx={C} cy={C} r={R * f} fill="none" stroke="var(--hmr-border)" />
      ))}
      {ASPECT_ORDER.map((a, i) => (
        <g key={a}>
          <path d={wedge(i, all[a] / max)} fill="#60a5fa" opacity={0.35} />
          <path d={wedge(i, steep[a] / max)} fill="#ef4444" opacity={0.8} />
          <text
            x={C + (R + 8) * Math.cos(((i * 45 - 90) * Math.PI) / 180)}
            y={C + (R + 8) * Math.sin(((i * 45 - 90) * Math.PI) / 180) + 3}
            fontSize={9}
            textAnchor="middle"
            fill="currentColor"
          >
            {ASPECT_IT[a]}
          </text>
        </g>
      ))}
    </svg>
  );
}

/**
 * Terreno valanghivo lungo la traccia: pendenza ed esposizione dei versanti
 * dal DEM, incrociati col bollettino del giorno → rischio per tratto.
 */
export default function V2SkiTerrainPanel({ ascentCoords, descentCoords, onRiskSegments, onTerrain, onModelImage }: Props) {
  const [model, setModel] = useState<{ cellM: number; zones: number; image: ModelImage | null } | null>(null);
  const [modelOn, setModelOn] = useState(false);
  /** Vento a ~3000 m previsto oggi (accumuli sottovento); null = debole o non disponibile. */
  const [wind, setWind] = useState<WindInput | null>(null);
  const [points, setPoints] = useState<{ ascent: TerrainPoint[]; descent: TerrainPoint[] } | null>(null);
  const [bulletin, setBulletin] = useState<{ input: BulletinInput; label: string } | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [colorOn, setColorOn] = useState(false);
  /** Passo della griglia DEM usata (m); null = DEM grossolano di ripiego. */
  const [gridM, setGridM] = useState<number | null>(null);

  const key = useMemo(() => JSON.stringify([ascentCoords?.length, ascentCoords?.[0], descentCoords?.length, descentCoords?.at(-1)]), [ascentCoords, descentCoords]);

  useEffect(() => {
    const all = [...(ascentCoords ?? []), ...(descentCoords ?? [])];
    if (all.length < 2) {
      setPoints(null);
      setStatus("idle");
      return;
    }
    let alive = true;
    const ctrl = new AbortController();
    setStatus("loading");
    (async () => {
      const start = all[0];
      const bulP = fetch(`/api/v2/ski/avalanche?lat=${start[1].toFixed(5)}&lng=${start[0].toFixed(5)}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null) as Promise<{ point?: { bulletin?: RegionBulletin | null; region?: { name: string } | null } } | null>;
      // Vento in quota di oggi (700 hPa ≈ 3000 m): serve a riconoscere i pendii sottovento.
      const windP = fetch(`/api/v2/conditions?lat=${start[1].toFixed(4)}&lng=${start[0].toFixed(4)}&activity=ski`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { conditions?: { hourly?: Array<{ wind_700hpa_kmh?: number | null; wind_700hpa_dir?: number | null }> } } | null) =>
          windFromHourly((j?.conditions?.hourly ?? []).slice(0, 24).map((h) => ({ kmh: h.wind_700hpa_kmh, dir: h.wind_700hpa_dir }))),
        )
        .catch(() => null);
      // In un Web Worker: DEM Mapterhorn (z14 ≈ 3 m/px), pendenze lungo la traccia e modello valanghivo
      // (zone di distacco + scorrimento) nei 600 m attorno.
      const job = await analyzeTerrainInWorker({ ascent: ascentCoords, descent: descentCoords }, ctrl.signal);
      let next: { ascent: TerrainPoint[]; descent: TerrainPoint[] } | null = null;
      let grid: number | null = null;
      let mod: { cellM: number; zones: number; image: ModelImage | null } | null = null;
      if (job) {
        grid = job.demM;
        next = { ascent: job.ascent, descent: job.descent };
        mod = job.modelM != null ? { cellM: job.modelM, zones: job.zones, image: job.image } : null;
      } else if (!ctrl.signal.aborted) {
        // Ripiego: DEM AWS z13 (~15 m), passo di 30 m.
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const [x, y] of all) {
          w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
        }
        const pad = 0.003;
        const bbox = { west: w - pad, east: e + pad, south: s - pad, north: n + pad };
        const sampler = (await demSamplerForBbox(bbox, 13)) ?? (await demSamplerForBbox(bbox, 12));
        if (sampler) {
          next = {
            ascent: ascentCoords && ascentCoords.length >= 2 ? analyzeTrack(sampler, ascentCoords) : [],
            descent: descentCoords && descentCoords.length >= 2 ? analyzeTrack(sampler, descentCoords) : [],
          };
        }
      }
      // Il vento arriva quando arriva: non deve trattenere l'analisi del terreno.
      void windP.then((w) => {
        if (alive) setWind(w);
      });
      const bul = await bulP;
      if (!alive) return;
      if (!next) {
        setStatus("error");
        return;
      }
      setGridM(grid);
      setModel(mod);
      setPoints(next);
      const b = bul?.point?.bulletin;
      setBulletin(b ? { input: bulletinToInput(b), label: `${bul?.point?.region?.name ?? b.regionName} · grado max ${b.maxDanger ?? "—"}` } : null);
      setStatus("ready");
    })();
    return () => {
      alive = false;
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    onTerrain?.(status === "ready" ? points : null, status);
  }, [points, status, onTerrain]);

  const summary = useMemo(() => (points ? summarizeTerrain([...points.ascent, ...points.descent]) : null), [points]);
  const sections = useMemo<{ ascent: RiskSection[]; descent: RiskSection[] } | null>(
    () => (points && bulletin ? { ascent: riskSections(bulletin.input, points.ascent, { wind }), descent: riskSections(bulletin.input, points.descent, { wind }) } : null),
    [points, bulletin, wind],
  );
  const overall = sections ? overallRisk([...sections.ascent, ...sections.descent]) : null;

  useEffect(() => {
    if (!colorOn || !sections) {
      onRiskSegments(null);
      return;
    }
    onRiskSegments(
      [...sections.ascent, ...sections.descent].map((s) => ({ coordinates: s.coordinates, color: RISK_COLORS[s.level], surface: "unknown" })),
    );
  }, [colorOn, sections, onRiskSegments]);

  useEffect(() => {
    onModelImage?.(modelOn && status === "ready" ? (model?.image ?? null) : null);
  }, [modelOn, model, status, onModelImage]);

  if (status === "idle") return null;
  if (status === "loading") return <p className="text-[11.5px] text-[color:var(--hmr-muted)]">Analizzo i versanti lungo la traccia…</p>;
  if (status === "error" || !summary || !points) return <p className="text-[11.5px] text-[color:var(--hmr-muted)]">Analisi del terreno non disponibile (DEM non raggiungibile).</p>;

  const total = summary.slope_km.reduce((a, b) => a + b, 0) || 1;
  const flagged = sections
    ? [
        ...sections.ascent.map((s) => ({ ...s, leg: "Salita" })),
        ...sections.descent.map((s) => ({ ...s, leg: "Discesa" })),
      ].filter((s) => s.level >= 3 && s.kmEnd - s.kmStart >= 0.03).sort((a, b) => b.level - a.level)
    : [];
  const steep = [
    ...steepSectionsOfPoints(points.ascent).map((s) => ({ ...s, leg: "Salita" })),
    ...steepSectionsOfPoints(points.descent).map((s) => ({ ...s, leg: "Discesa" })),
  ];
  const kmOver = (min: number) => steep.reduce((t, s) => t + (s.maxSlope >= min ? s.lengthM : 0), 0) / 1000;
  const legs = [
    { name: "Salita", pts: points.ascent },
    { name: "Discesa", pts: points.descent },
  ].filter((l) => l.pts.length > 1);
  const fmtKm = (km: number) => (km >= 0.995 ? `${km.toFixed(1)} km` : `${Math.round(km * 10) * 100} m`);
  const flaggedShown = flagged.slice(0, 3);

  const riskItem = (s: (typeof flagged)[number], i: number) => (
    <li key={i} className="flex items-start gap-1.5">
      <span className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: RISK_COLORS[s.level] }} />
      <span>
        {s.leg} km {s.kmStart.toFixed(2)}–{s.kmEnd.toFixed(2)} · terreno fino a {Math.round(s.maxSlope)}° · pericolo {s.level}/5 {RISK_LABELS[s.level]}
        {s.reasons.length ? <span className="text-[color:var(--hmr-muted)]"> · {s.reasons.join(", ")}</span> : null}
      </span>
    </li>
  );

  return (
    <section className="space-y-2.5 rounded-lg border border-[color:var(--hmr-border)] p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p className="font-medium">Terreno valanghivo</p>
        {overall ? (
          <span className="rounded-full px-2.5 py-1 text-[12px] font-semibold" style={{ background: RISK_COLORS[overall], color: overall <= 3 ? "#111" : "#fff" }}>
            Pericolo traccia {overall}/5 · {RISK_LABELS[overall]}
          </span>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] text-[color:var(--hmr-muted)]">Pendenza del terreno (linea di caduta) lungo la traccia</div>
        <p className="text-[12.5px]">
          <b>Max {summary.max_slope ?? "—"}°</b> · ≥30°: <b>{fmtKm(kmOver(30))}</b> · ≥35°: <b>{fmtKm(kmOver(35))}</b> · ≥40°: <b>{fmtKm(kmOver(40))}</b>
        </p>
        <div className="flex h-3 overflow-hidden rounded-full" role="img" aria-label="Distribuzione della pendenza del terreno">
          {SLOPE_CLASSES.map((c, i) => (
            <div key={c.label} style={{ width: `${(summary.slope_km[i] / total) * 100}%`, background: c.color }} title={`${c.label}: ${summary.slope_km[i].toFixed(2)} km`} aria-label={`${c.label}: ${summary.slope_km[i].toFixed(2)} km`} />
          ))}
        </div>
        <ul className="flex flex-wrap gap-x-3 text-[11px] text-[color:var(--hmr-muted)]">
          {SLOPE_CLASSES.map((c, i) => (
            <li key={c.label} className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: c.color }} />
              {c.label} {summary.slope_km[i].toFixed(1)} km
            </li>
          ))}
        </ul>
        <InfoButton label="Legenda pendenze" title="Classi di pendenza" subtitle="Pendenza del terreno (linea di caduta) lungo la traccia">
          <ul className="space-y-2">
            {SLOPE_CLASSES.map((c, i) => (
              <li key={c.label} className="flex items-center gap-2.5 text-[13px]">
                <span aria-hidden="true" className="inline-block h-4 w-4 shrink-0 rounded-sm border border-[color:var(--hmr-border)]" style={{ background: c.color }} />
                <span className="font-medium">{c.label}</span>
                <span className="ml-auto text-right text-[color:var(--hmr-muted)]">
                  {((summary.slope_km[i] / total) * 100).toFixed(0)}% · {summary.slope_km[i].toFixed(2)} km
                </span>
              </li>
            ))}
          </ul>
        </InfoButton>
        {legs.map((l) => (
          <div key={l.name}>
            {legs.length > 1 ? <div className="text-[11px] text-[color:var(--hmr-muted)]">{l.name}</div> : null}
            <V2SlopeProfile points={l.pts} compact />
          </div>
        ))}
      </div>

      <ul className="space-y-0.5 text-[11px]">
        <li title={summary.modelled ? "Tratti raggiunti dallo scorrimento simulato da una zona di distacco più ripida a monte" : "Tratti in piano o poco ripidi sotto un pendio ≥ 30° da cui una valanga può arrivare (angolo ≥ 22°)"}>
          Sotto pendii ripidi a monte: <b>{summary.exposed_above_km.toFixed(2)} km</b>
          {summary.max_pressure_kpa >= 3 ? <> · pressione d&apos;impatto stimata <b>{summary.max_pressure_kpa >= 30 ? "oltre 30 kPa" : "3–30 kPa"}</b></> : null}
        </li>
        {summary.modelled && summary.max_runout_m > 0 ? (
          <li title="Se il pendio si stacca sotto gli sci: corsa simulata più lunga da un punto della traccia">
            Corsa a valle più lunga: <b>{Math.round(summary.max_runout_m / 10) * 10} m</b> ({Math.round(summary.max_runout_drop_m / 10) * 10} m di dislivello)
          </li>
        ) : null}
        {summary.modelled ? (
          <li title="Pendii ripidi con canale, salto di roccia o arresto brusco sul percorso di una valanga staccata dalla traccia">
            Con trappole a valle: <b>{summary.trap_km.toFixed(2)} km</b>
          </li>
        ) : null}
        <li title="Canali e conche: la neve si accumula e il seppellimento è più profondo">
          In canali o conche: <b>{summary.gully_km.toFixed(2)} km</b>
        </li>
        {summary.max_steep_area > 0 ? (
          <li>
            Pendio ≥ 30° più grande: <b>{summary.max_steep_area >= 10_000 ? `${(summary.max_steep_area / 10_000).toFixed(1)} ha` : `${Math.round(summary.max_steep_area / 100) * 100} m²`}</b>
          </li>
        ) : null}
      </ul>

      <InfoButton label="Cosa significano" title="Esposizione al terreno valanghivo">
        <dl className="space-y-2.5 text-[13px]">
          <div>
            <dt className="font-semibold">Sotto pendii ripidi a monte</dt>
            <dd className="text-[color:var(--hmr-muted)]">
              {summary.modelled
                ? "Tratti raggiunti dallo scorrimento simulato da una zona di distacco più ripida a monte"
                : "Tratti in piano o poco ripidi sotto un pendio ≥ 30° da cui una valanga può arrivare (angolo ≥ 22°)"}
            </dd>
          </div>
          {summary.modelled && summary.max_runout_m > 0 ? (
            <div>
              <dt className="font-semibold">Corsa a valle più lunga</dt>
              <dd className="text-[color:var(--hmr-muted)]">Se il pendio si stacca sotto gli sci: corsa simulata più lunga da un punto della traccia</dd>
            </div>
          ) : null}
          {summary.modelled ? (
            <div>
              <dt className="font-semibold">Con trappole a valle</dt>
              <dd className="text-[color:var(--hmr-muted)]">Pendii ripidi con canale, salto di roccia o arresto brusco sul percorso di una valanga staccata dalla traccia</dd>
            </div>
          ) : null}
          <div>
            <dt className="font-semibold">In canali o conche</dt>
            <dd className="text-[color:var(--hmr-muted)]">Canali e conche: la neve si accumula e il seppellimento è più profondo</dd>
          </div>
        </dl>
      </InfoButton>

      <InfoButton
        label={`Profilo, ${steep.length} ${steep.length === 1 ? "tratto ripido" : "tratti ripidi"} ed esposizioni`}
        icon="mountain"
        title="Pendenza del terreno lungo la traccia"
        subtitle={gridM ? `DEM Mapterhorn, griglia ${gridM.toFixed(1)} m · un campione ogni 5 m` : "DEM di ripiego (~15 m) · un campione ogni 30 m"}
        wide
      >
        <div className="space-y-4">
          {legs.map((l) => (
            <div key={l.name}>
              <h3 className="mb-1 text-[13px] font-semibold">{legs.length > 1 ? `${l.name}: ` : ""}profilo della pendenza</h3>
              <V2SlopeProfile points={l.pts} />
            </div>
          ))}

          <div>
            <h3 className="mb-1 text-[13px] font-semibold">Tratti ripidi (≥ 30°)</h3>
            {steep.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] border-collapse text-[12px]">
                  <thead className="text-left text-[11px] text-[color:var(--hmr-muted)]">
                    <tr>
                      <th className="py-1 pr-2 font-medium">Tratta</th>
                      <th className="py-1 pr-2 font-medium">km</th>
                      <th className="py-1 pr-2 text-right font-medium">Lung.</th>
                      <th className="py-1 pr-2 text-right font-medium">Max</th>
                      <th className="py-1 pr-2 text-right font-medium">Media</th>
                      <th className="py-1 font-medium">Esp.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {steep.map((s, i) => (
                      <tr key={i} className="border-t border-[color:var(--hmr-border)]/60">
                        <td className="py-1 pr-2">{s.leg}</td>
                        <td className="py-1 pr-2 whitespace-nowrap">{s.kmStart.toFixed(2)}–{s.kmEnd.toFixed(2)}</td>
                        <td className="py-1 pr-2 text-right">{Math.round(s.lengthM)} m</td>
                        <td className="py-1 pr-2 text-right whitespace-nowrap">
                          <span className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: SLOPE_COLOR_CLASSES[slopeClassIndex(s.maxSlope)].color }} />
                          <b>{Math.round(s.maxSlope)}°</b>
                        </td>
                        <td className="py-1 pr-2 text-right">{Math.round(s.meanSlope)}°</td>
                        <td className="py-1">{s.aspect ? ASPECT_IT[s.aspect] : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[12px] text-[color:var(--hmr-muted)]">Nessun tratto sopra i 30°.</p>
            )}
            <p className="mt-1 text-[11px] text-[color:var(--hmr-muted)]">
              Soglie {SLOPE_BREAKS.join("/")}°. Si contano solo tratti lunghi almeno 12 m; buchi sotto i 10 m sono uniti.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <AspectRose all={summary.aspect_km} steep={summary.aspect_km_steep} />
            <p className="text-[12px] text-[color:var(--hmr-muted)]">Esposizioni del terreno attraversato: spicchio azzurro = km su pendii ≥ 15°, rosso = km su pendii ≥ 30°.</p>
          </div>

          {flagged.length ? (
            <div>
              <h3 className="mb-1 text-[13px] font-semibold">Tratti a rischio con il bollettino ({flagged.length})</h3>
              <ul className="space-y-0.5">{flagged.map(riskItem)}</ul>
            </div>
          ) : null}

          <p className="text-[11.5px] leading-snug text-[color:var(--hmr-muted)]">
            Metodo: la pendenza è quella del TERRENO, cioè il modulo del gradiente del DEM nella direzione di massima pendenza (kernel di
            Horn 3×3, scala Mercatore), non la pendenza nella direzione di marcia. Un campione ogni 5 m; ogni valore è il massimo entro
            ±10 m dalla linea, per tenere conto dell&apos;imprecisione del disegno. Dove il DEM è a 10 m (gran parte dell&apos;Italia) il
            dettaglio reale è inferiore alla griglia mostrata. Fonte: © Mapterhorn.
          </p>
          {model ? (
            <div className="space-y-1 text-[11.5px] leading-snug text-[color:var(--hmr-muted)]">
              <h3 className="text-[13px] font-semibold text-[color:var(--hmr-text)]">Modello valanghivo del terreno</h3>
              <p>
                <b>Zone di distacco</b>: celle con pendenza fra circa 28° e 60° e terreno non troppo accidentato, raggruppate per
                esposizione (approccio di Veitinger et al. 2016 e Bühler et al. 2018, parametri non calibrati sulla zona).
              </p>
              <p>
                <b>Scorrimento</b>: da ogni zona la massa è instradata a valle con il metodo Flow-Py (D&apos;Amboise et al. 2022):
                si divide fra le celle più basse, tende a proseguire dritta e si ferma dove l&apos;angolo di percorrenza dal distacco
                scende a 25°. La linea d&apos;energia dà velocità e pressione d&apos;impatto (ρ·v², neve a 300 kg/m³): sono limiti superiori, per
                questo la pressione è data per classi (pochi kPa bastano a travolgere una persona, 30 kPa distruggono un edificio in muratura).
              </p>
              <p>
                <b>A valle</b>: da ogni punto ripido della traccia si simula un distacco e si segue il percorso principale: lunghezza,
                dislivello, velocità (modello Perla-Cheng-McClung) e trappole del terreno (canale, salto di roccia, arresto brusco).
              </p>
              <p>
                <b>Bollettino</b>: un pendio a monte pesa con grado 3 o più; con grado 2 solo se il distacco è entro 60 m dalla
                traccia; con grado 1 conta il punto in cui si è (regola dell&apos;area da valutare dei metodi di riduzione).
              </p>
              <p>
                <b>Pericolo della traccia</b>: 5 livelli dal punteggio potenziale del grado ÷ fattori di riduzione (pendenza,
                esposizione e quota del bollettino, dimensione del pendio, trappole). Scelte prudenti: vicino al confine fra due
                esposizioni vale la peggiore; il livello 1 richiede metà del rischio residuo ammesso dal metodo.
              </p>
              <p>
                <b>Vento</b>: oltre al problema &quot;neve ventata&quot; del bollettino, con vento previsto oggi a 3000 m sopra
                25 km/h i pendii ripidi sottovento salgono di mezzo livello, di uno intero sopra 50 km/h. Non vede il vento dei
                giorni scorsi né gli effetti locali di creste e canali.
              </p>
              <p>
                Limiti: nessun dato su manto nevoso, vento e bosco (in bosco fitto i distacchi sono sovrastimati); solo valanga
                densa, senza componente polverosa; griglia di {Math.round(model.cellM)} m, quindi canalini stretti e piccoli salti
                possono sfuggire.
              </p>
            </div>
          ) : null}
        </div>
      </InfoButton>

      {model?.image ? (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="h-5 w-5 accent-[color:var(--hmr-accent)]" checked={modelOn} onChange={(e) => setModelOn(e.target.checked)} />
          Mostra distacchi e scorrimento sulla mappa
        </label>
      ) : null}
      {modelOn && model?.image ? (
        <ul className="flex flex-wrap gap-x-3 text-[11px] text-[color:var(--hmr-muted)]">
          <li className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ border: "1.5px solid #fff", outline: "1px solid #0f172a" }} />
            zona di distacco (contorno)
          </li>
          {[
            ["#0ea5e9", "scorrimento"],
            ["#1e40af", "scorrimento oltre 30 kPa"],
          ].map(([c, l]) => (
            <li key={l} className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: c }} />
              {l}
            </li>
          ))}
        </ul>
      ) : null}

      {bulletin ? (
        <>
          <p className="text-[11px] text-[color:var(--hmr-muted)]">
            Bollettino: {bulletin.label}
            {wind ? ` · vento da ${ASPECT_IT[ASPECT_ORDER[Math.round(wind.fromDeg / 45) % 8]]} fino a ${Math.round(wind.kmh / 5) * 5} km/h a 3000 m: pendii sottovento caricati` : " · vento in quota debole o non disponibile"}
          </p>
          <ul className="flex flex-wrap gap-x-2.5 text-[11px] text-[color:var(--hmr-muted)]" aria-label="Livelli di pericolo della traccia">
            {([1, 2, 3, 4, 5] as RiskLevel[]).map((l) => (
              <li key={l} className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full" style={{ background: RISK_COLORS[l] }} />
                {l} {RISK_LABELS[l]}
              </li>
            ))}
          </ul>
          {flagged.length ? (
            <ul className="space-y-0.5">
              {flaggedShown.map(riskItem)}
              {flagged.length > flaggedShown.length ? (
                <li className="text-[11px] text-[color:var(--hmr-muted)]">+ altri {flagged.length - flaggedShown.length} nel dettaglio</li>
              ) : null}
            </ul>
          ) : (
            <p className="text-[11px]">Nessun tratto da livello 3 in su con il bollettino di oggi.</p>
          )}
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-[color:var(--hmr-accent)]" checked={colorOn} onChange={(e) => setColorOn(e.target.checked)} />
            Colora la traccia per pericolo (5 livelli)
          </label>
        </>
      ) : (
        <p className="text-[11px] text-[color:var(--hmr-muted)]">Nessun bollettino per la zona oggi: mostro solo pendenze ed esposizioni.</p>
      )}
      <p className="text-[11px] leading-snug text-[color:var(--hmr-faint)]">
        Calcolo indicativo (pendenza del terreno dal DEM, metodo di riduzione semplificato sul bollettino del punto di partenza;
        {model ? ` zone di distacco e scorrimento simulati su griglia di ${Math.round(model.cellM)} m, ${model.zones} zone nell'area` : " pendii a monte entro 500 m"}).
        Il modello conosce il terreno, non il manto nevoso né il bosco. Non sostituisce la valutazione sul posto né la formazione.
      </p>
    </section>
  );
}
