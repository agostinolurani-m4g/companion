"use client";

import { useMemo } from "react";
import type { NavRoute } from "@/lib/nav";

const W = 320;
const H = 44;

/** Mini profilo altimetrico con la posizione: tratto percorso evidenziato. */
export default function MiniProfile({ route, alongM }: { route: NavRoute; alongM: number }) {
  const geo = useMemo(() => {
    const p = route.profile;
    if (!p || p.eleM.length < 2) return null;
    const step = Math.max(1, Math.floor(p.eleM.length / 140));
    const idx: number[] = [];
    for (let i = 0; i < p.eleM.length; i += step) idx.push(i);
    if (idx[idx.length - 1] !== p.eleM.length - 1) idx.push(p.eleM.length - 1);
    let lo = Infinity;
    let hi = -Infinity;
    for (const i of idx) {
      lo = Math.min(lo, p.eleM[i]);
      hi = Math.max(hi, p.eleM[i]);
    }
    const span = Math.max(40, hi - lo);
    const pts = idx.map((i) => ({
      d: p.distM[i],
      x: (p.distM[i] / route.totalM) * W,
      y: 4 + (1 - (p.eleM[i] - lo) / span) * (H - 8),
    }));
    return pts;
  }, [route]);

  if (!geo) return null;
  const x = Math.max(0, Math.min(W, (alongM / route.totalM) * W));
  const all = geo.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
  const done = geo.filter((p) => p.d <= alongM);
  const donePath = done.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
  // y alla posizione corrente (interpolata sul punto più vicino)
  const near = geo.reduce((a, b) => (Math.abs(b.d - alongM) < Math.abs(a.d - alongM) ? b : a), geo[0]);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="v2-nav-profile" role="img" aria-label="Profilo altimetrico con la tua posizione">
      <path d={`${all}L${W},${H}L0,${H}Z`} className="v2-nav-profile-area" />
      <path d={all} className="v2-nav-profile-line" />
      {donePath ? <path d={donePath} className="v2-nav-profile-done" /> : null}
      <line x1={x} x2={x} y1={0} y2={H} className="v2-nav-profile-cursor" />
      <circle cx={x} cy={near.y} r={3.5} className="v2-nav-profile-dot" />
    </svg>
  );
}
