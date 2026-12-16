/**
 * Terreno valanghivo lungo una traccia di scialpinismo, dal DEM.
 *
 * - Pendenza ed esposizione del VERSANTE (non della traccia) in ogni punto,
 *   dal gradiente del DEM: un traverso a mezza costa su un pendio di 38° è
 *   terreno da valanga anche se la traccia sale piano.
 * - Rosa delle esposizioni e classi di pendenza (come PeakVisor / FATMAP).
 * - Indicatore di rischio per tratto a tre colori (idea di Skitourenguru),
 *   con un calcolo ispirato al metodo di riduzione di Munter:
 *   potenziale 2^grado del bollettino ÷ fattori di riduzione per pendenza
 *   ed esposizione. È un aiuto alla pianificazione, non una valutazione.
 * - Come Skitourenguru guarda anche il pendio intorno alla traccia:
 *   dimensione del pendio ripido (i pendii piccoli hanno conseguenze minori),
 *   forma (canali e conche sono trappole, le creste sono più sicure) e terreno
 *   ripido SOPRA la traccia, da cui una valanga può scendere fin lì.
 *
 * Funzioni pure: il campionatore di quote arriva da fuori.
 */

import type { Aspect } from "@/lib/avalanche-caaml";
import { SLOPE_COLOR_CLASSES } from "@/lib/slope/classes";
import { analyzeSlopeAlongTrack, aspectOf, type AnalyzeOptions, type SlopeField } from "@/lib/slope/track-slope";
import { exposureAlongTrack, TRAP_LABELS, type AvalancheModel, type BelowExposure } from "@/lib/avalanche-sim/exposure";

export type Sampler = (lng: number, lat: number) => number | null;

/** Classi di pendenza (stesse soglie e colori dell'overlay mappa: 30/35/40/45°). */
export const SLOPE_CLASSES = SLOPE_COLOR_CLASSES.map((c, i, all) => ({
  max: i + 1 < all.length ? all[i + 1].min : 90,
  label: c.label,
  color: c.color,
}));

export const ASPECT_ORDER: Aspect[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export const ASPECT_IT: Record<Aspect, string> = { N: "N", NE: "NE", E: "E", SE: "SE", S: "S", SW: "SO", W: "O", NW: "NO" };

export type TerrainPoint = {
  lng: number;
  lat: number;
  km: number;
  ele: number | null;
  /** Pendenza del TERRENO (linea di caduta, gradi): massimo nel corridoio laterale. */
  slope: number | null;
  aspect: Aspect | null;
  /** Pendenza del terreno esattamente sulla linea disegnata (gradi). */
  slopeLine?: number | null;
  /** Esposizione in gradi (azimut di discesa). */
  aspectDeg?: number | null;
  /** Punto del massimo nel corridoio. */
  maxAt?: { lng: number; lat: number } | null;
  /** Area del pendio ≥ 30° collegato al punto (m²), solo dove il versante è ripido. */
  steepArea?: number | null;
  /** Forma del terreno nel punto. */
  shape?: TerrainShape | null;
  /** Pendio ripido a monte da cui una valanga può arrivare fin qui. */
  above?: AboveTerrain | null;
  /** Corsa a valle se il pendio si stacca dal punto (solo col modello di scorrimento). */
  below?: BelowExposure | null;
};

export type TerrainShape = "gully" | "ridge" | "planar";
export const SHAPE_LABELS: Record<TerrainShape, string> = { gully: "canale o conca", ridge: "cresta o dosso", planar: "pendio aperto" };

export type AboveTerrain = {
  /** Pendenza massima del pendio a monte (gradi). */
  slope: number;
  /** Angolo dal punto alla zona di distacco: oltre ~22° la valanga può arrivare. */
  angle: number;
  /** Distanza orizzontale dalla zona di distacco (m). */
  distance: number;
  /** Dislivello fino alla zona di distacco (m). */
  drop: number;
  /** I campi sotto ci sono solo col modello di scorrimento (Flow-Py) al posto della scansione radiale. */
  modelled?: boolean;
  /** Velocità (m/s) e pressione d'impatto (kPa) stimate nel punto dalla linea d'energia. */
  velocity?: number;
  pressureKPa?: number;
  /** Area della zona di distacco (m²). */
  releaseAreaM2?: number;
  /** Il flusso arriva incanalato (canale o conca). */
  channelled?: boolean;
  /** Zone di distacco diverse che raggiungono il punto. */
  zones?: number;
};

export type BulletinRating = { level: number | null; lower: number | null; upper: number | null; aspects: Aspect[] };
export type BulletinProblem = { aspects: Aspect[]; lower: number | null; upper: number | null };
export type BulletinInput = { ratings: BulletinRating[]; problems: BulletinProblem[]; maxDanger: number | null };

/** Pericolo della traccia in 5 livelli (1 basso … 5 molto alto). Non è il grado del bollettino. */
export type RiskLevel = 1 | 2 | 3 | 4 | 5;
export const RISK_COLORS: Record<RiskLevel, string> = { 1: "#16a34a", 2: "#eab308", 3: "#f97316", 4: "#dc2626", 5: "#7f1d1d" };
export const RISK_LABELS: Record<RiskLevel, string> = { 1: "basso", 2: "moderato", 3: "elevato", 4: "alto", 5: "molto alto" };

/** Vento in quota del giorno: direzione di provenienza (°) e velocità (km/h). */
export type WindInput = { fromDeg: number; kmh: number };
/** Dati del giorno oltre al bollettino. */
export type RiskContext = { wind?: WindInput | null };

const M_PER_DEG_LAT = 111_320;

function offset(lng: number, lat: number, dx: number, dy: number): [number, number] {
  return [lng + dx / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)), lat + dy / M_PER_DEG_LAT];
}

