/** Utilità PURE per il sorvolo 3D: ricampionamento, distanza cumulata, bearing smussato, camera target. */

export type LngLat = [number, number];

export type FlyoverPath = {
  pts: LngLat[];
  /** distanza cumulata in metri (stessa lunghezza di pts) */
  cum: number[];
  total: number;
  /** bearing smussato in gradi [0,360) per ogni punto */
  bearings: number[];
  /** metri di anticipo usati per il bearing */
  lookahead: number;
};

export type PathPosition = { lng: number; lat: number; dist: number; bearing: number; index: number };

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function haversine(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearingBetween(a: LngLat, b: LngLat): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

export function normAngle(d: number): number {
  return ((d % 360) + 540) % 360 - 180;
}

/** Lunghezza totale in metri (senza ricampionare). */
export function routeLength(coords: LngLat[]): number {
  let t = 0;
  for (let i = 1; i < coords.length; i++) t += haversine(coords[i - 1], coords[i]);
  return t;
}

function lerp(a: LngLat, b: LngLat, f: number): LngLat {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

/** Rimuove NaN e punti duplicati consecutivi. */
export function cleanCoords(coords: LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  for (const c of coords) {
    if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const last = out[out.length - 1];
    if (last && last[0] === c[0] && last[1] === c[1]) continue;
    out.push([c[0], c[1]]);
  }
  return out;
}

/** Ricampiona a passo costante (m); massimo `maxPoints` campioni. */
export function resampleByDistance(coords: LngLat[], maxPoints = 1800, minStep = 4): { pts: LngLat[]; cum: number[]; total: number } {
  const src = cleanCoords(coords);
  if (src.length < 2) return { pts: src, cum: src.map(() => 0), total: 0 };
  const total = routeLength(src);
  if (total <= 0) return { pts: [src[0]], cum: [0], total: 0 };
  const step = Math.max(minStep, total / Math.max(2, maxPoints - 1));
  const n = Math.max(2, Math.ceil(total / step) + 1);
  const pts: LngLat[] = [];
  const cum: number[] = [];
  let seg = 1;
  let segStart = 0;
  let segLen = haversine(src[0], src[1]);
  for (let i = 0; i < n; i++) {
    const d = i === n - 1 ? total : (i * total) / (n - 1);
    while (seg < src.length - 1 && d > segStart + segLen) {
      segStart += segLen;
      seg++;
      segLen = haversine(src[seg - 1], src[seg]);
    }
    const f = segLen > 0 ? Math.min(1, Math.max(0, (d - segStart) / segLen)) : 0;
    pts.push(lerp(src[seg - 1], src[seg], f));
    cum.push(d);
  }
  return { pts, cum, total };
}

function indexAtDist(cum: number[], d: number): number {
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function pointAtDist(pts: LngLat[], cum: number[], d: number): LngLat {
  if (pts.length === 0) return [0, 0];
  if (pts.length === 1 || d <= 0) return pts[0];
  const total = cum[cum.length - 1];
  if (d >= total) return pts[pts.length - 1];
  const i = indexAtDist(cum, d);
  const span = cum[i + 1] - cum[i];
  return lerp(pts[i], pts[i + 1], span > 0 ? (d - cum[i]) / span : 0);
}

export function buildFlyoverPath(coords: LngLat[], opts?: { maxPoints?: number }): FlyoverPath {
  const { pts, cum, total } = resampleByDistance(coords, opts?.maxPoints ?? 1800);
  const lookahead = Math.min(1500, Math.max(80, total * 0.04));
  const bearings = new Array<number>(pts.length).fill(0);
  if (pts.length >= 2) {
    // 1) bearing grezzo verso il punto a +lookahead (alla fine: da -lookahead a fine)
    const raw = pts.map((p, i) => {
      const target = pointAtDist(pts, cum, cum[i] + lookahead);
      if (target[0] === p[0] && target[1] === p[1]) {
        const back = pointAtDist(pts, cum, Math.max(0, cum[i] - lookahead));
        return bearingBetween(back, p);
      }
      return bearingBetween(p, target);
    });
    // 2) media circolare mobile (finestra ± lookahead/2)
    const half = lookahead / 2;
    const sx = [0];
    const sy = [0];
    raw.forEach((b, i) => {
      sx.push(sx[i] + Math.cos(rad(b)));
      sy.push(sy[i] + Math.sin(rad(b)));
    });
    for (let i = 0; i < pts.length; i++) {
      const a = indexAtDist(cum, cum[i] - half);
      const b = indexAtDist(cum, cum[i] + half);
      const x = sx[b + 1] - sx[a];
      const y = sy[b + 1] - sy[a];
      bearings[i] = Math.hypot(x, y) < 1e-6 ? raw[i] : (deg(Math.atan2(y, x)) + 360) % 360;
    }
  }
  return { pts, cum, total, bearings, lookahead };
}

/** Posizione lungo il percorso a frazione t in [0,1]. */
export function positionAt(path: FlyoverPath, t: number): PathPosition {
  const { pts, cum, total } = path;
  if (pts.length === 0) return { lng: 0, lat: 0, dist: 0, bearing: 0, index: 0 };
  const tt = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  const dist = tt * total;
  if (pts.length === 1) return { lng: pts[0][0], lat: pts[0][1], dist: 0, bearing: 0, index: 0 };
  const i = Math.min(pts.length - 2, indexAtDist(cum, dist));
  const span = cum[i + 1] - cum[i];
  const f = span > 0 ? (dist - cum[i]) / span : 0;
  const p = lerp(pts[i], pts[i + 1], f);
  const bearing = (path.bearings[i] + normAngle(path.bearings[i + 1] - path.bearings[i]) * f + 360) % 360;
  return { lng: p[0], lat: p[1], dist, bearing, index: i };
}

/** Distanza (m) tra il marker e il punto guardato dalla camera. */
export function cameraLead(path: FlyoverPath): number {
  return path.lookahead * 0.6;
}

export type CameraTarget = { center: LngLat; bearing: number; pitch: number; zoom: number; marker: PathPosition };

/** Zoom adattato alla lunghezza: percorsi lunghi più alti. */
export function zoomForLength(total: number): number {
  const z = 15.2 - Math.log2(Math.max(500, total) / 1500) * 0.55;
  return Math.min(15.6, Math.max(11.8, z));
}

/** Target camera a frazione t: centro leggermente avanti al marker, bearing smussato. */
export function cameraTarget(path: FlyoverPath, t: number): CameraTarget {
  const marker = positionAt(path, t);
  const center = pointAtDist(path.pts, path.cum, marker.dist + cameraLead(path));
  return { center, bearing: marker.bearing, pitch: 62, zoom: zoomForLength(path.total), marker };
}

/** Durata consigliata in secondi (20–70). */
export function flyoverDuration(total: number): number {
  const km = total / 1000;
  return Math.round(Math.min(70, Math.max(20, 16 + Math.sqrt(Math.max(0, km)) * 9)));
}

export function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/** Bounding box [w,s,e,n]. */
export function boundsOf(pts: LngLat[]): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of pts) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
}
