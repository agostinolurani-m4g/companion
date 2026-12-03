import type { UserRouteActivity } from "@/lib/sports";
import { estimateDurationMin } from "@/lib/route-time";

/**
 * Helper puri per il generatore "Giro ad anello": conversione durata -> lunghezza,
 * controllo andata/ritorno, dedupe delle varianti, scelta dei punti intermedi.
 * Nessuna dipendenza da server/DB: si usano anche nel browser.
 */

type Pt = [number, number];

const R_M = 6_371_000;

function distM(a: Pt, b: Pt): number {
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLon = ((b[0] - a[0]) * Math.PI) / 180;
  const la1 = (a[1] * Math.PI) / 180;
  const la2 = (b[1] * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R_M * Math.asin(Math.sqrt(x));
}

export function polylineLengthM(coords: Pt[]): number {
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += distM(coords[i - 1]!, coords[i]!);
  return m;
}

/** Salita media attesa (m per km) di un giro per sport: serve a stimare la lunghezza da una durata. */
const ASCENT_PER_KM: Record<UserRouteActivity, number> = {
  hike: 55,
  trail_run: 45,
  snowshoe: 50,
  ferrata: 90,
  ski: 80,
  nordic: 10,
  road: 14,
  gravel: 16,
  mtb: 30,
  walk: 12,
  run: 10,
  alpinism: 100,
  ebike: 25,
  bikepacking: 14,
};

/** Lunghezza (km) di un giro che dura `durationMin` per lo sport, tenendo conto della salita media. */
export function targetLengthKmFromDuration(activity: UserRouteActivity, durationMin: number): number {
  if (!(durationMin > 0)) return 0;
  const gpk = ASCENT_PER_KM[activity] ?? 30;
  const t = (km: number) => estimateDurationMin(activity, km, km * gpk, km * gpk);
  let lo = 0.1;
  let hi = 400;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (t(mid) < durationMin) lo = mid;
    else hi = mid;
  }
  return Math.round(((lo + hi) / 2) * 10) / 10;
}

/** Inverso approssimato: durata (min) per una lunghezza, usando la salita media dello sport. */
export function durationMinFromLengthKm(activity: UserRouteActivity, km: number): number {
  const gpk = ASCENT_PER_KM[activity] ?? 30;
  return estimateDurationMin(activity, km, km * gpk, km * gpk);
}

/** Ricampiona la linea a passo costante (m): serve ai confronti spaziali. */
export function resampleM(coords: Pt[], stepM: number): Pt[] {
  if (coords.length < 2) return coords.slice();
  const out: Pt[] = [coords[0]!];
  let carry = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const seg = distM(a, b);
    if (seg <= 0) continue;
    let d = stepM - carry;
    while (d <= seg) {
      const t = d / seg;
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      d += stepM;
    }
    carry = seg - (d - stepM);
  }
  const last = coords[coords.length - 1]!;
  const lp = out[out.length - 1]!;
  if (lp[0] !== last[0] || lp[1] !== last[1]) out.push(last);
  return out;
}

/** Indice a griglia di celle da `cellM` metri: ricerca dei vicini senza O(n²). */
class CellIndex {
  private cells = new Map<string, number[]>();
  private kx: number;
  constructor(
    private pts: Pt[],
    private cellM: number,
    refLat: number,
  ) {
    this.kx = 111_320 * Math.cos((refLat * Math.PI) / 180);
    pts.forEach((p, i) => {
      const k = this.key(p);
      const arr = this.cells.get(k);
      if (arr) arr.push(i);
      else this.cells.set(k, [i]);
    });
  }
  private cx(p: Pt) {
    return Math.floor((p[0] * this.kx) / this.cellM);
  }
  private cy(p: Pt) {
    return Math.floor((p[1] * 110_540) / this.cellM);
  }
  private key(p: Pt) {
    return `${this.cx(p)}:${this.cy(p)}`;
  }
  /** Indici dei punti entro `cellM` da p. */
  near(p: Pt): number[] {
    const out: number[] = [];
    const x = this.cx(p);
    const y = this.cy(p);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of this.cells.get(`${x + dx}:${y + dy}`) ?? []) {
          if (distM(p, this.pts[i]!) <= this.cellM) out.push(i);
        }
      }
    }
    return out;
  }
}