/** Pendenza (gradi) ed esposizione del versante in un punto: differenze centrali su ±h metri. */
export function slopeAspectAt(sample: Sampler, lng: number, lat: number, h = 25): { slope: number; aspect: Aspect } | null {
  const e = sample(...offset(lng, lat, h, 0));
  const w = sample(...offset(lng, lat, -h, 0));
  const n = sample(...offset(lng, lat, 0, h));
  const s = sample(...offset(lng, lat, 0, -h));
  if (e == null || w == null || n == null || s == null) return null;
  const dzdx = (e - w) / (2 * h);
  const dzdy = (n - s) / (2 * h);
  const slope = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
  // Il versante "guarda" verso la discesa: direzione opposta al gradiente.
  const az = ((Math.atan2(-dzdx, -dzdy) * 180) / Math.PI + 360) % 360;
  return { slope, aspect: ASPECT_ORDER[Math.round(az / 45) % 8] };
}

/** Soglia di pendenza delle zone di distacco. */
export const RELEASE_SLOPE = 30;
/** Angolo minimo dal punto alla zona di distacco perché la valanga possa arrivare (runout prudente). */
export const RUNOUT_ANGLE = 22;
/** Sotto quest'area il pendio è "piccolo": conseguenze limitate. */
export const SMALL_SLOPE_M2 = 4_000;

const AREA_STEP = 25;
const AREA_RADIUS = 250;

/** Pendenza con cache su griglia di 5 m (i calcoli di contesto rileggono gli stessi punti). */
function cachedSlope(sample: Sampler, cache: Map<string, number | null>) {
  return (lng: number, lat: number): number | null => {
    const k = `${lng.toFixed(5)},${lat.toFixed(5)}`;
    if (cache.has(k)) return cache.get(k)!;
    const v = slopeAspectAt(sample, lng, lat)?.slope ?? null;
    cache.set(k, v);
    return v;
  };
}

/**
 * Area del pendio ≥ 30° collegato al punto: riempimento su una griglia di 25 m
 * entro 250 m, partendo dalla cella ripida più vicina.
 */
export function steepAreaAt(slopeAt: (lng: number, lat: number) => number | null, lng: number, lat: number): number {
  const n = Math.round(AREA_RADIUS / AREA_STEP);
  const size = 2 * n + 1;
  const steep = new Uint8Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const [x, y] = offset(lng, lat, (i - n) * AREA_STEP, (j - n) * AREA_STEP);
      const s = slopeAt(x, y);
      steep[j * size + i] = s != null && s >= RELEASE_SLOPE ? 1 : 0;
    }
  }
  // Seme: la cella ripida più vicina al centro (entro 2 celle).
  let seed = -1;
  let best = Infinity;
  for (let dj = -2; dj <= 2; dj++) {
    for (let di = -2; di <= 2; di++) {
      const idx = (n + dj) * size + (n + di);
      if (steep[idx] && di * di + dj * dj < best) {
        best = di * di + dj * dj;
        seed = idx;
      }
    }
  }
  if (seed < 0) return 0;
  const seen = new Uint8Array(size * size);
  const stack = [seed];
  seen[seed] = 1;
  let count = 0;
  while (stack.length) {
    const c = stack.pop()!;
    count++;
    const ci = c % size;
    const cj = Math.floor(c / size);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const i = ci + di;
      const j = cj + dj;
      if (i < 0 || j < 0 || i >= size || j >= size) continue;
      const k = j * size + i;
      if (!seen[k] && steep[k]) {
        seen[k] = 1;
        stack.push(k);
      }
    }
  }
  return count * AREA_STEP * AREA_STEP;
}

