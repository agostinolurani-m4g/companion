import { angleDiff, type LngLat } from "./geo";
import type { NavRoute } from "./route";

export type Fix = {
  lng: number;
  lat: number;
  /** Precisione orizzontale, m. */
  acc?: number | null;
  /** Direzione di marcia, gradi (se nota). */
  heading?: number | null;
  /** Velocità, m/s (se nota). */
  speed?: number | null;
  /** ms epoch. */
  t: number;
};

export type SnapResult = {
  alongM: number;
  /** Distanza laterale dal percorso, m. */
  offM: number;
  seg: number;
  lng: number;
  lat: number;
};

const R = 6371008.8;
const D2R = Math.PI / 180;

type Cand = { score: number; dist: number; along: number; seg: number; lng: number; lat: number };

/**
 * Aggancia le posizioni GPS al percorso mantenendo lo stato di avanzamento.
 * Cerca prima in una finestra attorno all'ultimo avanzamento; se la finestra non basta
 * (salto, GPS perso) cerca su tutto il tracciato dando peso alla direzione e alla continuità:
 * regge andata-e-ritorno e anelli che si incrociano.
 */
export class RouteSnapper {
  private prev: number | null = null;
  constructor(private readonly route: NavRoute) {}

  get progressM(): number | null {
    return this.prev;
  }

  reset(alongM: number | null = null) {
    this.prev = alongM;
  }

  snap(fix: Fix): SnapResult | null {
    const { coords, cumM } = this.route;
    if (coords.length < 2) return null;
    const acc = Math.max(0, fix.acc ?? 10);
    const kx = Math.cos(fix.lat * D2R) * R * D2R;
    const ky = R * D2R;
    const moving = (fix.speed ?? 1.5) > 0.8 && fix.heading != null && Number.isFinite(fix.heading);

    const evalSeg = (i: number): Cand => {
      const a = coords[i] as LngLat;
      const b = coords[i + 1] as LngLat;
      const ax = (a[0] - fix.lng) * kx;
      const ay = (a[1] - fix.lat) * ky;
      const bx = (b[0] - fix.lng) * kx;
      const by = (b[1] - fix.lat) * ky;
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 1e-9 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
      const dist = Math.hypot(ax + t * dx, ay + t * dy);
      const along = cumM[i] + t * (cumM[i + 1] - cumM[i]);
      let score = dist;
      if (moving && l2 > 1) {
        const segBrg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
        score += (Math.abs(angleDiff(fix.heading as number, segBrg)) / 180) * 25;
      }
      if (this.prev != null) {
        if (along < this.prev) score += (this.prev - along) * 0.3;
        else score += (along - this.prev) * 0.002;
      }
      return { score, dist, along, seg: i, lng: a[0] + t * (b[0] - a[0]), lat: a[1] + t * (b[1] - a[1]) };
    };

    const search = (lo: number, hi: number): Cand | null => {
      let best: Cand | null = null;
      for (let i = lo; i < hi; i++) {
        const c = evalSeg(i);
        if (!best || c.score < best.score) best = c;
      }
      return best;
    };

    const nSeg = coords.length - 1;
    let best: Cand | null = null;
    if (this.prev != null) {
      const lo = segAt(cumM, Math.max(0, this.prev - 150));
      const hi = Math.min(nSeg, segAt(cumM, this.prev + 600) + 1);
      const w = search(lo, hi);
      if (w && w.dist <= Math.max(35, acc * 1.5)) best = w;
    }
    if (!best) best = search(0, nSeg);
    if (!best) return null;

    let along = best.along;
    // Monotonia: piccole oscillazioni all'indietro (rumore GPS) non fanno arretrare il progresso.
    if (this.prev != null && along < this.prev && this.prev - along < Math.max(25, acc) && best.dist <= Math.max(35, acc * 1.5)) {
      along = this.prev;
    }
    if (best.dist <= Math.max(60, acc * 2)) this.prev = along;
    else if (this.prev == null) this.prev = along;
    return { alongM: along, offM: best.dist, seg: best.seg, lng: best.lng, lat: best.lat };
  }
}

function segAt(cum: number[], m: number): number {
  let lo = 0;
  let hi = cum.length - 1;
  if (m <= 0) return 0;
  if (m >= cum[hi]) return Math.max(0, hi - 1);
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= m) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Distanza lungo il percorso del punto più vicino (ricerca globale, senza stato). */
export function projectAlong(route: NavRoute, p: { lng: number; lat: number }): { alongM: number; offM: number } | null {
  const r = new RouteSnapper(route).snap({ lng: p.lng, lat: p.lat, acc: 0, t: 0 });
  return r ? { alongM: r.alongM, offM: r.offM } : null;
}