/**
 * Quota del giro che ripassa su un tratto già fatto (andata e ritorno sullo stesso
 * sentiero): 0 = anello pulito, 1 = tutto avanti e indietro.
 * Un punto conta come ripasso se un altro punto del giro, distante almeno `minGapM`
 * lungo il percorso, gli sta a meno di `tolM`. Si ignorano le estremità (partenza/arrivo coincidono).
 */
export function selfOverlapRatio(coords: Pt[], opts: { tolM?: number; stepM?: number; minGapM?: number; endTrimM?: number } = {}): number {
  const tolM = opts.tolM ?? 20;
  const stepM = opts.stepM ?? 15;
  const minGapM = opts.minGapM ?? 300;
  const endTrimM = opts.endTrimM ?? 150;
  if (coords.length < 2) return 0;
  const pts = resampleM(coords, stepM);
  if (pts.length < 4) return 0;
  const gap = Math.max(2, Math.round(minGapM / stepM));
  const trim = Math.round(endTrimM / stepM);
  const idx = new CellIndex(pts, tolM, pts[0]![1]);
  let hit = 0;
  let total = 0;
  for (let i = trim; i < pts.length - trim; i++) {
    total++;
    for (const j of idx.near(pts[i]!)) {
      // Un vicino "lontano lungo il percorso" ma non vicino all'altra estremità (chiusura dell'anello).
      if (Math.abs(i - j) >= gap && j >= trim && j < pts.length - trim) {
        hit++;
        break;
      }
    }
  }
  return total > 0 ? hit / total : 0;
}

/** Quota (0-1) dei punti di `a` che stanno entro `tolM` da un punto di `b`. */
export function shareNear(a: Pt[], b: Pt[], tolM = 25, stepM = 30): number {
  const pa = resampleM(a, stepM);
  const pb = resampleM(b, stepM);
  if (pa.length === 0 || pb.length === 0) return 0;
  const idx = new CellIndex(pb, tolM, pb[0]![1]);
  let n = 0;
  for (const p of pa) if (idx.near(p).length > 0) n++;
  return n / pa.length;
}

/** Tiene la prima di ogni gruppo di varianti quasi identiche (somiglianza simmetrica > maxShare). */
export function dedupeVariants<T extends { coordinates: Pt[] }>(items: T[], maxShare = 0.8): T[] {
  const kept: T[] = [];
  for (const it of items) {
    const dup = kept.some(
      (k) => Math.min(shareNear(it.coordinates, k.coordinates), shareNear(k.coordinates, it.coordinates)) > maxShare,
    );
    if (!dup) kept.push(it);
  }
  return kept;
}

/** Scarto relativo della lunghezza rispetto al bersaglio (0.25 = 25 %). */
export function lengthDeviation(lengthKm: number, targetKm: number): number {
  return targetKm > 0 ? Math.abs(lengthKm - targetKm) / targetKm : Infinity;
}

/** Angolo di svolta (gradi, 0 = dritto) nel vertice i, guardando ~`lookM` metri prima e dopo. */
function turnAngleAt(coords: Pt[], cum: number[], i: number, lookM: number): number {
  let a = i;
  while (a > 0 && cum[i]! - cum[a]! < lookM) a--;
  let b = i;
  while (b < coords.length - 1 && cum[b]! - cum[i]! < lookM) b++;
  if (a === i || b === i) return 0;
  const p = coords[i]!;
  const k = Math.cos((p[1] * Math.PI) / 180);
  const v1: Pt = [(p[0] - coords[a]![0]) * k, p[1] - coords[a]![1]];
  const v2: Pt = [(coords[b]![0] - p[0]) * k, coords[b]![1] - p[1]];
  const n1 = Math.hypot(v1[0], v1[1]);
  const n2 = Math.hypot(v2[0], v2[1]);
  if (n1 === 0 || n2 === 0) return 0;
  const cos = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * `n` punti intermedi lungo l'anello, a distanze regolari; ognuno viene spostato (entro
 * ±30 % del passo) sul vertice dove il percorso svolta di più, così il motore di routing
 * ricalcola un giro simile all'originale. Esclusi partenza e arrivo.
 */