/**
 * Forma del terreno: quota del punto rispetto alla media di 8 punti a 60 m.
 * Più basso della media di oltre 4 m = canale/conca (trappola), più alto = cresta/dosso.
 */
export function shapeAt(sample: Sampler, lng: number, lat: number, r = 60): TerrainShape | null {
  const c = sample(lng, lat);
  if (c == null) return null;
  let sum = 0;
  let k = 0;
  for (let a = 0; a < 360; a += 45) {
    const rad = (a * Math.PI) / 180;
    const e = sample(...offset(lng, lat, r * Math.sin(rad), r * Math.cos(rad)));
    if (e == null) return null;
    sum += e;
    k++;
  }
  const d = sum / k - c;
  return d > 4 ? "gully" : d < -4 ? "ridge" : "planar";
}

/**
 * Terreno ripido a monte: scansione radiale in 16 direzioni fino a 500 m.
 * Se si trova un pendio ≥ 30° visto dal punto con un angolo ≥ 22°, una valanga
 * staccata lì può arrivare fin qui (anche se la traccia è in piano).
 */
export function aboveTerrainAt(
  sample: Sampler,
  lng: number,
  lat: number,
  opts: { maxDist?: number; step?: number; slopeAt?: (lng: number, lat: number) => number | null } = {},
): AboveTerrain | null {
  const maxDist = opts.maxDist ?? 500;
  const step = opts.step ?? 25;
  const slopeAt = opts.slopeAt ?? ((x: number, y: number) => slopeAspectAt(sample, x, y, 15)?.slope ?? null);
  const e0 = sample(lng, lat);
  if (e0 == null) return null;
  let best: AboveTerrain | null = null;
  for (let a = 0; a < 360; a += 22.5) {
    const rad = (a * Math.PI) / 180;
    for (let d = step; d <= maxDist; d += step) {
      const [x, y] = offset(lng, lat, d * Math.sin(rad), d * Math.cos(rad));
      const ez = sample(x, y);
      if (ez == null) break;
      const drop = ez - e0;
      const angle = (Math.atan2(drop, d) * 180) / Math.PI;
      // Sotto l'angolo di scorrimento più in là non può che peggiorare solo se il terreno sale ancora:
      // si continua, ma si valuta la pendenza solo dove l'angolo basta.
      if (angle < RUNOUT_ANGLE || drop < 20) continue;
      const slope = slopeAt(x, y);
      if (slope != null && slope >= RELEASE_SLOPE && (!best || slope > best.slope)) {
        best = { slope, angle, distance: d, drop };
      }
    }
  }
  return best;
}

function distM(a: [number, number], b: [number, number]): number {
  const k = Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * k, b[1] - a[1]) * M_PER_DEG_LAT;
}

