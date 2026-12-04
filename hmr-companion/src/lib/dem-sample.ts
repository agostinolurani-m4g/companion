/**
 * Quote da tile DEM Terrarium (AWS Terrain Tiles), lette nel browser.
 * Stessa sorgente usata per ombreggiatura/curve: nessuna API esterna extra, cache HTTP.
 */
export const DEM_TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
export const DEM_ZOOM = 13;
const TILE = 256;

/** Decodifica Terrarium: (R·256 + G + B/256) − 32768 metri. */
export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/** Coordinate pixel globali (Web Mercator) a zoom z. */
export function lngLatToPixel(lng: number, lat: number, z: number): { px: number; py: number } {
  const n = TILE * 2 ** z;
  const px = ((lng + 180) / 360) * n;
  const latRad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  const py = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { px, py };
}

/** Quote (m) di un tile 256x256, già decodificate (Float32): niente conversioni RGBA a ogni campione. */
type TileData = Float32Array | null;
const MAX_CACHED_TILES = 240;
const MAX_PARALLEL_FETCH = 8;
/** LRU: la Map conserva l'ordine d'inserimento, ogni uso sposta in coda. */
const cache = new Map<string, Promise<TileData>>();

let active = 0;
const waiting: Array<() => void> = [];
async function acquireSlot(): Promise<void> {
  if (active >= MAX_PARALLEL_FETCH) await new Promise<void>((r) => waiting.push(r));
  active++;
}
function releaseSlot(): void {
  active--;
  waiting.shift()?.();
}

function decodeTile(rgba: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(TILE * TILE);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = rgba[j] * 256 + rgba[j + 1] + rgba[j + 2] / 256 - 32768;
  return out;
}

async function fetchTile(z: number, x: number, y: number, cancelled?: () => boolean): Promise<TileData> {
  await acquireSlot();
  try {
    // Se nel frattempo l'utente ha cambiato punto, non scaricare i tile ancora in coda.
    if (cancelled?.()) return null;
    const url = DEM_TILE_URL.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
    const res = await fetch(url, { mode: "cors", signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(TILE, TILE)
        : Object.assign(document.createElement("canvas"), { width: TILE, height: TILE });
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0);
    bmp.close?.();
    return decodeTile(ctx.getImageData(0, 0, TILE, TILE).data);
  } catch {
    return null;
  } finally {
    releaseSlot();
  }
}

async function loadTile(z: number, x: number, y: number, cancelled?: () => boolean): Promise<TileData> {
  const key = `${z}/${x}/${y}`;
  let p = cache.get(key);
  if (p) {
    cache.delete(key);
    cache.set(key, p);
    return p;
  }
  p = fetchTile(z, x, y, cancelled).then((d) => {
    // Fallimenti e annullamenti non restano in cache: al prossimo tentativo si riprova.
    if (!d) cache.delete(key);
    return d ?? null;
  });
  cache.set(key, p);
  while (cache.size > MAX_CACHED_TILES) cache.delete(cache.keys().next().value as string);
  return p;
}

function pixelElev(data: Float32Array, x: number, y: number): number {
  return data[Math.max(0, Math.min(TILE - 1, y)) * TILE + Math.max(0, Math.min(TILE - 1, x))];
}

/**
 * Quote (m) per una lista di [lng, lat], con interpolazione bilineare.
 * Restituisce null se il DEM non è raggiungibile o non siamo nel browser.
 */
export async function demElevations(points: Array<[number, number]>, z = DEM_ZOOM): Promise<number[] | null> {
  if (typeof window === "undefined" || typeof createImageBitmap === "undefined") return null;
  // Scarica in parallelo tutti i tile toccati (in serie un percorso lungo impiegava secondi).
  const needed = new Map<string, [number, number]>();
  for (const [lng, lat] of points) {
    const { px, py } = lngLatToPixel(lng, lat, z);
    const x0 = Math.floor(px - 0.5);
    const y0 = Math.floor(py - 0.5);
    for (const gx of [x0, x0 + 1]) {
      for (const gy of [y0, y0 + 1]) {
        const tx = Math.floor(gx / TILE);
        const ty = Math.floor(gy / TILE);
        needed.set(`${tx}/${ty}`, [tx, ty]);
      }
    }
  }
  await Promise.all([...needed.values()].map(([tx, ty]) => loadTile(z, tx, ty)));

  const out: number[] = [];
  for (const [lng, lat] of points) {
    const { px, py } = lngLatToPixel(lng, lat, z);
    const fx = px - 0.5;
    const fy = py - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const samples: number[] = [];
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const gx = x0 + dx;
      const gy = y0 + dy;
      const data = await loadTile(z, Math.floor(gx / TILE), Math.floor(gy / TILE));
      if (!data) return null;
      samples.push(pixelElev(data, ((gx % TILE) + TILE) % TILE, ((gy % TILE) + TILE) % TILE));
    }
    const top = samples[0] * (1 - tx) + samples[1] * tx;
    const bottom = samples[2] * (1 - tx) + samples[3] * tx;
    out.push(top * (1 - ty) + bottom * ty);
  }
  return out;
}

/** Campionatore sincrono di quote su un'area già scaricata (null fuori area/tile mancante). */
export type DemSampler = (lng: number, lat: number) => number | null;

/** Tile DEM già decodificati, indicizzati da `tileKey(z, tx, ty)`. */
export type DemTiles = Map<number, Float32Array>;
export const tileKey = (z: number, tx: number, ty: number) => ty * 2 ** z + tx;

/**
 * Campionatore bilineare sincrono sui tile dati. Niente allocazioni per campione:
 * il caso comune (4 vertici nello stesso tile) non fa nessuna ricerca in mappa.
 */
