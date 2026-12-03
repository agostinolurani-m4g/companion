/**
 * Migliori prestazioni calcolate dalle tracce salvate (vertici GeoJSON + secondi dalla partenza).
 * Le tracce sono semplificate (~5 m) ma conservano orari e quota: tempi e distanze si
 * interpolano linearmente fra i vertici.
 *
 * Robustezza: la traccia viene divisa in tratti continui. Un salto di tempo > 10 minuti o uno
 * spostamento "impossibile" (> 30 m/s) interrompe il tratto, così buchi GPS e teletrasporti non
 * producono record falsi. Le pause dentro un tratto allungano il tempo (record più prudente).
 */
import { haversineM } from "./geo";

export type EffortKey =
  | "run_1k"
  | "run_5k"
  | "run_10k"
  | "run_half"
  | "bike_10k"
  | "bike_20k"
  | "bike_40k"
  | "climb_1h"
  | "climb_single";

export type EffortDef = {
  key: EffortKey;
  label: string;
  kind: "time" | "climb";
  distance_m?: number;
  sports: string[];
  /** Serve la traccia con orari. */
  needsTimes: boolean;
};

const RUN = ["run", "trail_run"];
const BIKE = ["road", "gravel", "mtb"];
const CLIMB = ["hike", "trail_run", "run", "ski", "alpinism", "snowshoe", "walk", "ferrata", "nordic"];

export const EFFORT_DEFS: EffortDef[] = [
  { key: "run_1k", label: "Corsa 1 km", kind: "time", distance_m: 1000, sports: RUN, needsTimes: true },
  { key: "run_5k", label: "Corsa 5 km", kind: "time", distance_m: 5000, sports: RUN, needsTimes: true },
  { key: "run_10k", label: "Corsa 10 km", kind: "time", distance_m: 10000, sports: RUN, needsTimes: true },
  { key: "run_half", label: "Mezza maratona", kind: "time", distance_m: 21097.5, sports: RUN, needsTimes: true },
  { key: "bike_10k", label: "Bici 10 km", kind: "time", distance_m: 10000, sports: BIKE, needsTimes: true },
  { key: "bike_20k", label: "Bici 20 km", kind: "time", distance_m: 20000, sports: BIKE, needsTimes: true },
  { key: "bike_40k", label: "Bici 40 km", kind: "time", distance_m: 40000, sports: BIKE, needsTimes: true },
  { key: "climb_1h", label: "Dislivello in 1 ora", kind: "climb", sports: CLIMB, needsTimes: true },
  { key: "climb_single", label: "Salita singola più grande", kind: "climb", sports: [...CLIMB, ...BIKE], needsTimes: false },
];

export type EffortTrack = {
  id: string;
  name: string;
  sport: string;
  start_time: number;
  coords: number[][];
  times: number[] | null;
};

const MAX_GAP_S = 600;
const MAX_SPEED_MS = 30;

type Chunk = { d: number[]; t: number[]; e: (number | null)[] };

function splitChunks(coords: number[][], times: number[] | null): Chunk[] {
  const chunks: Chunk[] = [];
  let cur: Chunk | null = null;
  for (let i = 0; i < coords.length; i++) {
    const c = coords[i];
    const t = times ? times[i] : i;
    const e = c.length > 2 && Number.isFinite(c[2]) ? c[2] : null;
    if (!cur) {
      cur = { d: [0], t: [t], e: [e] };
      continue;
    }
    const p = coords[i - 1];
    const dd = haversineM(p[0], p[1], c[0], c[1]);
    const dt = t - cur.t[cur.t.length - 1];
    const broken = times ? dt <= 0 || dt > MAX_GAP_S || dd / dt > MAX_SPEED_MS : false;
    if (broken) {
      if (cur.d.length > 1) chunks.push(cur);
      cur = { d: [0], t: [t], e: [e] };
      continue;
    }
    cur.d.push(cur.d[cur.d.length - 1] + dd);
    cur.t.push(t);
    cur.e.push(e);
  }
  if (cur && cur.d.length > 1) chunks.push(cur);
  return chunks;
}

/** Tempo minimo (s) per coprire `dist` metri in un tratto, o null. Finestre agganciate ai vertici, estremo opposto interpolato. */
export function bestTimeForDistance(d: number[], t: number[], dist: number): number | null {
  const n = d.length;
  if (n < 2 || d[n - 1] < dist) return null;
  let best = Infinity;
  // Inizio sul vertice i, fine interpolata.
  let j = 1;
  for (let i = 0; i < n - 1; i++) {
    if (j <= i) j = i + 1;
    while (j < n && d[j] - d[i] < dist) j++;
    if (j >= n) break;
    const span = d[j] - d[j - 1];
    const f = span > 0 ? (d[i] + dist - d[j - 1]) / span : 1;
    best = Math.min(best, t[j - 1] + f * (t[j] - t[j - 1]) - t[i]);
  }
  // Fine sul vertice k, inizio interpolato.
  let i2 = 0;
  for (let k = 1; k < n; k++) {
    if (d[k] < dist) continue;
    while (i2 + 1 < k && d[k] - d[i2 + 1] >= dist) i2++;
    const span = d[i2 + 1] - d[i2];
    const f = span > 0 ? (d[k] - dist - d[i2]) / span : 0;
    best = Math.min(best, t[k] - (t[i2] + f * (t[i2 + 1] - t[i2])));
  }
  return Number.isFinite(best) && best > 0 ? best : null;
}