/** Ricampiona la traccia ogni `step` metri e analizza il versante in ogni punto. */
export function analyzeTrack(sample: Sampler, coords: [number, number][], step = 30): TerrainPoint[] {
  if (coords.length < 2) return [];
  const pts: { lng: number; lat: number; km: number }[] = [{ lng: coords[0][0], lat: coords[0][1], km: 0 }];
  let total = 0;
  let carry = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const d = distM(a, b);
    let pos = step - carry;
    while (pos <= d) {
      const t = pos / d;
      pts.push({ lng: a[0] + t * (b[0] - a[0]), lat: a[1] + t * (b[1] - a[1]), km: (total + pos) / 1000 });
      pos += step;
    }
    carry = d - (pos - step);
    total += d;
  }
  const last = coords[coords.length - 1];
  pts.push({ lng: last[0], lat: last[1], km: total / 1000 });
  const raw = pts.map((p) => ({ ...p, ele: sample(p.lng, p.lat), sa: slopeAspectAt(sample, p.lng, p.lat) }));
  const slopeAt = cachedSlope(sample, new Map());
  // Pendenza "del pendio": massimo nell'intorno di ±2 campioni (~60 m), come farebbe un occhio esperto.
  return raw.map((p, i) => {
    let maxSlope: number | null = null;
    for (let j = Math.max(0, i - 2); j <= Math.min(raw.length - 1, i + 2); j++) {
      const s = raw[j].sa?.slope;
      if (s != null && (maxSlope == null || s > maxSlope)) maxSlope = s;
    }
    const steep = maxSlope != null && maxSlope >= RELEASE_SLOPE - 2;
    return {
      lng: p.lng,
      lat: p.lat,
      km: p.km,
      ele: p.ele,
      slope: maxSlope,
      aspect: p.sa?.aspect ?? null,
      steepArea: steep ? steepAreaAt(slopeAt, p.lng, p.lat) : null,
      shape: shapeAt(sample, p.lng, p.lat),
      above: aboveTerrainAt(sample, p.lng, p.lat, { slopeAt }),
    };
  });
}

/** Passo delle analisi di contesto (area, forma, terreno a monte): costose, bastano 30 m. */
export const CONTEXT_STEP_M = 30;

/**
 * Analisi ad alta risoluzione: pendenza del terreno (gradiente del DEM, non della traccia) ogni
 * ~5 m con massimo nel corridoio laterale; area/forma/monte ogni 30 m e riportate sui campioni vicini.
 */
export function analyzeTrackHires(
  field: SlopeField,
  coords: [number, number][],
  opts: AnalyzeOptions & { contextStepM?: number; model?: AvalancheModel | null } = {},
): TerrainPoint[] {
  const samples = analyzeSlopeAlongTrack(field, coords, opts);
  if (!samples.length) return [];
  const stepM = samples.length > 1 ? (samples[1].km - samples[0].km) * 1000 : 5;
  const k = Math.max(1, Math.round((opts.contextStepM ?? CONTEXT_STEP_M) / stepM));
  const sample: Sampler = (x, y) => field.elevAt(x, y);
  const slopeAt = cachedSlopeFn((x, y) => field.slopeAspectAt(x, y)?.slope ?? null);
  const nCtx = Math.ceil((samples.length - 1) / k) + 1;
  const ctx = new Array<{ steepArea: number | null; shape: TerrainShape | null; above: AboveTerrain | null; below?: BelowExposure | null }>(nCtx);
  // Col modello di scorrimento: zone di distacco e arrivi da monte letti dalla griglia simulata.
  const exposure = opts.model
    ? exposureAlongTrack(opts.model, Array.from({ length: nCtx }, (_, c) => samples[Math.min(samples.length - 1, c * k)]))
    : null;
  for (let c = 0; c < nCtx; c++) {
    const i = Math.min(samples.length - 1, c * k);
    const p = samples[i];
    let local: number | null = null;
    for (let j = Math.max(0, i - k); j <= Math.min(samples.length - 1, i + k); j++) {
      const v = samples[j].slopeMax;
      if (v != null && (local == null || v > local)) local = v;
    }
    const steep = local != null && local >= RELEASE_SLOPE - 2;
    const ex = exposure?.[c];
    if (ex) {
      const a = ex.above;
      ctx[c] = {
        steepArea: steep ? (ex.releaseAreaM2 ?? steepAreaAt(slopeAt, p.lng, p.lat)) : null,
        shape: shapeAt(sample, p.lng, p.lat),
        above: a
          ? {
              slope: a.releaseSlope,
              angle: a.travelAngle,
              distance: a.distance,
              drop: a.drop,
              modelled: true,
              velocity: a.velocity,
              pressureKPa: a.pressureKPa,
              releaseAreaM2: a.releaseAreaM2,
              channelled: a.channelled,
              zones: a.zones,
            }
          : null,
        below: ex.below,
      };
      continue;
    }
    ctx[c] = {
      steepArea: steep ? steepAreaAt(slopeAt, p.lng, p.lat) : null,
      shape: shapeAt(sample, p.lng, p.lat),
      above: aboveTerrainAt(sample, p.lng, p.lat, { slopeAt }),
    };
  }
  return samples.map((p, i) => {
    const c = ctx[Math.min(nCtx - 1, Math.round(i / k))];
    return {
      lng: p.lng,
      lat: p.lat,
      km: p.km,
      ele: p.ele,
      slope: p.slopeMax,
      slopeLine: p.slope,
      aspect: p.aspectDeg == null ? null : aspectOf(p.aspectDeg),
      aspectDeg: p.aspectDeg,
      maxAt: p.slopeMax == null ? null : { lng: p.maxLng, lat: p.maxLat },
      steepArea: c.steepArea,
      shape: c.shape,
      above: c.above,
      below: c.below ?? null,
    };
  });
}

