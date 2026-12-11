/**
 * Pendenza del TERRENO lungo una traccia: modulo del gradiente del DEM (linea di caduta),
 * non la pendenza nella direzione di marcia. Una traccia che corre lungo una curva di livello
 * su un pendio di 38° riporta 38°, come una che scende dritta.
 *
 * Funzioni pure: il campo di pendenza (HiresDem o un DEM sintetico) arriva da fuori.
 */
import type { Aspect } from "@/lib/avalanche-caaml";
import { SLOPE_BREAKS, type SlopeBreak } from "@/lib/slope/classes";

export type SlopeField = {
  slopeAspectAt(lng: number, lat: number): { slope: number; aspect: number } | null;
  elevAt(lng: number, lat: number): number | null;
};

export const ASPECTS8: Aspect[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export function aspectOf(deg: number): Aspect {
  return ASPECTS8[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

const M_PER_DEG_LAT = 111_320;

export function offsetLngLat(lng: number, lat: number, dxM: number, dyM: number): [number, number] {
  return [lng + dxM / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)), lat + dyM / M_PER_DEG_LAT];
}

export type TrackPoint = { lng: number; lat: number; km: number; /** direzione di marcia (° da nord) */ bearing: number };

function segLenM(a: [number, number], b: [number, number]): number {
  const k = Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * k, b[1] - a[1]) * M_PER_DEG_LAT;
}

/** Ricampiona la polilinea a passo costante `stepM` (primo e ultimo punto inclusi). */
export function resampleTrack(coords: [number, number][], stepM: number): TrackPoint[] {
  if (coords.length < 2) return [];
  const out: TrackPoint[] = [];
  let total = 0;
  let next = 0; // distanza del prossimo campione
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const d = segLenM(a, b);
    if (d === 0) continue;
    const k = Math.cos((a[1] * Math.PI) / 180);
    const bearing = ((Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180) / Math.PI + 360) % 360;
    while (next <= total + d + 1e-9) {
      const t = Math.min(1, (next - total) / d);
      out.push({ lng: a[0] + t * (b[0] - a[0]), lat: a[1] + t * (b[1] - a[1]), km: next / 1000, bearing });
      next += stepM;
    }
    total += d;
  }
  // ultimo punto della traccia, se il passo non ci cade sopra
  const last = coords[coords.length - 1];
  const prev = out[out.length - 1];
  if (prev && total / 1000 - prev.km > 1e-6) out.push({ lng: last[0], lat: last[1], km: total / 1000, bearing: prev.bearing });
  return out;
}

export type SlopeSample = {
  km: number;
  lng: number;
  lat: number;
  ele: number | null;
  /** Pendenza del terreno sulla linea disegnata (°). */
  slope: number | null;
  /** Massimo nel corridoio laterale ±lateralM (tiene conto dell'imprecisione della linea). */
  slopeMax: number | null;
  /** Esposizione (azimut di discesa, °) nel punto di massimo del corridoio. */
  aspectDeg: number | null;
  /** Dove cade il massimo del corridoio. */
  maxLng: number;
  maxLat: number;
};

export type AnalyzeOptions = {
  /** Passo di campionamento lungo la traccia (m, default 5, minimo 2). */
  stepM?: number;
  /** Mezza larghezza del corridoio laterale (m, default 10; 0 = solo la linea). */
  lateralM?: number;
  /** Passo laterale (m, default 5). */
  lateralStepM?: number;
  /** Tetto ai campioni: oltre, il passo cresce. */
  maxSamples?: number;
};

export const DEFAULT_STEP_M = 5;
export const DEFAULT_LATERAL_M = 10;

