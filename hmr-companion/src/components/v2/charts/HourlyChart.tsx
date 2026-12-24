"use client";

import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { bandPath, dayShort, extent, linePath, linearScale, nearestIndex, niceTicks, timeMs, timeTicks } from "./chart-math";

export type ChartSeries = {
  id: string;
  label: string;
  /** Colore CSS (es. `var(--hmr-accent)`). */
  color: string;
  kind: "line" | "dashed" | "bar";
  values: readonly (number | null)[];
  digits?: number;
};

export type ChartBand = { label: string; color: string; lo: readonly (number | null)[]; hi: readonly (number | null)[] };
export type ChartRef = { y: number; label: string };
export type ChartSpan = { from: string; to: string; label: string };

type Props = {
  /** `YYYY-MM-DDTHH:MM`, ordinate e a passo regolare (orario). */
  times: readonly string[];
  series: readonly ChartSeries[];
  band?: ChartBand;
  /** Linee orizzontali di riferimento (0 °C, quota massima…). */
  refs?: readonly ChartRef[];
  /** Intervalli evidenziati (es. ore in cammino). */
  spans?: readonly ChartSpan[];
  unit: string;
  yMin?: number;
  yMax?: number;
  ariaLabel: string;
  height?: number;
  /** Riga extra nel tooltip per l'ora `i` (es. probabilità). */
  extra?: (i: number) => string | null;
};

const W = 360;
const M = { l: 38, r: 8, t: 8, b: 22 };