/** Pendenza con cache su griglia di ~1 m (i calcoli di contesto rileggono gli stessi punti). */
function cachedSlopeFn(fn: (lng: number, lat: number) => number | null) {
  const cache = new Map<string, number | null>();
  return (lng: number, lat: number): number | null => {
    const key = `${lng.toFixed(5)},${lat.toFixed(5)}`;
    if (cache.has(key)) return cache.get(key)!;
    const v = fn(lng, lat);
    cache.set(key, v);
    return v;
  };
}

export type TerrainSummary = {
  length_km: number;
  /** km per classe di pendenza (indice come SLOPE_CLASSES). */
  slope_km: number[];
  /** km di terreno ≥ 30° per esposizione. */
  aspect_km_steep: Record<Aspect, number>;
  /** km totali per esposizione (qualsiasi pendenza ≥ 15°). */
  aspect_km: Record<Aspect, number>;
  max_slope: number | null;
  /** km sotto un pendio ripido a monte (raggiungibili da una valanga). */
  exposed_above_km: number;
  /** km in canali o conche. */
  gully_km: number;
  /** Area massima di pendio ≥ 30° collegato alla traccia (m²). */
  max_steep_area: number;
  /** Solo col modello di scorrimento: true se `above`/`below` vengono dalla simulazione. */
  modelled: boolean;
  /** Pressione d'impatto massima stimata da monte lungo la traccia (kPa). */
  max_pressure_kpa: number;
  /** km di pendio ripido con una trappola del terreno a valle (canale, salto, arresto brusco). */
  trap_km: number;
  /** Corsa a valle più lunga da un punto della traccia (m) e suo dislivello. */
  max_runout_m: number;
  max_runout_drop_m: number;
};

export function summarizeTerrain(points: TerrainPoint[]): TerrainSummary {
  const slope_km = SLOPE_CLASSES.map(() => 0);
  const zero = () => Object.fromEntries(ASPECT_ORDER.map((a) => [a, 0])) as Record<Aspect, number>;
  const aspect_km = zero();
  const aspect_km_steep = zero();
  let max: number | null = null;
  let exposed = 0;
  let gully = 0;
  let maxArea = 0;
  let modelled = false;
  let maxP = 0;
  let trap = 0;
  let maxRun = 0;
  let maxRunDrop = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const seg = p.km - points[i - 1].km;
    if (p.above?.modelled || p.below) modelled = true;
    if (p.above?.pressureKPa != null) maxP = Math.max(maxP, p.above.pressureKPa);
    if (p.below) {
      if (p.below.traps.length) trap += seg;
      if (p.below.runout > maxRun) {
        maxRun = p.below.runout;
        maxRunDrop = p.below.drop;
      }
    }
    if (p.above && (p.slope == null || p.above.slope > p.slope)) exposed += seg;
    if (p.shape === "gully") gully += seg;
    if (p.steepArea) maxArea = Math.max(maxArea, p.steepArea);
    if (p.slope == null) continue;
    max = max == null ? p.slope : Math.max(max, p.slope);
    const c = SLOPE_CLASSES.findIndex((k) => p.slope! < k.max);
    slope_km[c < 0 ? SLOPE_CLASSES.length - 1 : c] += seg;
    if (p.aspect && p.slope >= 15) aspect_km[p.aspect] += seg;
    if (p.aspect && p.slope >= 30) aspect_km_steep[p.aspect] += seg;
  }
  return {
    length_km: points.length ? points[points.length - 1].km : 0,
    slope_km,
    aspect_km,
    aspect_km_steep,
    max_slope: max == null ? null : Math.round(max),
    exposed_above_km: exposed,
    gully_km: gully,
    max_steep_area: maxArea,
    modelled,
    max_pressure_kpa: maxP,
    trap_km: trap,
    max_runout_m: maxRun,
    max_runout_drop_m: maxRunDrop,
  };
}