export function sampleViaPoints(coords: Pt[], n: number): Pt[] {
  if (coords.length < 3 || n <= 0) return [];
  const cum: number[] = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1]! + distM(coords[i - 1]!, coords[i]!));
  const total = cum[cum.length - 1]!;
  if (total <= 0) return [];
  const step = total / (n + 1);
  const lookM = Math.min(120, step / 4);
  const out: Pt[] = [];
  let prevIdx = 0;
  for (let k = 1; k <= n; k++) {
    const target = step * k;
    const lo = target - step * 0.3;
    const hi = target + step * 0.3;
    let best = -1;
    let bestAngle = -1;
    let nearest = 0;
    let nearestD = Infinity;
    for (let i = 1; i < coords.length - 1; i++) {
      const d = Math.abs(cum[i]! - target);
      if (d < nearestD) {
        nearestD = d;
        nearest = i;
      }
      if (cum[i]! < lo || cum[i]! > hi || i <= prevIdx) continue;
      const ang = turnAngleAt(coords, cum, i, lookM);
      if (ang > bestAngle) {
        bestAngle = ang;
        best = i;
      }
    }
    // Giro troppo dritto nella finestra: meglio il punto a distanza regolare.
    const pick = best >= 0 && bestAngle >= 25 ? best : Math.max(nearest, prevIdx + 1);
    if (pick >= coords.length - 1) break;
    prevIdx = pick;
    out.push(coords[pick]!);
  }
  return out;
}

/** Quanti punti intermedi servono: circa uno ogni ~3 km, tra 3 e 5. */
export function viaCountForLength(lengthKm: number): number {
  return Math.max(3, Math.min(5, Math.round(lengthKm / 3)));
}

/** Tappe del planner per un giro: partenza, punti intermedi, ritorno alla partenza. */
export function loopToWaypoints(coords: Pt[], start: Pt, lengthKm: number): Pt[] {
  const via = sampleViaPoints(coords, viaCountForLength(lengthKm));
  return [start, ...via, start];
}

/** Lunghezze rapide (km) adatte allo sport. */
export function quickLengthsKm(activity: UserRouteActivity): number[] {
  switch (activity) {
    case "road":
    case "ebike":
    case "bikepacking":
      return [20, 40, 60, 100];
    case "gravel":
    case "mtb":
      return [15, 30, 50, 80];
    case "walk":
      return [3, 5, 8, 12];
    case "run":
    case "trail_run":
      return [5, 10, 15, 21];
    case "nordic":
      return [5, 10, 20, 30];
    case "ferrata":
    case "alpinism":
      return [4, 6, 8, 12];
    default:
      return [5, 10, 20, 40];
  }
}

/** Intervallo del cursore km per sport. */
export function lengthRangeKm(activity: UserRouteActivity): { min: number; max: number; step: number } {
  const q = quickLengthsKm(activity);
  const max = Math.max(q[q.length - 1]! * 1.5, 10);
  return { min: Math.max(1, Math.round(q[0]! / 2)), max: Math.round(max), step: q[0]! >= 15 ? 1 : 0.5 };
}

export type RoundTripVariant = {
  coordinates: Pt[];
  length_km: number;
  ascent_m: number | null;
  descent_m: number | null;
  duration_min: number;
  popularity: { community_pct: number; personal_pct: number | null; has_community_data: boolean; untrodden: Pt[][] } | null;
  surface_pct: { asphalt: number; gravel: number; single: number; unknown: number } | null;
  overlap: number;
};

export type RoundTripResponse = {
  variants: RoundTripVariant[];
  target_km: number;
  start: Pt;
  message?: string;
};
