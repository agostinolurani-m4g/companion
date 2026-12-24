"use client";

import { useMemo, useState } from "react";
import { SLOPE_BREAKS, SLOPE_COLOR_CLASSES } from "@/lib/slope/classes";
import type { TerrainPoint } from "@/lib/ski-terrain";

type Props = {
  /** Punti di analisi del terreno (km, pendenza del terreno nel corridoio). */
  points: TerrainPoint[];
  /** Sparkline senza assi né tooltip. */
  compact?: boolean;
  className?: string;
};

type P = { km: number; slope: number; ele: number | null };

/** Riduce a ~`n` punti tenendo il massimo di ogni gruppo: i picchi ripidi non si perdono. */
function downsample(pts: P[], n: number): P[] {
  if (pts.length <= n) return pts;
  const size = pts.length / n;
  const out: P[] = [];
  for (let i = 0; i < n; i++) {
    let best = pts[Math.floor(i * size)];
    for (let j = Math.floor(i * size); j < Math.min(pts.length, Math.floor((i + 1) * size)); j++) if (pts[j].slope > best.slope) best = pts[j];
    out.push(best);
  }
  return out;
}

/**
 * Profilo della pendenza del TERRENO (linea di caduta) lungo la traccia: gradi in funzione dei km,
 * con le fasce di classe 30/35/40/45° sullo sfondo. Il colore della fascia non è l'unico segnale:
 * le soglie hanno etichetta numerica sull'asse.
 */
export default function V2SlopeProfile({ points, compact, className }: Props) {
  const data = useMemo<P[]>(
    () => downsample(points.filter((p) => p.slope != null).map((p) => ({ km: p.km, slope: p.slope as number, ele: p.ele })), compact ? 120 : 400),
    [points, compact],
  );
  const [hover, setHover] = useState<number | null>(null);
  if (data.length < 2) return null;

  const W = 320;
  const H = compact ? 36 : 150;
  const L = compact ? 0 : 30;
  const R = compact ? 0 : 6;
  const T = compact ? 2 : 8;
  const B = compact ? 2 : 20;
  const kmMax = data[data.length - 1].km || 1;
  const yMax = Math.max(50, Math.ceil(Math.max(...data.map((d) => d.slope)) / 5) * 5);
  const x = (km: number) => L + (km / kmMax) * (W - L - R);
  const y = (s: number) => T + (1 - Math.min(s, yMax) / yMax) * (H - T - B);
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(d.km).toFixed(1)},${y(d.slope).toFixed(1)}`).join("");
  const area = `${line}L${x(data[data.length - 1].km).toFixed(1)},${y(0)}L${x(data[0].km).toFixed(1)},${y(0)}Z`;

  const bands = SLOPE_BREAKS.map((b, i) => ({
    from: b,
    to: i + 1 < SLOPE_BREAKS.length ? SLOPE_BREAKS[i + 1] : yMax,
    color: SLOPE_COLOR_CLASSES[i + 1].color,
  })).filter((b) => b.from < yMax);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const km = ((((e.clientX - r.left) / r.width) * W - L) / (W - L - R)) * kmMax;
    let best = 0;
    for (let i = 1; i < data.length; i++) if (Math.abs(data[i].km - km) < Math.abs(data[best].km - km)) best = i;
    setHover(best);
  };
  const h = hover != null ? data[hover] : null;
  const max = data.reduce((a, d) => (d.slope > a.slope ? d : a), data[0]);

  return (
    <div className={className}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block w-full touch-pan-y"
        role="img"
        aria-label={`Profilo della pendenza del terreno, massimo ${Math.round(max.slope)}° al km ${max.km.toFixed(2)}`}
        onPointerMove={compact ? undefined : onMove}
        onPointerDown={compact ? undefined : onMove}
        onPointerLeave={compact ? undefined : () => setHover(null)}
      >
        {bands.map((b) => (
          <rect key={b.from} x={L} width={W - L - R} y={y(b.to)} height={Math.max(0, y(b.from) - y(b.to))} fill={b.color} opacity={compact ? 0.28 : 0.2} />
        ))}
        {!compact &&
          [0, ...SLOPE_BREAKS].filter((v) => v <= yMax).map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--hmr-border)" strokeWidth={0.6} strokeDasharray={v === 0 ? undefined : "2 3"} />
              <text x={L - 4} y={y(v) + 3} textAnchor="end" fontSize={11} fill="var(--hmr-muted)">{v}°</text>
            </g>
          ))}
        {!compact &&
          Array.from({ length: Math.min(6, Math.floor(kmMax) + 1) }, (_, i) => {
            const step = kmMax <= 5 ? 1 : Math.ceil(kmMax / 5);
            return i * step <= kmMax ? i * step : null;
          }).map((k) =>
            k == null ? null : (
              <text key={k} x={x(k)} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--hmr-muted)">{k} km</text>
            ),
          )}
        <path d={area} fill="var(--hmr-accent)" opacity={0.12} />
        <path d={line} fill="none" stroke="var(--hmr-accent)" strokeWidth={compact ? 1.2 : 1.6} strokeLinejoin="round" strokeLinecap="round" />
        {!compact && (
          <>
            <circle cx={x(max.km)} cy={y(max.slope)} r={3} fill="var(--hmr-accent)" stroke="var(--hmr-surface, var(--hmr-bg))" strokeWidth={2} />
            <text x={Math.min(W - R - 2, Math.max(L + 14, x(max.km)))} y={y(max.slope) - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="currentColor">
              {Math.round(max.slope)}°
            </text>
          </>
        )}
        {h && !compact && (
          <g>
            <line x1={x(h.km)} x2={x(h.km)} y1={T} y2={H - B} stroke="currentColor" strokeWidth={0.8} opacity={0.5} />
            <circle cx={x(h.km)} cy={y(h.slope)} r={3.5} fill="var(--hmr-accent)" stroke="var(--hmr-surface, var(--hmr-bg))" strokeWidth={2} />
          </g>
        )}
      </svg>
      {!compact && (
        <p className="mt-1 min-h-[1.25rem] text-[12px] text-[color:var(--hmr-muted)]" aria-live="polite">
          {h
            ? `km ${h.km.toFixed(2)} · pendenza ${Math.round(h.slope)}°${h.ele != null ? ` · ${Math.round(h.ele)} m` : ""}`
            : "Tocca il grafico per leggere un punto."}
        </p>
      )}
    </div>
  );
}