/** Quota di un limite del bollettino ("2200", "treeline" ≈ 2000 m). */
export function parseBandElevation(raw: string | null | undefined): number | null {
  if (!raw) return null;
  if (/treeline/i.test(raw)) return 2000;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : null;
}

function inBand(ele: number | null, lower: number | null, upper: number | null): boolean {
  if (ele == null) return true;
  return (lower == null || ele >= lower) && (upper == null || ele < upper);
}

/** Grado di pericolo che il bollettino assegna a quella quota ed esposizione. */
export function dangerAt(b: BulletinInput, ele: number | null, aspect: Aspect | null): number | null {
  let best: number | null = null;
  for (const r of b.ratings) {
    if (r.level == null || !inBand(ele, r.lower, r.upper)) continue;
    if (r.aspects.length && aspect && !r.aspects.includes(aspect)) continue;
    best = best == null ? r.level : Math.max(best, r.level);
  }
  return best ?? b.maxDanger;
}

/** Il punto ricade in un problema valanghivo (esposizione + quota) del bollettino? */
export function inProblemZone(b: BulletinInput, ele: number | null, aspect: Aspect | null): boolean {
  if (!b.problems.length) return true; // senza dettaglio: prudenza, nessuna riduzione
  return b.problems.some(
    (p) => inBand(ele, p.lower, p.upper) && (!p.aspects.length || (aspect != null && p.aspects.includes(aspect))),
  );
}

/** Fattore di riduzione per la pendenza del pendio (≥ 40° nessuna riduzione). */
export function slopeReduction(slope: number): number {
  if (slope >= 40) return 1;
  if (slope >= 35) return 2;
  if (slope >= 30) return 3;
  return 8; // sotto i 30° i distacchi spontanei/provocati sono rari
}

/** Fattore per la dimensione del pendio: i pendii piccoli hanno conseguenze minori. */
export function sizeReduction(area: number | null | undefined): number {
  return area != null && area > 0 && area < SMALL_SLOPE_M2 ? 1.5 : 1;
}

/** Fattore per la forma: i canali accumulano neve e seppelliscono più a fondo; le creste sono più sicure. */
export function shapeReduction(shape: TerrainShape | null | undefined, exposedAbove: boolean): number {
  if (shape === "gully") return 0.75;
  if (shape === "ridge" && !exposedAbove) return 1.25;
  return 1;
}

/** Tolleranza (°) sull'esposizione: il DEM e i confini fra settori del bollettino non sono esatti. */
export const ASPECT_TOLERANCE_DEG = 15;

/** Esposizioni da considerare nel punto: il settore del punto e, vicino al confine, anche quello accanto (prudenza). */
export function aspectsNear(aspect: Aspect | null, aspectDeg: number | null | undefined): Array<Aspect | null> {
  if (aspectDeg == null) return [aspect];
  const out = new Set<Aspect | null>([aspect ?? aspectOf(aspectDeg)]);
  out.add(aspectOf(aspectDeg - ASPECT_TOLERANCE_DEG));
  out.add(aspectOf(aspectDeg + ASPECT_TOLERANCE_DEG));
  return [...out];
}

/**
 * Vento e accumuli: sotto ~25 km/h in quota il trasporto di neve è scarso; oltre, i pendii
 * SOTTOVENTO (entro ±67,5° dalla direzione verso cui soffia) si caricano. Soglie nostre, prudenti,
 * nell'ordine di quelle note per il trasporto eolico della neve asciutta (circa 4-11 m/s); non
 * sostituiscono il problema "neve ventata" del bollettino, che resta il dato principale.
 */
export const WIND_TRANSPORT_KMH = 25;
export const WIND_STRONG_KMH = 50;
export function windLoadFactor(aspectDeg: number | null | undefined, aspect: Aspect | null, wind: WindInput | null | undefined): number {
  if (!wind || wind.kmh < WIND_TRANSPORT_KMH) return 1;
  const a = aspectDeg ?? (aspect ? ASPECT_ORDER.indexOf(aspect) * 45 : null);
  if (a == null) return 1;
  const lee = (wind.fromDeg + 180) % 360;
  const d = Math.abs(((a - lee + 540) % 360) - 180);
  if (d > 67.5) return 1;
  return wind.kmh >= WIND_STRONG_KMH ? 2 : 1.5;
}

