/**
 * Panorama delle vette (stile PeakFinder), calcolato dal DEM senza fotocamera.
 *
 * Per ogni azimut si cammina lontano dall'osservatore e si tiene l'angolo di
 * elevazione massimo visto finora (curvatura terrestre e rifrazione incluse):
 * è la linea dell'orizzonte. Una vetta è visibile se il suo angolo non è
 * coperto dal terreno più vicino nella stessa direzione. Funzioni pure: il
 * campionatore di quote arriva da fuori (tile DEM nel browser, finto nei test).
 */

export type ElevationSampler = (lng: number, lat: number) => number | null;

export type PanoramaPeak = { id: string; name: string; lat: number; lng: number; ele: number | null };

export type VisiblePeak = PanoramaPeak & {
  azimuth: number;
  distance_m: number;
  angle: number;
  ele_used: number;
};

/** Fasce di distanza disegnate come creste a tono diverso (vicino scuro → lontano chiaro). */
export const RIDGE_BANDS_M = [3_000, 10_000, 25_000, 60_000, Infinity] as const;

export type Panorama = {
  observer: { lng: number; lat: number; ele: number };
  stepDeg: number;
  /** Angolo (gradi) dell'orizzonte per azimut: lunghezza 360/stepDeg. */
  horizon: Float32Array;
  /** Per fascia: angolo massimo del terreno nella fascia (NaN se coperto da fasce più vicine). */
  ridges: Float32Array[];
  peaks: VisiblePeak[];
  maxDistanceM: number;
};

const R_EARTH = 6_371_000;
/** Coefficiente di rifrazione atmosferica standard. */
const K_REFRACTION = 0.13;

function curvatureDrop(d: number): number {
  return ((d * d) / (2 * R_EARTH)) * (1 - K_REFRACTION);
}

function elevationAngleDeg(h0: number, e: number, d: number): number {
  return (Math.atan2(e - curvatureDrop(d) - h0, d) * 180) / Math.PI;
}

