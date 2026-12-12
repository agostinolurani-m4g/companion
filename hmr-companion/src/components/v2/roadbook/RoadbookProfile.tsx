"use client";

import { useMemo } from "react";
import type { ProfilePoint } from "@/lib/multiday";
import { downsampleProfile, eleAtKm } from "@/lib/roadbook-plan";
import type { SupplyPlan } from "@/lib/supply-types";

type Props = {
  profile: readonly ProfilePoint[];
  plan: SupplyPlan | null;
  /** Km dei pernotti (linee verticali di tappa). */
  stageKms: readonly number[];
};

const W = 760;
const H = 190;
const PAD = { l: 38, r: 10, t: 14, b: 22 };

/** Profilo altimetrico stampabile: nero su bianco, simboli distinguibili senza colore. */
export default function RoadbookProfile({ profile, plan, stageKms }: Props) {
  const g = useMemo(() => {
    const pts = downsampleProfile(profile, 500).filter((p) => p[2] != null);
    if (pts.length < 2) return null;
    const totalKm = profile[profile.length - 1][3] || 1;
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) {
      lo = Math.min(lo, p[2] as number);
      hi = Math.max(hi, p[2] as number);
    }
    const span = Math.max(hi - lo, 50);
    const yMin = lo - span * 0.08;
    const yMax = hi + span * 0.12;
    const x = (km: number) => PAD.l + (km / totalKm) * (W - PAD.l - PAD.r);
    const y = (e: number) => PAD.t + (1 - (e - yMin) / (yMax - yMin)) * (H - PAD.t - PAD.b);
    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p[3]).toFixed(1)},${y(p[2] as number).toFixed(1)}`).join(" ");
    const area = `${line} L${x(pts[pts.length - 1][3]).toFixed(1)},${H - PAD.b} L${x(pts[0][3]).toFixed(1)},${H - PAD.b} Z`;
    const kmStep = totalKm > 150 ? 25 : totalKm > 60 ? 10 : totalKm > 25 ? 5 : totalKm > 8 ? 2 : 1;
    const kmTicks: number[] = [];
    for (let k = 0; k <= totalKm; k += kmStep) kmTicks.push(k);
    const eleTicks = [lo, (lo + hi) / 2, hi].map((e) => Math.round(e / 10) * 10);
    return { x, y, line, area, kmTicks, eleTicks, totalKm };
  }, [profile]);

  if (!g) return null;

  const marks: { km: number; kind: "water" | "food"; id: string }[] = [];
  if (plan) {
    const seen = new Set<string>();
    for (const s of plan.stops) {
      const c = s.candidate;
      if (!s.onRoute || seen.has(c.id)) continue;
      if (c.category === "water") marks.push({ km: c.alongKm, kind: "water", id: c.id });
      else if (c.category === "food") marks.push({ km: c.alongKm, kind: "food", id: c.id });
      else continue;
      seen.add(c.id);
    }
  }
  const bailKm = plan ? plan.bailouts.flatMap((b) => [b.train, b.bus].filter(Boolean).map((s) => s!.candidate.alongKm)) : [];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Profilo altimetrico con acqua, cibo, pernotti e stazioni">
      {g.eleTicks.map((e) => (
        <g key={e}>
          <line x1={PAD.l} x2={W - PAD.r} y1={g.y(e)} y2={g.y(e)} stroke="#bbb" strokeWidth={0.5} strokeDasharray="2 3" />
          <text x={PAD.l - 4} y={g.y(e) + 3} textAnchor="end" fontSize={9} fill="#333">
            {e} m
          </text>
        </g>
      ))}
      <path d={g.area} fill="#e5e5e5" />
      <path d={g.line} fill="none" stroke="#111" strokeWidth={1.4} strokeLinejoin="round" />
      {stageKms.map((k) => (
        <g key={`st${k}`}>
          <line x1={g.x(k)} x2={g.x(k)} y1={PAD.t - 6} y2={H - PAD.b} stroke="#111" strokeWidth={1} strokeDasharray="5 3" />
        </g>
      ))}
      {g.kmTicks.map((k) => (
        <text key={`k${k}`} x={g.x(k)} y={H - 7} textAnchor="middle" fontSize={9} fill="#333">
          {k}
        </text>
      ))}
      {bailKm.map((k, i) => {
        const e = eleAtKm(profile, k);
        if (e == null) return null;
        const cx = g.x(k);
        const cy = g.y(e);
        return <rect key={`b${i}`} x={cx - 3.5} y={cy - 3.5} width={7} height={7} transform={`rotate(45 ${cx} ${cy})`} fill="#fff" stroke="#111" strokeWidth={1.2} />;
      })}
      {marks.map((m) => {
        const e = eleAtKm(profile, m.km);
        if (e == null) return null;
        const cx = g.x(m.km);
        const cy = g.y(e);
        return m.kind === "water" ? (
          <path key={m.id} d={`M${cx},${cy - 7} l4.5,8 h-9 Z`} fill="#1565c0" stroke="#0d3c75" strokeWidth={0.6} />
        ) : (
          <circle key={m.id} cx={cx} cy={cy - 3.5} r={3.6} fill="#e65100" stroke="#7a2c00" strokeWidth={0.6} />
        );
      })}
      {stageKms.map((k, i) => {
        const e = eleAtKm(profile, k);
        if (e == null) return null;
        const cx = g.x(k);
        const cy = g.y(e) - 10;
        return (
          <g key={`h${i}`}>
            <path d={`M${cx - 6},${cy} L${cx},${cy - 6} L${cx + 6},${cy} V${cy + 6} H${cx - 6} Z`} fill="#fff" stroke="#111" strokeWidth={1.3} />
          </g>
        );
      })}
    </svg>
  );
}

export function ProfileLegend() {
  return (
    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[10.5px] text-neutral-700">
      <span>
        <span style={{ color: "#1565c0" }}>▲</span> acqua
      </span>
      <span>
        <span style={{ color: "#e65100" }}>●</span> cibo
      </span>
      <span>⌂ pernotto (linea tratteggiata = fine tappa)</span>
      <span>◇ stazione / fermata</span>
    </p>
  );
}