/** Vento rappresentativo da una serie oraria: direzione media (pesata sulla velocità) delle ore con trasporto, velocità massima. */
export function windFromHourly(hours: ReadonlyArray<{ kmh: number | null | undefined; dir: number | null | undefined }>): WindInput | null {
  let x = 0;
  let y = 0;
  let max = 0;
  for (const h of hours) {
    if (h.kmh == null || h.dir == null || h.kmh < WIND_TRANSPORT_KMH) continue;
    const r = (h.dir * Math.PI) / 180;
    x += Math.sin(r) * h.kmh;
    y += Math.cos(r) * h.kmh;
    if (h.kmh > max) max = h.kmh;
  }
  if (max === 0) return null;
  return { fromDeg: ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360, kmh: max };
}

/**
 * Regola dell'area da valutare in funzione del grado (metodo grafico di riduzione SAC/SLF,
 * Stop or Go, SnowCard): con 1 conta il punto in cui si è, con 2 i dintorni della traccia,
 * con 3 l'intero pendio, con 4 anche le zone di scorrimento e deposito.
 * Qui: un distacco a monte pesa con grado ≥ 3, oppure con grado 2 se parte entro 60 m.
 * Senza grado (o senza modello di scorrimento) si resta prudenti: pesa sempre.
 */
export const NEAR_TRACK_M = 60;
export function aboveCounts(above: AboveTerrain | null | undefined, level: number | null | undefined): boolean {
  if (!above) return false;
  if (level == null || !above.modelled) return true;
  if (level >= 3) return true;
  if (level === 2) return above.distance <= NEAR_TRACK_M;
  return false;
}

/** Pendenza che conta nel punto: quella del versante o quella del pendio a monte che lo minaccia. */
export function effectiveSlope(p: Pick<TerrainPoint, "slope" | "above">, level?: number | null): number | null {
  const above = aboveCounts(p.above, level) ? p.above! : null;
  if (p.slope == null) return above ? above.slope : null;
  return above ? Math.max(p.slope, above.slope) : p.slope;
}

/** Trappole a valle (canale, salto di roccia, arresto brusco): aggravano le conseguenze di un distacco. */
export function trapReduction(below: BelowExposure | null | undefined): number {
  if (!below || !below.traps.length) return 1;
  return below.traps.includes("cliff") ? 0.5 : 0.75;
}

export function riskScore(
  b: BulletinInput,
  p: Pick<TerrainPoint, "slope" | "aspect" | "ele"> & Partial<Pick<TerrainPoint, "steepArea" | "shape" | "above" | "below" | "aspectDeg">>,
  ctx: RiskContext = {},
): number | null {
  // Prudenza: vicino al confine fra due esposizioni vale la peggiore delle due.
  const near = aspectsNear(p.aspect, p.aspectDeg);
  let level: number | null = null;
  for (const a of near) {
    const l = dangerAt(b, p.ele, a);
    if (l != null && (level == null || l > level)) level = l;
  }
  if (level == null) return null;
  const slope = effectiveSlope({ slope: p.slope, above: p.above ?? null }, level);
  if (slope == null) return null;
  const potential = 2 ** level;
  const aspectRf = near.some((a) => inProblemZone(b, p.ele, a)) ? 1 : 2;
  const exposed = aboveCounts(p.above, level) && (p.slope == null || p.above!.slope > p.slope);
  // Se la minaccia viene da sopra conta il pendio a monte, non quello piccolo sotto i piedi.
  const sizeRf = exposed ? sizeReduction(p.above?.releaseAreaM2) : sizeReduction(p.steepArea);
  // Il canale conta una volta sola: o come forma del punto o come trappola a valle.
  const shapeRf = shapeReduction(p.shape, exposed);
  const ownSteep = p.slope != null && p.slope >= RELEASE_SLOPE;
  const trapRf = ownSteep ? trapReduction(p.below) : 1;
  const base = potential / (slopeReduction(slope) * aspectRf * sizeRf * (trapRf < 1 ? Math.min(shapeRf, trapRf) : shapeRf));
  // Accumuli da vento: contano solo dove un lastrone può esistere (pendio ripido, proprio o a monte).
  return slope >= RELEASE_SLOPE ? base * windLoadFactor(p.aspectDeg, p.aspect, ctx.wind) : base;
}