/** Pendenza del terreno in ogni campione della traccia + massimo nel corridoio laterale. */
export function analyzeSlopeAlongTrack(field: SlopeField, coords: [number, number][], opts: AnalyzeOptions = {}): SlopeSample[] {
  let step = Math.max(2, opts.stepM ?? DEFAULT_STEP_M);
  const lateral = Math.max(0, opts.lateralM ?? DEFAULT_LATERAL_M);
  const latStep = Math.max(1, opts.lateralStepM ?? 5);
  const maxSamples = opts.maxSamples ?? 6000;
  let totalM = 0;
  for (let i = 1; i < coords.length; i++) totalM += segLenM(coords[i - 1], coords[i]);
  if (totalM / step > maxSamples) step = totalM / maxSamples;
  const pts = resampleTrack(coords, step);
  const offsets: number[] = [0];
  for (let o = latStep; o <= lateral + 1e-9; o += latStep) offsets.push(-o, o);

  return pts.map((p) => {
    const rad = ((p.bearing + 90) * Math.PI) / 180; // perpendicolare alla marcia
    const ex = Math.sin(rad);
    const ey = Math.cos(rad);
    let line: number | null = null;
    let best: { slope: number; aspect: number; lng: number; lat: number } | null = null;
    for (const off of offsets) {
      const [x, y] = off === 0 ? [p.lng, p.lat] : offsetLngLat(p.lng, p.lat, ex * off, ey * off);
      const sa = field.slopeAspectAt(x, y);
      if (!sa) continue;
      if (off === 0) line = sa.slope;
      if (!best || sa.slope > best.slope) best = { slope: sa.slope, aspect: sa.aspect, lng: x, lat: y };
    }
    return {
      km: p.km,
      lng: p.lng,
      lat: p.lat,
      ele: field.elevAt(p.lng, p.lat),
      slope: line,
      slopeMax: best ? best.slope : null,
      aspectDeg: best ? best.aspect : null,
      maxLng: best ? best.lng : p.lng,
      maxLat: best ? best.lat : p.lat,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Tratti ripidi                                                       */
/* ------------------------------------------------------------------ */

export type SteepSection = {
  kmStart: number;
  kmEnd: number;
  lengthM: number;
  maxSlope: number;
  meanSlope: number;
  /** Esposizione dominante (peso: campioni sopra soglia). */
  aspect: Aspect | null;
  aspectDeg: number | null;
  maxPoint: { lng: number; lat: number; km: number };
  /** Classe più alta raggiunta (30/35/40/45). */
  cls: SlopeBreak;
};

export type SectionOptions = {
  /** Soglia (°, default 30). */
  minSlope?: number;
  /** Lunghezza minima (m, default 12): meno è rumore del DEM o della linea. */
  minLengthM?: number;
  /** Buchi più corti (m, default 10) tra due tratti vengono uniti. */
  mergeGapM?: number;
  /** Valore da usare: massimo nel corridoio (default) o pendenza sulla linea. */
  useCorridor?: boolean;
};

const val = (s: SlopeSample, corridor: boolean) => (corridor ? s.slopeMax : s.slope);

export function findSteepSections(samples: SlopeSample[], opts: SectionOptions = {}): SteepSection[] {
  const min = opts.minSlope ?? SLOPE_BREAKS[0];
  const minLen = opts.minLengthM ?? 12;
  const gap = opts.mergeGapM ?? 10;
  const corridor = opts.useCorridor ?? true;
  if (samples.length < 2) return [];
  const stepKm = (samples[samples.length - 1].km - samples[0].km) / (samples.length - 1);
  const half = stepKm / 2;
  const startOf = (i: number) => Math.max(samples[0].km, samples[i].km - half);
  const endOf = (i: number) => Math.min(samples[samples.length - 1].km, samples[i].km + half);

  // run [a,b] di indici consecutivi sopra soglia
  const runs: Array<[number, number]> = [];
  let a = -1;
  for (let i = 0; i <= samples.length; i++) {
    const v = i < samples.length ? val(samples[i], corridor) : null;
    const on = v != null && v >= min;
    if (on && a < 0) a = i;
    else if (!on && a >= 0) {
      runs.push([a, i - 1]);
      a = -1;
    }
  }
  // unisce i buchi < gap
  const merged: Array<[number, number]> = [];
  for (const r of runs) {
    const prev = merged[merged.length - 1];
    if (prev && (startOf(r[0]) - endOf(prev[1])) * 1000 < gap - 1e-6) prev[1] = r[1];
    else merged.push([r[0], r[1]]);
  }

  const out: SteepSection[] = [];
  for (const [i0, i1] of merged) {
    const kmStart = startOf(i0);
    const kmEnd = endOf(i1);
    const lengthM = (kmEnd - kmStart) * 1000;
    if (lengthM < minLen - 1e-6) continue;
    let max = -1;
    let maxI = i0;
    let sum = 0;
    let cnt = 0;
    const w = new Float64Array(8);
    for (let i = i0; i <= i1; i++) {
      const v = val(samples[i], corridor);
      if (v == null) continue;
      sum += v;
      cnt++;
      if (v > max) {
        max = v;
        maxI = i;
      }
      const ad = samples[i].aspectDeg;
      if (v >= min && ad != null) w[Math.round(ad / 45) % 8]++;
    }
    if (cnt === 0) continue;
    let ai = -1;
    let aw = 0;
    for (let k = 0; k < 8; k++) {
      if (w[k] > aw) {
        aw = w[k];
        ai = k;
      }
    }
    const m = samples[maxI];
    const cls = ([...SLOPE_BREAKS].reverse().find((b) => max >= b) ?? SLOPE_BREAKS[0]) as SlopeBreak;
    out.push({
      kmStart,
      kmEnd,
      lengthM,
      maxSlope: max,
      meanSlope: sum / cnt,
      aspect: ai >= 0 ? ASPECTS8[ai] : null,
      aspectDeg: ai >= 0 ? ai * 45 : null,
      maxPoint: { lng: m.maxLng, lat: m.maxLat, km: m.km },
      cls,
    });
  }
  return out;
}

/** Tratti per ogni soglia (30/35/40/45), ciascuno con filtro di rumore e unione dei buchi. */
export function sectionsByClass(samples: SlopeSample[], opts: Omit<SectionOptions, "minSlope"> = {}): Record<SlopeBreak, SteepSection[]> {
  const out = {} as Record<SlopeBreak, SteepSection[]>;
  for (const b of SLOPE_BREAKS) out[b] = findSteepSections(samples, { ...opts, minSlope: b });
  return out;
}

/** km di terreno per soglia (≥30, ≥35, ≥40, ≥45) dopo i filtri. */
export function kmByClass(samples: SlopeSample[], opts: Omit<SectionOptions, "minSlope"> = {}): Record<SlopeBreak, number> {
  const s = sectionsByClass(samples, opts);
  const out = {} as Record<SlopeBreak, number>;
  for (const b of SLOPE_BREAKS) out[b] = s[b].reduce((t, x) => t + x.lengthM, 0) / 1000;
  return out;
}

/**
 * Classe (0..4) per campione, stabile: un campione prende la classe solo se sta in un tratto
 * di quella soglia che ha superato filtro di lunghezza e unione dei buchi.
 */
export function classifySamples(samples: SlopeSample[], opts: Omit<SectionOptions, "minSlope"> = {}): Uint8Array {
  const cls = new Uint8Array(samples.length);
  const by = sectionsByClass(samples, opts);
  SLOPE_BREAKS.forEach((b, idx) => {
    for (const s of by[b]) {
      for (let i = 0; i < samples.length; i++) {
        if (samples[i].km >= s.kmStart - 1e-9 && samples[i].km <= s.kmEnd + 1e-9) cls[i] = Math.max(cls[i], idx + 1);
      }
    }
  });
  return cls;
}