function smooth(e: (number | null)[]): number[] | null {
  if (e.some((x) => x == null)) return null;
  const a = e as number[];
  return a.map((_, i) => {
    const lo = Math.max(0, i - 1);
    const hi = Math.min(a.length - 1, i + 1);
    let s = 0;
    for (let k = lo; k <= hi; k++) s += a[k];
    return s / (hi - lo + 1);
  });
}

/** Salita singola più grande: massimo (quota - minimo precedente) lungo il tratto. */
export function biggestClimb(ele: number[]): number {
  let min = Infinity;
  let best = 0;
  for (const e of ele) {
    if (e < min) min = e;
    else if (e - min > best) best = e - min;
  }
  return best;
}

/** Dislivello positivo cumulato con zona morta di 3 m (scarta il rumore del barometro). */
export function cumulativeGain(ele: number[], deadband = 3): number[] {
  const out: number[] = [0];
  let ref = ele[0];
  let g = 0;
  for (let i = 1; i < ele.length; i++) {
    if (ele[i] > ref + deadband) {
      g += ele[i] - ref;
      ref = ele[i];
    } else if (ele[i] < ref - deadband) ref = ele[i];
    out.push(g);
  }
  return out;
}

/** Massimo dislivello positivo in una finestra di `windowS` secondi; richiede che il tratto duri almeno quanto la finestra. */
export function bestGainInWindow(t: number[], gain: number[], windowS: number): number | null {
  const n = t.length;
  if (n < 2 || t[n - 1] - t[0] < windowS) return null;
  const gainAt = (x: number) => {
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (t[m] <= x) lo = m;
      else hi = m;
    }
    const span = t[hi] - t[lo];
    return span > 0 ? gain[lo] + ((x - t[lo]) / span) * (gain[hi] - gain[lo]) : gain[lo];
  };
  let best = 0;
  for (let i = 0; i < n; i++) {
    if (t[i] + windowS > t[n - 1]) break;
    best = Math.max(best, gainAt(t[i] + windowS) - gain[i]);
  }
  return best;
}

/** Valori migliori di una singola attività: secondi per i tempi, metri per i dislivelli. */
export function activityEfforts(tr: EffortTrack): Partial<Record<EffortKey, number>> {
  const out: Partial<Record<EffortKey, number>> = {};
  if (tr.coords.length < 2) return out;
  const hasTimes = !!tr.times && tr.times.length === tr.coords.length;
  const chunks = splitChunks(tr.coords, hasTimes ? tr.times : null);
  for (const def of EFFORT_DEFS) {
    if (!def.sports.includes(tr.sport)) continue;
    if (def.needsTimes && !hasTimes) continue;
    let val: number | null = null;
    for (const c of chunks) {
      let v: number | null = null;
      if (def.key === "climb_single") {
        const s = smooth(c.e);
        v = s ? biggestClimb(s) : null;
      } else if (def.key === "climb_1h") {
        const s = smooth(c.e);
        v = s ? bestGainInWindow(c.t, cumulativeGain(s), 3600) : null;
      } else if (def.distance_m) {
        v = bestTimeForDistance(c.d, c.t, def.distance_m);
      }
      if (v == null) continue;
      if (val == null || (def.kind === "time" ? v < val : v > val)) val = v;
    }
    if (def.key === "climb_single" && val != null && val < 50) val = null;
    if (val != null && val > 0) out[def.key] = val;
  }
  return out;
}

export type EffortRecord = { value: number; activity_id: string; name: string; start_time: number };
export type EffortSummary = {
  key: EffortKey;
  label: string;
  kind: "time" | "climb";
  needs_times: boolean;
  best: EffortRecord | null;
  best_year: EffortRecord | null;
  /** Il record dell'anno corrente è anche il record assoluto. */
  is_pr_this_year: boolean;
};

export function aggregateBestEfforts(tracks: EffortTrack[], now: number): EffortSummary[] {
  const year = new Date(now).getUTCFullYear();
  const per = tracks.map((tr) => ({ tr, v: activityEfforts(tr) }));
  return EFFORT_DEFS.map((def) => {
    let best: EffortRecord | null = null;
    let bestYear: EffortRecord | null = null;
    const better = (a: number, b: number) => (def.kind === "time" ? a < b : a > b);
    for (const { tr, v } of per) {
      const value = v[def.key];
      if (value == null) continue;
      const rec = { value, activity_id: tr.id, name: tr.name, start_time: tr.start_time };
      if (!best || better(value, best.value)) best = rec;
      if (new Date(tr.start_time).getUTCFullYear() === year && (!bestYear || better(value, bestYear.value))) bestYear = rec;
    }
    return {
      key: def.key,
      label: def.label,
      kind: def.kind,
      needs_times: def.needsTimes,
      best,
      best_year: bestYear,
      is_pr_this_year: !!best && !!bestYear && best.activity_id === bestYear.activity_id,
    };
  });
}