function fmt(v: number, digits: number): string {
  return v.toLocaleString("it-IT", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/**
 * Grafico orario SVG compatto: linee, barre, banda min–max, riferimenti e intervalli.
 * Tooltip e cursore al passaggio/tocco e con le frecce da tastiera.
 */
export default function HourlyChart({ times, series, band, refs = [], spans = [], unit, yMin, yMax, ariaLabel, height = 150, extra }: Props) {
  const uid = useId();
  const [hover, setHover] = useState<number | null>(null);
  const n = times.length;
  const H = height;
  const plotW = W - M.l - M.r;
  const plotH = H - M.t - M.b;

  const geo = useMemo(() => {
    const hasBars = series.some((s) => s.kind === "bar");
    const ext = extent([...series.map((s) => s.values), ...(band ? [band.lo, band.hi] : []), refs.map((r) => r.y), hasBars ? [0] : []]);
    const [lo0, hi0] = ext ?? [0, 1];
    const t = niceTicks(yMin ?? lo0, yMax ?? hi0, 4);
    const dMin = yMin ?? t.min;
    const dMax = yMax ?? t.max;
    const y = linearScale(dMin, dMax, M.t + plotH, M.t);
    const x = (i: number) => M.l + ((i + 0.5) / Math.max(1, n)) * plotW;
    return { ticks: t.ticks.filter((v) => v >= dMin - 1e-9 && v <= dMax + 1e-9), y, x, dMin, dMax };
  }, [series, band, refs, yMin, yMax, n, plotH, plotW]);

  const ms = useMemo(() => times.map(timeMs), [times]);
  const stepMs = n > 1 && Number.isFinite(ms[1] - ms[0]) && ms[1] > ms[0] ? ms[1] - ms[0] : 3_600_000;
  const xs = useMemo(() => times.map((_, i) => geo.x(i)), [times, geo]);
  const xticks = useMemo(() => timeTicks(times, n > 30 ? 12 : 6), [times, n]);

  if (n < 2) return null;

  const spanX = (iso: string) => {
    const f = (timeMs(iso) - ms[0]) / stepMs;
    return Math.min(M.l + plotW, Math.max(M.l, M.l + ((f + 0.5) / n) * plotW));
  };

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width === 0) return;
    const vx = ((e.clientX - r.left) / r.width) * W;
    setHover(nearestIndex(xs, vx));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      setHover((h) => Math.min(n - 1, Math.max(0, (h ?? (e.key === "ArrowRight" ? -1 : n)) + (e.key === "ArrowRight" ? 1 : -1))));
    } else if (e.key === "Escape") setHover(null);
  };

  const barW = Math.max(1.5, (plotW / n) * 0.72);
  const baseY = geo.y(Math.max(geo.dMin, Math.min(0, geo.dMax)));
  const hi = hover != null && hover < n ? hover : null;
  const frac = hi != null ? (xs[hi] - M.l) / plotW : 0;
  const tipStyle =
    hi != null
      ? { left: `${(xs[hi] / W) * 100}%`, transform: frac > 0.62 ? "translateX(calc(-100% - 8px))" : "translateX(8px)" }
      : undefined;

  return (
    <div className="relative select-none">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-pan-y"
        role="img"
        aria-label={ariaLabel}
        tabIndex={0}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        {spans.map((s, k) => {
          const x0 = spanX(s.from);
          const x1 = spanX(s.to);
          return x1 > x0 ? (
            <g key={`${uid}-sp${k}`}>
              <rect x={x0} y={M.t} width={x1 - x0} height={plotH} style={{ fill: "var(--hmr-accent)", opacity: 0.1 }} />
              <text x={x0 + 3} y={M.t + 11} fontSize={11} style={{ fill: "var(--hmr-muted)" }}>
                {s.label}
              </text>
            </g>
          ) : null;
        })}

        {geo.ticks.map((v) => (
          <g key={`${uid}-g${v}`}>
            <line x1={M.l} x2={W - M.r} y1={geo.y(v)} y2={geo.y(v)} style={{ stroke: "var(--hmr-border)", opacity: 0.55 }} strokeWidth={1} />
            <text x={M.l - 4} y={geo.y(v) + 3} fontSize={11} textAnchor="end" style={{ fill: "var(--hmr-muted)" }}>
              {fmt(v, 0)}
            </text>
          </g>
        ))}
        {xticks.map((t) => (
          <g key={`${uid}-x${t.index}`}>
            {t.major ? <line x1={xs[t.index]} x2={xs[t.index]} y1={M.t} y2={M.t + plotH} style={{ stroke: "var(--hmr-border)" }} strokeWidth={1} /> : null}
            <text x={xs[t.index]} y={H - 6} fontSize={11} textAnchor="middle" style={{ fill: "var(--hmr-muted)" }}>
              {t.label}
            </text>
          </g>
        ))}

        {band ? <path d={bandPath(xs, band.lo, band.hi)} style={{ fill: band.color, opacity: 0.16 }} /> : null}

        {refs.map((r) =>
          r.y >= geo.dMin && r.y <= geo.dMax ? (
            <g key={`${uid}-r${r.label}${r.y}`}>
              <line x1={M.l} x2={W - M.r} y1={geo.y(r.y)} y2={geo.y(r.y)} strokeDasharray="4 3" strokeWidth={1.25} style={{ stroke: "var(--hmr-muted)" }} />
              <text x={W - M.r - 2} y={geo.y(r.y) - 3} fontSize={11} textAnchor="end" style={{ fill: "var(--hmr-muted)" }}>
                {r.label}
              </text>
            </g>
          ) : null,
        )}

        {series.map((s) =>
          s.kind === "bar" ? (
            <g key={s.id} style={{ fill: s.color }}>
              {s.values.map((v, i) => {
                if (v == null || v <= 0) return null;
                const top = geo.y(Math.min(v, geo.dMax));
                return <rect key={i} x={xs[i] - barW / 2} y={top} width={barW} height={Math.max(1, baseY - top)} rx={1.5} />;
              })}
            </g>
          ) : (
            <path
              key={s.id}
              d={linePath(s.values.map((v, i) => ({ x: xs[i], y: v == null ? null : geo.y(v) })))}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={s.kind === "dashed" ? "5 3" : undefined}
              style={{ stroke: s.color }}
            />
          ),
        )}

        {hi != null ? (
          <g pointerEvents="none">
            <line x1={xs[hi]} x2={xs[hi]} y1={M.t} y2={M.t + plotH} strokeWidth={1} style={{ stroke: "var(--hmr-text)", opacity: 0.55 }} />
            {series.map((s) => {
              const v = s.values[hi];
              return s.kind !== "bar" && v != null ? (
                <circle key={s.id} cx={xs[hi]} cy={geo.y(v)} r={3.5} strokeWidth={2} style={{ fill: s.color, stroke: "var(--hmr-surface, var(--hmr-bg))" }} />
              ) : null;
            })}
          </g>
        ) : null}
      </svg>

      {hi != null ? (
        <div
          className="pointer-events-none absolute top-1 z-10 min-w-[7rem] rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface,var(--hmr-bg))] px-2 py-1 text-[11px] shadow-lg"
          style={tipStyle}
          role="status"
        >
          <p className="font-semibold tabular-nums">
            {dayShort(times[hi].slice(0, 10))} · {times[hi].slice(11, 16)}
          </p>
          {series.map((s) => {
            const v = s.values[hi];
            return (
              <p key={s.id} className="flex items-center gap-1.5 tabular-nums">
                <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className="text-[color:var(--hmr-muted)]">{s.label}</span>
                <b className="ml-auto pl-2">{v == null ? "—" : `${fmt(v, s.digits ?? 0)} ${unit}`}</b>
              </p>
            );
          })}
          {band && band.lo[hi] != null && band.hi[hi] != null ? (
            <p className="tabular-nums text-[color:var(--hmr-muted)]">
              {band.label} {fmt(band.lo[hi] as number, 0)}…{fmt(band.hi[hi] as number, 0)} {unit}
            </p>
          ) : null}
          {extra?.(hi) ? <p className="text-[color:var(--hmr-muted)]">{extra(hi)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