export function createTileSampler(tiles: DemTiles, z: number): DemSampler {
  const n = TILE * 2 ** z;
  const scale = 2 ** z;
  // Tabella lat → pixel Y (Mercator) sull'estensione dei tile: l'interpolazione lineare costa
  // molto meno di tan+cos+log per campione e l'errore è < 1e-5 px. Fuori estensione: formula esatta.
  let minTy = Infinity;
  let maxTy = -Infinity;
  for (const k of tiles.keys()) {
    const ty = Math.floor(k / scale);
    if (ty < minTy) minTy = ty;
    if (ty > maxTy) maxTy = ty;
  }
  const yAt = (lat: number) => {
    const latRad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  };
  const latOfY = (py: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) * 180) / Math.PI;
  const LUT_N = 2048;
  const latTop = minTy <= maxTy ? latOfY(minTy * TILE) : 0;
  const latBot = minTy <= maxTy ? latOfY((maxTy + 1) * TILE) : 0;
  const lut = new Float64Array(LUT_N + 1);
  for (let i = 0; i <= LUT_N; i++) lut[i] = yAt(latTop + ((latBot - latTop) * i) / LUT_N);
  const lutK = LUT_N / (latBot - latTop || 1);
  let lastKey = -1;
  let lastTile: Float32Array | undefined;
  const get = (tx: number, ty: number): Float32Array | undefined => {
    const k = ty * scale + tx;
    if (k !== lastKey) {
      lastKey = k;
      lastTile = tiles.get(k);
    }
    return lastTile;
  };
  const at = (gx: number, gy: number): number => {
    const d = get(Math.floor(gx / TILE), Math.floor(gy / TILE));
    return d ? d[(((gy % TILE) + TILE) % TILE) * TILE + (((gx % TILE) + TILE) % TILE)] : Number.NaN;
  };
  return (lng, lat) => {
    const px = ((lng + 180) / 360) * n;
    const u = (lat - latTop) * lutK;
    let py: number;
    if (u >= 0 && u < LUT_N) {
      const i = Math.floor(u);
      py = lut[i] + (lut[i + 1] - lut[i]) * (u - i);
    } else py = yAt(lat);
    const fx = px - 0.5;
    const fy = py - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const lx = x0 - Math.floor(x0 / TILE) * TILE;
    const ly = y0 - Math.floor(y0 / TILE) * TILE;
    let s00: number, s10: number, s01: number, s11: number;
    if (lx < TILE - 1 && ly < TILE - 1) {
      const d = get(Math.floor(x0 / TILE), Math.floor(y0 / TILE));
      if (!d) return null;
      const i = ly * TILE + lx;
      s00 = d[i];
      s10 = d[i + 1];
      s01 = d[i + TILE];
      s11 = d[i + TILE + 1];
    } else {
      s00 = at(x0, y0);
      s10 = at(x0 + 1, y0);
      s01 = at(x0, y0 + 1);
      s11 = at(x0 + 1, y0 + 1);
    }
    if (s00 !== s00 || s10 !== s10 || s01 !== s01 || s11 !== s11) return null;
    return (s00 * (1 - tx) + s10 * tx) * (1 - ty) + (s01 * (1 - tx) + s11 * tx) * ty;
  };
}

/**
 * Scarica (con cache LRU condivisa e fetch paralleli limitati) i tile DEM che
 * coprono il bbox a zoom `z`. Funziona anche in un Web Worker. `null` se più di
 * 100 tile o nessun tile raggiungibile.
 */
export async function loadDemTilesForBbox(
  bbox: { west: number; south: number; east: number; north: number },
  z: number,
  opts: { cancelled?: () => boolean } = {},
): Promise<DemTiles | null> {
  if (typeof createImageBitmap === "undefined") return null;
  const a = lngLatToPixel(bbox.west, bbox.north, z);
  const b = lngLatToPixel(bbox.east, bbox.south, z);
  const tx0 = Math.floor(a.px / TILE);
  const ty0 = Math.floor(a.py / TILE);
  const tx1 = Math.floor(b.px / TILE);
  const ty1 = Math.floor(b.py / TILE);
  const w = tx1 - tx0 + 1;
  if (w * (ty1 - ty0 + 1) > 100) return null;
  const tiles: DemTiles = new Map();
  // Dal centro verso fuori: i tile vicini all'osservatore arrivano per primi.
  const cx = (tx0 + tx1) / 2;
  const cy = (ty0 + ty1) / 2;
  const order = Array.from({ length: w * (ty1 - ty0 + 1) }, (_, i) => [tx0 + (i % w), ty0 + Math.floor(i / w)] as const).sort(
    (p, q) => Math.hypot(p[0] - cx, p[1] - cy) - Math.hypot(q[0] - cx, q[1] - cy),
  );
  await Promise.all(
    order.map(async ([tx, ty]) => {
      const data = await loadTile(z, tx, ty, opts.cancelled);
      if (data) tiles.set(tileKey(z, tx, ty), data);
    }),
  );
  return tiles.size ? tiles : null;
}

/**
 * Scarica i tile DEM che coprono il bbox a zoom `z` e restituisce un
 * campionatore sincrono (bilineare). Serve per calcoli con centinaia di
 * migliaia di campioni (panorama), dove l'await per punto sarebbe troppo lento.
 */
export async function demSamplerForBbox(
  bbox: { west: number; south: number; east: number; north: number },
  z: number,
): Promise<DemSampler | null> {
  if (typeof window === "undefined" || typeof createImageBitmap === "undefined") return null;
  const tiles = await loadDemTilesForBbox(bbox, z);
  return tiles ? createTileSampler(tiles, z) : null;
}
