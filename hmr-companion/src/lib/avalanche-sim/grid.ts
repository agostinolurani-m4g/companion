/**
 * Griglia di quote a passo metrico costante per i modelli valanghivi (zone di distacco,
 * scorrimento, dinamica). Proiezione locale equirettangolare attorno al centro dell'area:
 * su pochi km l'errore è trascurabile rispetto al passo del DEM.
 *
 * Convenzioni (uguali a horn.ts e ai tile Terrarium):
 *  - righe da NORD a sud, colonne da OVEST a est; indice = row * w + col;
 *  - z in metri, NaN = dato mancante (mai inventato);
 *  - `west`/`north` sono il bordo esterno dell'angolo nord-ovest.
 */

export type ElevGrid = {
  w: number;
  h: number;
  /** Passo della cella (m), uguale sui due assi. */
  cell: number;
  z: Float32Array;
  west: number;
  north: number;
  mPerDegLng: number;
  mPerDegLat: number;
};

export type ElevSource = { elevAt(lng: number, lat: number): number | null };

export const M_PER_DEG_LAT = 111_320;

/** Centro della cella (col,row) in lng/lat. Accetta indici frazionari. */
export function cellToLngLat(g: ElevGrid, col: number, row: number): [number, number] {
  return [g.west + ((col + 0.5) * g.cell) / g.mPerDegLng, g.north - ((row + 0.5) * g.cell) / g.mPerDegLat];
}

/** Cella (indici interi) che contiene il punto; null fuori griglia. */
export function lngLatToCell(g: ElevGrid, lng: number, lat: number): { col: number; row: number } | null {
  const col = Math.floor(((lng - g.west) * g.mPerDegLng) / g.cell);
  const row = Math.floor(((g.north - lat) * g.mPerDegLat) / g.cell);
  if (col < 0 || row < 0 || col >= g.w || row >= g.h) return null;
  return { col, row };
}

export type BuildGridOptions = {
  /** Passo desiderato (m, default 10). Cresce da solo se si supera `maxCells`. */
  cellM?: number;
  /** Margine attorno ai punti (m, default 600): i distacchi a monte e gli arresti a valle stanno fuori dalla traccia. */
  marginM?: number;
  /** Tetto al numero di celle (default 360 000). */
  maxCells?: number;
  /** Sotto-campioni per lato dentro la cella (default 2 → media di 4 quote: toglie l'aliasing di un DEM più fitto). */
  supersample?: number;
};

/** Griglia che copre i punti dati (traccia) più il margine, campionando la sorgente di quote. */
export function buildGrid(src: ElevSource, coords: ReadonlyArray<readonly [number, number]>, opts: BuildGridOptions = {}): ElevGrid | null {
  if (!coords.length) return null;
  let w0 = Infinity, e0 = -Infinity, s0 = Infinity, n0 = -Infinity;
  for (const [x, y] of coords) {
    if (x < w0) w0 = x;
    if (x > e0) e0 = x;
    if (y < s0) s0 = y;
    if (y > n0) n0 = y;
  }
  const midLat = (s0 + n0) / 2;
  const mPerDegLat = M_PER_DEG_LAT;
  const mPerDegLng = M_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
  const margin = opts.marginM ?? 600;
  const widthM = (e0 - w0) * mPerDegLng + 2 * margin;
  const heightM = (n0 - s0) * mPerDegLat + 2 * margin;
  let cell = Math.max(2, opts.cellM ?? 10);
  const maxCells = opts.maxCells ?? 360_000;
  if ((widthM / cell) * (heightM / cell) > maxCells) cell = Math.sqrt((widthM * heightM) / maxCells);
  const w = Math.max(3, Math.ceil(widthM / cell));
  const h = Math.max(3, Math.ceil(heightM / cell));
  const west = w0 - margin / mPerDegLng;
  const north = n0 + margin / mPerDegLat;
  const g: ElevGrid = { w, h, cell, z: new Float32Array(w * h), west, north, mPerDegLng, mPerDegLat };
  const ss = Math.max(1, Math.round(opts.supersample ?? 2));
  let valid = 0;
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      let sum = 0;
      let ok = true;
      for (let a = 0; a < ss && ok; a++) {
        for (let b = 0; b < ss; b++) {
          const [lng, lat] = cellToLngLat(g, col + (b + 0.5) / ss - 0.5, row + (a + 0.5) / ss - 0.5);
          const v = src.elevAt(lng, lat);
          if (v == null || v !== v) {
            ok = false;
            break;
          }
          sum += v;
        }
      }
      g.z[row * w + col] = ok ? sum / (ss * ss) : Number.NaN;
      if (ok) valid++;
    }
  }
  return valid > 0 ? g : null;
}

/** Griglia da una funzione analitica z(est, nord) in metri (test e verifiche). Origine = angolo sud-ovest. */
export function gridFromFunction(fn: (east: number, north: number) => number, w: number, h: number, cell: number): ElevGrid {
  const z = new Float32Array(w * h);
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) z[row * w + col] = fn((col + 0.5) * cell, (h - row - 0.5) * cell);
  }
  const mPerDegLat = M_PER_DEG_LAT;
  const mPerDegLng = M_PER_DEG_LAT * Math.cos((46 * Math.PI) / 180);
  return { w, h, cell, z, west: 10, north: 46 + (h * cell) / mPerDegLat, mPerDegLng, mPerDegLat };
}