export function bearingDeg(lng0: number, lat0: number, lng1: number, lat1: number): number {
  const k = Math.cos((lat0 * Math.PI) / 180);
  const dx = (lng1 - lng0) * k;
  const dy = lat1 - lat0;
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

export function distanceM(lng0: number, lat0: number, lng1: number, lat1: number): number {
  const k = Math.cos((lat0 * Math.PI) / 180);
  return Math.hypot((lng1 - lng0) * k, lat1 - lat0) * 111_320;
}

const distCache = new Map<number, Float64Array>();
/** Distanze di campionamento: fitte vicino, rade lontano (crescita geometrica). Memo per maxM. */
export function sampleDistances(maxM: number): Float64Array {
  let out = distCache.get(maxM);
  if (!out) {
    const tmp: number[] = [];
    for (let d = 40; d <= maxM; d = Math.max(d + 30, d * 1.018)) tmp.push(d);
    out = Float64Array.from(tmp);
    distCache.set(maxM, out);
  }
  return out;
}

/** Risultato del raycast, riusabile per scegliere le vette senza rifarlo. */
export type PanoramaCore = {
  observer: { lng: number; lat: number };
  ground: number;
  h0: number;
  stepDeg: number;
  maxDistanceM: number;
  dists: Float64Array;
  horizon: Float32Array;
  ridges: Float32Array[];
  /** Massimo cumulato per azimut e passo: serve per l'occlusione delle vette. */
  cum: Float32Array;
};

const R2D = 180 / Math.PI;
const NO_SLOPE = Number.NEGATIVE_INFINITY;

/**
 * Raycast dell'orizzonte e delle creste a bande. Cicli senza allocazioni: si
 * confrontano le pendenze (atan è monotona, e d > 0) e si converte in gradi solo
 * quando il massimo cambia.
 */
export function computeHorizon(
  sample: ElevationSampler,
  observer: { lng: number; lat: number },
  opts: { maxDistanceM?: number; stepDeg?: number; eyeHeightM?: number; observerEle?: number } = {},
): PanoramaCore | null {
  const maxD = opts.maxDistanceM ?? 80_000;
  const step = opts.stepDeg ?? 0.5;
  const ground = opts.observerEle ?? sample(observer.lng, observer.lat);
  if (ground == null) return null;
  const h0 = ground + (opts.eyeHeightM ?? 2);
  const n = Math.round(360 / step);
  const dists = sampleDistances(maxD);
  const nd = dists.length;
  const horizon = new Float32Array(n).fill(-90);
  const ridges = RIDGE_BANDS_M.map(() => new Float32Array(n).fill(Number.NaN));
  const cum = new Float32Array(n * nd);
  // Per distanza: caduta per curvatura+rifrazione e metri-per-grado.
  const drop = new Float64Array(nd);
  for (let j = 0; j < nd; j++) drop[j] = curvatureDrop(dists[j]) + h0;
  const kLng = 1 / (111_320 * Math.cos((observer.lat * Math.PI) / 180));
  const kLat = 1 / 111_320;
  const nBands = RIDGE_BANDS_M.length;

  for (let i = 0; i < n; i++) {
    const az = ((i * step) * Math.PI) / 180;
    const dLngU = Math.sin(az) * kLng;
    const dLatU = Math.cos(az) * kLat;
    const ridge = (b: number, slope: number) => {
      if (slope > NO_SLOPE) ridges[b][i] = Math.atan(slope) * R2D;
    };
    let max = NO_SLOPE;
    let maxDeg = -90;
    let band = 0;
    let bandMax = NO_SLOPE;
    const base = i * nd;
    for (let j = 0; j < nd; j++) {
      const d = dists[j];
      while (band < nBands && d > RIDGE_BANDS_M[band]) {
        ridge(band, bandMax);
        band++;
        bandMax = NO_SLOPE;
      }
      const e = sample(observer.lng + dLngU * d, observer.lat + dLatU * d);
      if (e != null) {
        const slope = (e - drop[j]) / d;
        // Cresta della fascia solo dove spunta sopra tutto ciò che è più vicino.
        if (slope > max) {
          if (slope > bandMax) bandMax = slope;
          max = slope;
          maxDeg = Math.atan(slope) * R2D;
        }
      }
      cum[base + j] = maxDeg;
    }
    if (band < nBands) ridge(band, bandMax);
    horizon[i] = maxDeg;
  }
  return { observer: { lng: observer.lng, lat: observer.lat }, ground, h0, stepDeg: step, maxDistanceM: maxD, dists, horizon, ridges, cum };
}

/** Quali vette sono visibili (non coperte dal terreno più vicino) dato il raycast. */
export function findVisiblePeaks(core: PanoramaCore, sample: ElevationSampler, peaks: PanoramaPeak[]): VisiblePeak[] {
  const { observer, h0, stepDeg: step, maxDistanceM: maxD, dists, cum } = core;
  const n = core.horizon.length;
  const nd = dists.length;
  const visible: VisiblePeak[] = [];
  for (const p of peaks) {
    const d = distanceM(observer.lng, observer.lat, p.lng, p.lat);
    if (d < 150 || d > maxD) continue;
    const az = bearingDeg(observer.lng, observer.lat, p.lng, p.lat);
    // La quota OSM è spesso più precisa del DEM (che smussa le cime); il DEM copre i buchi.
    const e = p.ele ?? sample(p.lng, p.lat);
    if (e == null) continue;
    const angle = elevationAngleDeg(h0, e, d);
    // Terreno fra osservatore e vetta (escluso l'intorno della cima, dove il DEM è la vetta stessa).
    const before = Math.max(0, d - Math.max(300, d * 0.03));
    let jMax = -1;
    while (jMax + 1 < nd && dists[jMax + 1] <= before) jMax++;
    let occl = -90;
    if (jMax >= 0) {
      const i0 = Math.round(az / step) % n;
      // Azimut vicini: la vetta ha larghezza angolare, evita falsi "nascosti" per un campione.
      occl = Math.min(cum[i0 * nd + jMax], cum[((i0 + 1) % n) * nd + jMax], cum[((i0 - 1 + n) % n) * nd + jMax]);
    }
    if (angle + 0.08 >= occl) visible.push({ ...p, azimuth: az, distance_m: Math.round(d), angle, ele_used: Math.round(e) });
  }
  visible.sort((a, b) => a.azimuth - b.azimuth);
  return visible;
}

export function panoramaFromCore(core: PanoramaCore, peaks: VisiblePeak[]): Panorama {
  return {
    observer: { lng: core.observer.lng, lat: core.observer.lat, ele: Math.round(core.ground) },
    stepDeg: core.stepDeg,
    horizon: core.horizon,
    ridges: core.ridges,
    peaks,
    maxDistanceM: core.maxDistanceM,
  };
}

export function computePanorama(
  sample: ElevationSampler,
  observer: { lng: number; lat: number },
  peaks: PanoramaPeak[],
  opts: { maxDistanceM?: number; stepDeg?: number; eyeHeightM?: number; observerEle?: number } = {},
): Panorama | null {
  const core = computeHorizon(sample, observer, opts);
  return core ? panoramaFromCore(core, findVisiblePeaks(core, sample, peaks)) : null;
}

/**
 * Sceglie quali etichette mostrare senza sovrapposizioni: priorità alle vette
 * più "importanti" (alte sopra l'orizzonte locale e vicine), una ogni `minGapDeg`.
 */
export function declutterPeaks(peaks: VisiblePeak[], minGapDeg: number, max = 80): VisiblePeak[] {
  const score = (p: VisiblePeak) => p.ele_used / 100 + p.angle * 4 - p.distance_m / 20_000;
  const chosen: VisiblePeak[] = [];
  for (const p of [...peaks].sort((a, b) => score(b) - score(a))) {
    if (chosen.length >= max) break;
    const clash = chosen.some((c) => {
      const d = Math.abs(c.azimuth - p.azimuth);
      return Math.min(d, 360 - d) < minGapDeg;
    });
    if (!clash) chosen.push(p);
  }
  return chosen.sort((a, b) => a.azimuth - b.azimuth);
}

export const COMPASS_LABELS: Record<number, string> = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SO", 270: "O", 315: "NO" };
