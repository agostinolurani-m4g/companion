"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { StoredCoord } from "@/lib/track-coords";

export type ElevationBand = {
  fromKm: number;
  toKm: number;
  color: string;
  label?: string;
};

export type ElevationMarker = {
  km: number;
  kind: "climb" | "stage" | "water" | "shelter" | "push";
  label: string;
};

export type ElevationRangeSelection = {
  fromKm: number;
  toKm: number;
  gainM: number;
  lossM: number;
  avgGradePct: number;
  bounds: [number, number, number, number];
};

type Props = {
  coords: StoredCoord[];
  hoverKm: number | null;
  onHoverKm: (km: number | null) => void;
  bands?: ElevationBand[];
  markers?: ElevationMarker[];
  /** Chiamato quando l'utente seleziona (trascina) o resetta (null) un segmento sul profilo. */
  onRangeSelect?: (range: ElevationRangeSelection | null) => void;
  className?: string;
};

const PAD = { l: 44, r: 12, t: 16, b: 22 };

function niceStep(range: number, target: number): number {
  const raw = range / Math.max(1, target);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

/** Profilo altimetrico interattivo con drag-to-zoom (sincronizzato con la mappa), bande tecniche, tappe, vette e POI. */
export default function ElevationProfile({
  coords,
  hoverKm,
  onHoverKm,
  bands = [],
  markers = [],
  onRangeSelect,
  className = "",
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 140 });
  const [zoomRange, setZoomRange] = useState<{ fromKm: number; toKm: number } | null>(null);
  const [dragRange, setDragRange] = useState<{ startKm: number; curKm: number } | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: Math.max(200, el.clientWidth), h: Math.max(90, el.clientHeight) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pts = useMemo(() => coords.filter((c) => c[2] != null) as [number, number, number, number][], [coords]);
  const fullKm = pts.length >= 2 ? pts[pts.length - 1]![3] || 1 : 1;

  // Se cambia la traccia, azzera lo zoom sul segmento
  useEffect(() => {
    setZoomRange(null);
    setDragRange(null);
  }, [fullKm, pts.length]);

  const viewMinKm = zoomRange ? Math.max(0, zoomRange.fromKm) : 0;
  const viewMaxKm = zoomRange ? Math.min(fullKm, zoomRange.toKm) : fullKm;

  const visiblePts = useMemo(() => {
    if (!zoomRange) return pts;
    const filtered = pts.filter((p) => p[3] >= viewMinKm - 0.02 && p[3] <= viewMaxKm + 0.02);
    return filtered.length >= 2 ? filtered : pts;
  }, [pts, zoomRange, viewMinKm, viewMaxKm]);

  const geom = useMemo(() => {
    if (visiblePts.length < 2) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const p of visiblePts) {
      if (p[2] < min) min = p[2];
      if (p[2] > max) max = p[2];
    }
    const span = Math.max(30, max - min);
    const yStep = niceStep(span, 3);
    let lo = Math.floor((min - span * 0.08) / yStep) * yStep;
    if (min >= 0 && lo < 0) lo = 0;
    const hi = Math.ceil((max + span * 0.08) / yStep) * yStep;
    const kmSpan = Math.max(0.05, viewMaxKm - viewMinKm);
    const xStep = niceStep(kmSpan, Math.max(3, Math.round(size.w / 110)));
    const iw = size.w - PAD.l - PAD.r;
    const ih = size.h - PAD.t - PAD.b;
    const x = (km: number) => PAD.l + ((km - viewMinKm) / kmSpan) * iw;
    const y = (m: number) => PAD.t + (1 - (m - lo) / (hi - lo)) * ih;
    let line = "";
    visiblePts.forEach((p, i) => {
      line += `${i === 0 ? "M" : "L"}${x(p[3]).toFixed(1)},${y(p[2]).toFixed(1)}`;
    });
    const firstKm = visiblePts[0]![3];
    const lastKm = visiblePts[visiblePts.length - 1]![3];
    const area = `${line}L${x(lastKm).toFixed(1)},${y(lo).toFixed(1)}L${x(firstKm).toFixed(1)},${y(lo).toFixed(1)}Z`;
    const yTicks: number[] = [];
    for (let v = lo; v <= hi + 1e-6; v += yStep) yTicks.push(v);
    const xTicks: number[] = [];
    const firstTick = Math.ceil(viewMinKm / xStep) * xStep;
    for (let v = firstTick; v <= viewMaxKm + 1e-6; v += xStep) xTicks.push(v);
    return { line, area, yTicks, xTicks, x, y, viewMinKm, viewMaxKm, kmSpan, lo, min, max };
  }, [visiblePts, size, viewMinKm, viewMaxKm]);

  const zoomStats = useMemo(() => {
    if (!zoomRange || visiblePts.length < 2) return null;
    let gain = 0;
    let loss = 0;
    for (let i = 1; i < visiblePts.length; i++) {
      const d = visiblePts[i]![2] - visiblePts[i - 1]![2];
      if (d > 0) gain += d;
      else loss += -d;
    }
    const distKm = Math.max(0.01, zoomRange.toKm - zoomRange.fromKm);
    const netM = visiblePts[visiblePts.length - 1]![2] - visiblePts[0]![2];
    const avgGradePct = Math.round((netM / (distKm * 1000)) * 1000) / 10;
    return { distKm, gainM: Math.round(gain), lossM: Math.round(loss), avgGradePct };
  }, [zoomRange, visiblePts]);

  const hover = useMemo(() => {
    if (!geom || hoverKm == null || hoverKm < viewMinKm || hoverKm > viewMaxKm) return null;
    let best = visiblePts[0]!;
    for (const p of visiblePts) {
      if (Math.abs(p[3] - hoverKm) < Math.abs(best[3] - hoverKm)) best = p;
    }
    return { km: best[3], ele: best[2], x: geom.x(best[3]), y: geom.y(best[2]) };
  }, [geom, hoverKm, visiblePts, viewMinKm, viewMaxKm]);

  const clientXToKm = (clientX: number): number | null => {
    if (!geom || !wrapRef.current) return null;
    const r = wrapRef.current.getBoundingClientRect();
    const px = clientX - r.left;
    const t = (px - PAD.l) / Math.max(1, size.w - PAD.l - PAD.r);
    return Math.max(geom.viewMinKm, Math.min(geom.viewMaxKm, geom.viewMinKm + t * geom.kmSpan));
  };

  const computeSelection = (fromKm: number, toKm: number): ElevationRangeSelection | null => {
    const seg = pts.filter((p) => p[3] >= fromKm - 0.02 && p[3] <= toKm + 0.02);
    if (seg.length < 2) return null;
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    let gain = 0, loss = 0;
    for (let i = 0; i < seg.length; i++) {
      const p = seg[i]!;
      w = Math.min(w, p[0]); e = Math.max(e, p[0]);
      s = Math.min(s, p[1]); n = Math.max(n, p[1]);
      if (i > 0) {
        const d = p[2] - seg[i - 1]![2];
        if (d > 0) gain += d;
        else loss += -d;
      }
    }
    const distKm = Math.max(0.01, toKm - fromKm);
    const netM = seg[seg.length - 1]![2] - seg[0]![2];
    const pad = 0.0015;
    return {
      fromKm,
      toKm,
      gainM: Math.round(gain),
      lossM: Math.round(loss),
      avgGradePct: Math.round((netM / (distKm * 1000)) * 1000) / 10,
      bounds: [w - pad, s - pad, e + pad, n + pad],
    };
  };

  const resetZoom = () => {
    setZoomRange(null);
    setDragRange(null);
    onRangeSelect?.(null);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const km = clientXToKm(e.clientX);
    if (km == null) return;
    draggingRef.current = true;
    setDragRange({ startKm: km, curKm: km });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const km = clientXToKm(e.clientX);
    if (km == null) return;
    onHoverKm(km);
    if (draggingRef.current) {
      setDragRange((prev) => (prev ? { ...prev, curKm: km } : null));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    if (dragRange) {
      const a = Math.min(dragRange.startKm, dragRange.curKm);
      const b = Math.max(dragRange.startKm, dragRange.curKm);
      setDragRange(null);
      if (b - a >= Math.max(0.08, fullKm * 0.01)) {
        setZoomRange({ fromKm: a, toKm: b });
        const sel = computeSelection(a, b);
        if (sel) onRangeSelect?.(sel);
      }
    }
  };

  return (
    <div
      ref={wrapRef}
      className={`relative h-full w-full cursor-crosshair select-none touch-none ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => {
        if (!draggingRef.current) onHoverKm(null);
      }}
      onDoubleClick={resetZoom}
      title="Trascina sul profilo per zoomare un tratto (doppio clic per resettare)"
    >
      {geom ? (
        <svg width={size.w} height={size.h} className="block" aria-label="Profilo altimetrico">
          {geom.yTicks.map((v) => (
            <g key={`y${v}`}>
              <line x1={PAD.l} x2={size.w - PAD.r} y1={geom.y(v)} y2={geom.y(v)} style={{ stroke: "var(--hmr-border)" }} />
              <text x={PAD.l - 6} y={geom.y(v) + 3.5} fontSize={10} style={{ fill: "var(--hmr-faint)" }} textAnchor="end">
                {Math.round(v)}
              </text>
            </g>
          ))}
          {geom.xTicks.map((v) => (
            <text key={`x${v}`} x={geom.x(v)} y={size.h - 6} fontSize={10} style={{ fill: "var(--hmr-faint)" }} textAnchor="middle">
              {v % 1 === 0 ? v : v.toFixed(1)} km
            </text>
          ))}
          <defs>
            <linearGradient id="v2-prof-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: "var(--hmr-accent)", stopOpacity: 0.32 }} />
              <stop offset="1" style={{ stopColor: "var(--hmr-accent)", stopOpacity: 0.03 }} />
            </linearGradient>
          </defs>
          <path d={geom.area} fill="url(#v2-prof-fill)" />
          {bands.map((b, idx) => {
            if (b.toKm < viewMinKm || b.fromKm > viewMaxKm) return null;
            const x0 = geom.x(Math.max(viewMinKm, b.fromKm));
            const x1 = geom.x(Math.min(viewMaxKm, b.toKm));
            const w = Math.max(2, x1 - x0);
            return (
              <g key={`band-${idx}`}>
                <rect x={x0} y={PAD.t} width={w} height={size.h - PAD.t - PAD.b} fill={b.color} opacity={0.16}>
                  {b.label ? <title>{b.label}</title> : null}
                </rect>
                <rect x={x0} y={size.h - PAD.b - 4} width={w} height={4} fill={b.color} opacity={0.85} />
              </g>
            );
          })}
          <path d={geom.line} fill="none" style={{ stroke: "var(--hmr-accent)" }} strokeWidth={1.6} strokeLinejoin="round" />
          {markers.map((m, idx) => {
            if (m.km < viewMinKm || m.km > viewMaxKm) return null;
            const mx = geom.x(m.km);
            if (m.kind === "stage") {
              return (
                <g key={`mk-${idx}`}>
                  <line x1={mx} x2={mx} y1={PAD.t} y2={size.h - PAD.b} stroke="#f59e0b" strokeWidth={1.2} strokeDasharray="3 2" />
                  <rect x={mx - 12} y={1} width={24} height={13} rx={4} fill="#f59e0b" />
                  <text x={mx} y={10.5} fontSize={8.5} fontWeight={700} fill="#111827" textAnchor="middle">
                    {m.label}
                  </text>
                </g>
              );
            }
            if (m.kind === "climb") {
              return (
                <g key={`mk-${idx}`}>
                  <rect x={mx - 13} y={2} width={26} height={12} rx={3} fill="#ef4444" opacity={0.9}>
                    <title>{m.label}</title>
                  </rect>
                  <text x={mx} y={10.5} fontSize={8} fontWeight={700} fill="#ffffff" textAnchor="middle">
                    {m.label.slice(0, 4)}
                  </text>
                </g>
              );
            }
            const col = m.kind === "water" ? "#38bdf8" : m.kind === "shelter" ? "#22c55e" : "#dc2626";
            return (
              <circle key={`mk-${idx}`} cx={mx} cy={PAD.t - 5} r={3} fill={col} stroke="var(--hmr-surface)" strokeWidth={1}>
                <title>{m.label}</title>
              </circle>
            );
          })}
          {dragRange ? (() => {
            const x0 = geom.x(Math.min(dragRange.startKm, dragRange.curKm));
            const x1 = geom.x(Math.max(dragRange.startKm, dragRange.curKm));
            return (
              <g>
                <rect x={x0} y={PAD.t} width={Math.max(1, x1 - x0)} height={size.h - PAD.t - PAD.b} fill="#38bdf8" opacity={0.22} />
                <line x1={x0} x2={x0} y1={PAD.t} y2={size.h - PAD.b} stroke="#38bdf8" strokeWidth={1.5} />
                <line x1={x1} x2={x1} y1={PAD.t} y2={size.h - PAD.b} stroke="#38bdf8" strokeWidth={1.5} />
              </g>
            );
          })() : null}
          {hover ? (
            <g>
              <line x1={hover.x} x2={hover.x} y1={PAD.t} y2={size.h - PAD.b} style={{ stroke: "var(--hmr-accent-2)" }} strokeWidth={1} />
              <circle cx={hover.x} cy={hover.y} r={4} style={{ fill: "var(--hmr-surface)", stroke: "var(--hmr-accent-2)" }} strokeWidth={2} />
            </g>
          ) : null}
        </svg>
      ) : null}
      {zoomRange && zoomStats ? (
        <div
          className="absolute left-12 right-2 top-1 flex flex-wrap items-center gap-x-2 rounded-md border border-[color:var(--hmr-accent)]/60 bg-[color:var(--hmr-surface)]/95 px-2 py-0.5 text-[11px] font-medium shadow-sm"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="tabular-nums">
            km {zoomRange.fromKm.toFixed(1)}–{zoomRange.toKm.toFixed(1)} ({zoomStats.distKm.toFixed(1)} km · +{zoomStats.gainM}m / −{zoomStats.lossM}m · {zoomStats.avgGradePct > 0 ? "+" : ""}{zoomStats.avgGradePct}%)
          </span>
          <button
            type="button"
            onClick={resetZoom}
            className="rounded bg-[color:var(--hmr-elev)] px-2 py-0.5 text-[11px] font-bold text-[color:var(--hmr-accent)] hover:opacity-80 active:opacity-80 pointer-coarse:min-h-9"
          >
            Reset zoom
          </button>
        </div>
      ) : null}
      {hover && !dragRange ? (
        <div
          className="pointer-events-none absolute top-1 rounded-md border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] px-2 py-1 text-[11.5px] font-medium tabular-nums shadow-sm"
          style={{ left: Math.min(Math.max(hover.x - 50, 4), size.w - 110) }}
        >
          {hover.km.toFixed(1)} km · {Math.round(hover.ele)} m
        </div>
      ) : null}
    </div>
  );
}