/** Motivi leggibili del rischio in un punto (per l'elenco dei tratti). */
export function riskReasons(p: TerrainPoint, ctx: RiskContext = {}): string[] {
  const out: string[] = [];
  if ((effectiveSlope(p) ?? 0) >= RELEASE_SLOPE && windLoadFactor(p.aspectDeg, p.aspect, ctx.wind) > 1) {
    out.push(`sottovento (vento da ${ASPECT_IT[aspectOf(ctx.wind!.fromDeg)]} fino a ${Math.round(ctx.wind!.kmh / 5) * 5} km/h in quota)`);
  }
  if (p.above && (p.slope == null || p.above.slope > p.slope)) {
    const v = p.above.velocity != null && p.above.velocity >= 5 ? `, arrivo fino a ~${Math.round((p.above.velocity * 3.6) / 10) * 10} km/h` : "";
    const ch = p.above.channelled ? ", incanalato" : "";
    out.push(`pendio di ${Math.round(p.above.slope)}° a monte (${Math.round(p.above.drop)} m sopra${v}${ch})`);
  }
  if (p.shape === "gully") out.push("canale o conca");
  if (p.below && p.slope != null && p.slope >= RELEASE_SLOPE) {
    for (const t of p.below.traps) {
      if (t === "gully" && p.shape === "gully") continue;
      out.push(t === "cliff" ? `${TRAP_LABELS[t]} (~${Math.round(p.below.cliffDrop / 5) * 5} m)` : TRAP_LABELS[t]);
    }
  }
  if (p.steepArea != null && p.steepArea > 0 && p.steepArea < SMALL_SLOPE_M2) out.push("pendio piccolo");
  else if (p.steepArea != null && p.steepArea >= 40_000) out.push("pendio grande");
  return out;
}

/**
 * Livello dal punteggio (potenziale ÷ fattori di riduzione; 1 = rischio residuo accettato dal metodo
 * di riduzione). Soglie prudenti: solo sotto la metà del limite si resta al livello più basso.
 */
export function riskLevel(score: number): RiskLevel {
  return score <= 0.5 ? 1 : score <= 1 ? 2 : score <= 2 ? 3 : score <= 4 ? 4 : 5;
}

export type RiskSection = {
  level: RiskLevel;
  kmStart: number;
  kmEnd: number;
  coordinates: [number, number][];
  maxSlope: number;
  /** Motivi aggiuntivi (terreno a monte, canale, dimensione del pendio). */
  reasons: string[];
};

/** Tratti contigui dello stesso livello di rischio (per colorare la traccia sulla mappa). */
export function riskSections(b: BulletinInput, points: TerrainPoint[], ctx: RiskContext = {}): RiskSection[] {
  const out: RiskSection[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const s = riskScore(b, p, ctx);
    const level: RiskLevel = s == null ? 1 : riskLevel(s);
    const cur = out[out.length - 1];
    const coord: [number, number] = [p.lng, p.lat];
    const slope = effectiveSlope(p, dangerAt(b, p.ele, p.aspect)) ?? 0;
    const why = level <= 2 ? [] : riskReasons(p, ctx);
    if (cur && cur.level === level) {
      cur.coordinates.push(coord);
      cur.kmEnd = p.km;
      cur.maxSlope = Math.max(cur.maxSlope, slope);
      for (const r of why) if (!cur.reasons.some((x) => x.split(" ")[0] === r.split(" ")[0])) cur.reasons.push(r);
    } else {
      // Il nuovo tratto parte dall'ultimo punto del precedente: linea continua.
      const start = cur ? [cur.coordinates[cur.coordinates.length - 1], coord] : [coord];
      out.push({ level, kmStart: cur ? cur.kmEnd : p.km, kmEnd: p.km, coordinates: start as [number, number][], maxSlope: slope, reasons: why });
    }
  }
  return out.filter((s) => s.coordinates.length >= 2);
}

/** Livello complessivo: il peggiore fra i tratti lunghi almeno 60 m (i singoli campioni sono rumore). */
export function overallRisk(sections: RiskSection[]): RiskLevel {
  let worst: RiskLevel = 1;
  for (const s of sections) {
    if (s.kmEnd - s.kmStart >= 0.06 && s.level > worst) worst = s.level;
  }
  return worst;
}
