import { angleDiff, bearingDeg, haversineM, type LngLat } from "./geo";

export type ElevationInput = { distanceKm: number[]; elevationM: number[] };

export type NavRoute = {
  coords: LngLat[];
  /** Distanza cumulata in metri per vertice. */
  cumM: number[];
  totalM: number;
  /** Profilo (distanze in metri, scalate sulla lunghezza reale), quote lisciate. */
  profile: { distM: number[]; eleM: number[]; cumGainM: number[]; cumLossM: number[] } | null;
};

/** Costruisce il modello di percorso: toglie vertici duplicati, cumula le distanze, prepara il profilo. */
export function buildNavRoute(input: LngLat[], elev?: ElevationInput | null): NavRoute {
  const coords: LngLat[] = [];
  for (const c of input) {
    if (!Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const last = coords[coords.length - 1];
    if (last && last[0] === c[0] && last[1] === c[1]) continue;
    coords.push([c[0], c[1]]);
  }
  const cumM: number[] = [0];
  for (let i = 1; i < coords.length; i++) cumM.push(cumM[i - 1] + haversineM(coords[i - 1], coords[i]));
  const totalM = cumM[cumM.length - 1] ?? 0;
  const route: NavRoute = { coords, cumM, totalM, profile: null };
  if (elev && elev.elevationM.length >= 2 && elev.elevationM.length === elev.distanceKm.length && totalM > 0) {
    const lastKm = elev.distanceKm[elev.distanceKm.length - 1] || 1;
    const scale = totalM / (lastKm * 1000);
    const distM = elev.distanceKm.map((k) => k * 1000 * scale);
    const raw = elev.elevationM.map((v) => (Number.isFinite(v) ? v : 0));
    const eleM = movingAverage(raw, 2);
    const cumGainM = [0];
    const cumLossM = [0];
    // Isteresi di 3 m: il rumore del DEM non gonfia D+.
    let anchor = eleM[0];
    let g = 0;
    let l = 0;
    for (let i = 1; i < eleM.length; i++) {
      const d = eleM[i] - anchor;
      if (d >= 3) {
        g += d;
        anchor = eleM[i];
      } else if (d <= -3) {
        l -= d;
        anchor = eleM[i];
      }
      cumGainM.push(g);
      cumLossM.push(l);
    }
    route.profile = { distM, eleM, cumGainM, cumLossM };
  }
  return route;
}

function movingAverage(a: number[], half: number): number[] {
  return a.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(a.length - 1, i + half); j++) {
      s += a[j];
      n++;
    }
    return s / n;
  });
}

/** Indice i tale che cum[i] <= m < cum[i+1]. */
export function indexAtM(cum: number[], m: number): number {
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

export function pointAt(route: NavRoute, m: number): { lng: number; lat: number; heading: number; seg: number } {
  const { coords, cumM } = route;
  if (coords.length === 0) return { lng: 0, lat: 0, heading: 0, seg: 0 };
  if (coords.length === 1) return { lng: coords[0][0], lat: coords[0][1], heading: 0, seg: 0 };
  const mm = Math.max(0, Math.min(route.totalM, m));
  const i = indexAtM(cumM, mm);
  const a = coords[i];
  const b = coords[i + 1];
  const len = cumM[i + 1] - cumM[i];
  const t = len > 1e-9 ? (mm - cumM[i]) / len : 0;
  return { lng: a[0] + t * (b[0] - a[0]), lat: a[1] + t * (b[1] - a[1]), heading: bearingDeg(a, b), seg: i };
}

function interp(xs: number[], ys: number[], x: number): number {
  const i = indexAtM(xs, x);
  const x0 = xs[i];
  const x1 = xs[Math.min(xs.length - 1, i + 1)];
  const t = x1 - x0 > 1e-9 ? Math.max(0, Math.min(1, (x - x0) / (x1 - x0))) : 0;
  return ys[i] + t * (ys[Math.min(ys.length - 1, i + 1)] - ys[i]);
}

export function elevationAt(route: NavRoute, m: number): number | null {
  const p = route.profile;
  return p ? interp(p.distM, p.eleM, m) : null;
}

/** D+ e D− tra due distanze lungo il percorso (null senza quote). */
export function gainLossBetween(route: NavRoute, fromM: number, toM: number): { gain: number; loss: number } | null {
  const p = route.profile;
  if (!p) return null;
  const a = Math.max(0, Math.min(fromM, toM));
  const b = Math.min(route.totalM, Math.max(fromM, toM));
  return {
    gain: Math.max(0, interp(p.distM, p.cumGainM, b) - interp(p.distM, p.cumGainM, a)),
    loss: Math.max(0, interp(p.distM, p.cumLossM, b) - interp(p.distM, p.cumLossM, a)),
  };
}

/** Rialza `heading` di percorso come valore da usare dove la direzione di marcia non è nota. */
export function headingDelta(a: number, b: number): number {
  return Math.abs(angleDiff(a, b));
}
