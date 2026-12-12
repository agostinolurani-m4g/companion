/**
 * DEM ad alta risoluzione da Mapterhorn (Terrarium, WebP 512 px) per la pendenza del terreno.
 * z14 ≈ 3,3 m/px a 46°N; dove un tile manca (404) si scende a z13/z12 (planet z0-12 ovunque).
 * Solo tile in un corridoio attorno alla traccia, cache LRU, fetch paralleli limitati, annullabile.
 * Funziona anche in un Web Worker (niente DOM se c'è OffscreenCanvas).
 */
import { aspectDeg, hornGradient, metersPerPixel, slopeDeg } from "@/lib/slope/horn";

export const HIRES_URL = "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp";
export const HIRES_TILE = 512;
/** Zoom di lavoro per le analisi sulla traccia (≈ 3,3 m/px a 46°N). */
export const HIRES_ZOOM = 14;
/** Zoom minimo garantito ovunque. */
export const HIRES_FALLBACK_ZOOM = 12;

const MAX_CACHED_TILES = 96; // ~1 MB l'uno decodificato
const MAX_PARALLEL = 6;

const cache = new Map<string, Promise<Float32Array | null>>();
let active = 0;
const waiting: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  active++;
}
function release(): void {
  active--;
  waiting.shift()?.();
}

/** Decodifica Terrarium: (R·256 + G + B/256) − 32768 m. */
export function decodeTerrariumRGBA(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = rgba[j] * 256 + rgba[j + 1] + rgba[j + 2] / 256 - 32768;
  return out;
}

type Fetched = { data: Float32Array | null; keep: boolean };

async function fetchTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<Fetched> {
  await acquire();
  try {
    if (signal?.aborted) return { data: null, keep: false };
    const url = HIRES_URL.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
    const timeout = AbortSignal.timeout(15_000);
    const res = await fetch(url, { mode: "cors", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (res.status === 404) return { data: null, keep: true }; // tile assente: definitivo
    if (!res.ok) return { data: null, keep: false };
    // Niente conversione colore: i byte devono restare quelli del Terrarium.
    const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(HIRES_TILE, HIRES_TILE)
        : Object.assign(document.createElement("canvas"), { width: HIRES_TILE, height: HIRES_TILE });
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) return { data: null, keep: false };
    ctx.drawImage(bmp, 0, 0, HIRES_TILE, HIRES_TILE);
    bmp.close?.();
    return { data: decodeTerrariumRGBA(ctx.getImageData(0, 0, HIRES_TILE, HIRES_TILE).data), keep: true };
  } catch {
    return { data: null, keep: false };
  } finally {
    release();
  }
}

/** Tile DEM 512 px (m, Float32). null se assente o non raggiungibile. Cache LRU condivisa. */
export function getDemTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const p = fetchTile(z, x, y, signal).then((r) => {
    if (!r.keep) cache.delete(key); // errori e annullamenti: al prossimo giro si riprova
    return r.data;
  });
  cache.set(key, p);
  while (cache.size > MAX_CACHED_TILES) cache.delete(cache.keys().next().value as string);
  return p;
}

/** Svuota la cache (test). */
export function clearDemCache(): void {
  cache.clear();
}

/* ------------------------------------------------------------------ */
/* Coordinate                                                          */
/* ------------------------------------------------------------------ */

export const tileId = (z: number, tx: number, ty: number) => ty * 2 ** z + tx;

/** Pixel globali (continui) a zoom z con tile da 512 px. */
export function lngLatToPx(lng: number, lat: number, z: number): { px: number; py: number } {
  const n = HIRES_TILE * 2 ** z;
  const latRad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return {
    px: ((lng + 180) / 360) * n,
    py: ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  };
}

/* ------------------------------------------------------------------ */
/* Campionatore multi-livello                                          */
/* ------------------------------------------------------------------ */

/** Livelli di tile per zoom: zoom → (id tile → quote). */
export type DemLevels = Map<number, Map<number, Float32Array>>;

export type SlopeAspect = { slope: number; aspect: number };

/**
 * Campionatore sincrono: tenta lo zoom più alto e, se mancano tile (anche nel solo
 * 3x3 del kernel), scende allo zoom inferiore. Niente clamp ai bordi: un tile
 * mancante dà null, mai un dato inventato.
 */
export class HiresDem {
  readonly zooms: number[];
  constructor(private readonly levels: DemLevels) {
    this.zooms = [...levels.keys()].sort((a, b) => b - a);
  }

  private px(z: number, gx: number, gy: number): number {
    const tile = this.levels.get(z)?.get(tileId(z, Math.floor(gx / HIRES_TILE), Math.floor(gy / HIRES_TILE)));
    if (!tile) return Number.NaN;
    return tile[(((gy % HIRES_TILE) + HIRES_TILE) % HIRES_TILE) * HIRES_TILE + (((gx % HIRES_TILE) + HIRES_TILE) % HIRES_TILE)];
  }

  /** Quota bilineare a pixel continui (centri dei pixel a +0,5); NaN se manca un vertice. */
  private bilinear(z: number, px: number, py: number): number {
    const fx = px - 0.5;
    const fy = py - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = this.px(z, x0, y0);
    const b = this.px(z, x0 + 1, y0);
    const c = this.px(z, x0, y0 + 1);
    const d = this.px(z, x0 + 1, y0 + 1);
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  elevAt(lng: number, lat: number): number | null {
    for (const z of this.zooms) {
      const { px, py } = lngLatToPx(lng, lat, z);
      const v = this.bilinear(z, px, py);
      if (v === v) return v;
    }
    return null;
  }

  /** Zoom effettivamente usato in un punto (per mostrare la risoluzione reale). */
  zoomAt(lng: number, lat: number): number | null {
    for (const z of this.zooms) {
      const { px, py } = lngLatToPx(lng, lat, z);
      if (this.bilinear(z, px, py) === this.bilinear(z, px, py)) return z;
    }
    return null;
  }

  /**
   * Pendenza (°) e azimut di discesa (°, 0=N) nel punto: Horn 3x3 con passo `stepPx` pixel
   * (default 1 = passo nativo) e scala Mercatore alla latitudine del punto.
   */
  slopeAspectAt(lng: number, lat: number, stepPx = 1): SlopeAspect | null {
    for (const z of this.zooms) {
      const { px, py } = lngLatToPx(lng, lat, z);
      const s = stepPx;
      const e = (dx: number, dy: number) => this.bilinear(z, px + dx * s, py + dy * s);
      const a = e(-1, -1), b = e(0, -1), c = e(1, -1);
      const d = e(-1, 0), f = e(1, 0);
      const g = e(-1, 1), h = e(0, 1), i = e(1, 1);
      const sum = a + b + c + d + f + g + h + i;
      if (sum !== sum) continue; // manca un tile: prova lo zoom inferiore
      const { dzdx, dzdy } = hornGradient(a, b, c, d, f, g, h, i, s * metersPerPixel(lat, z, HIRES_TILE));
      return { slope: slopeDeg(dzdx, dzdy), aspect: aspectDeg(dzdx, dzdy) };
    }
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Caricamento nel corridoio                                           */
/* ------------------------------------------------------------------ */

export type LoadOptions = {
  zoom?: number;
  /** Margine attorno alla traccia (m): corridoio + kernel + analisi di contesto. */
  marginM?: number;
  /** Oltre questo numero di tile allo zoom di lavoro si stringe il margine, poi si scende di zoom. */
  maxTiles?: number;
  signal?: AbortSignal;
};

function tilesAround(points: Array<[number, number]>, z: number, marginM: number): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  for (const [lng, lat] of points) {
    const { px, py } = lngLatToPx(lng, lat, z);
    const m = marginM / metersPerPixel(lat, z, HIRES_TILE) + 2;
    const tx0 = Math.floor((px - m) / HIRES_TILE);
    const tx1 = Math.floor((px + m) / HIRES_TILE);
    const ty0 = Math.floor((py - m) / HIRES_TILE);
    const ty1 = Math.floor((py + m) / HIRES_TILE);
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.set(tileId(z, tx, ty), [tx, ty]);
  }
  return out;
}

/** Punti della traccia diradati (uno ogni ~spacingM) per calcolare i tile necessari. */
export function thinPoints(coords: Array<[number, number]>, spacingM = 200): Array<[number, number]> {
  if (!coords.length) return [];
  const out: Array<[number, number]> = [coords[0]];
  let last = coords[0];
  for (const c of coords) {
    const k = Math.cos((last[1] * Math.PI) / 180);
    if (Math.hypot((c[0] - last[0]) * k, c[1] - last[1]) * 111_320 >= spacingM) {
      out.push(c);
      last = c;
    }
  }
  const end = coords[coords.length - 1];
  if (out[out.length - 1] !== end) out.push(end);
  return out;
}

async function fetchSet(z: number, set: Map<number, [number, number]>, signal?: AbortSignal) {
  const got = new Map<number, Float32Array>();
  const missing: Array<[number, number]> = [];
  await Promise.all(
    [...set.entries()].map(async ([id, [tx, ty]]) => {
      const d = await getDemTile(z, tx, ty, signal);
      if (d) got.set(id, d);
      else missing.push([tx, ty]);
    }),
  );
  return { got, missing };
}

/**
 * Scarica i tile DEM nel corridoio della traccia: zoom di lavoro (default 14), poi il genitore
 * (z13) per i tile assenti e z12 su tutta l'area come rete di sicurezza. null se non c'è nulla.
 */
export async function loadHiresDem(coords: Array<[number, number]>, opts: LoadOptions = {}): Promise<HiresDem | null> {
  if (typeof createImageBitmap === "undefined" || coords.length === 0) return null;
  const pts = thinPoints(coords);
  let z = opts.zoom ?? HIRES_ZOOM;
  let margin = opts.marginM ?? 320;
  const maxTiles = opts.maxTiles ?? 120;
  let set = tilesAround(pts, z, margin);
  while (set.size > maxTiles) {
    if (margin > 100) margin = 100;
    else if (z > HIRES_FALLBACK_ZOOM + 1) z--;
    else break;
    set = tilesAround(pts, z, margin);
  }
  const levels: DemLevels = new Map();
  const top = await fetchSet(z, set, opts.signal);
  if (top.got.size) levels.set(z, top.got);
  if (z - 1 > HIRES_FALLBACK_ZOOM && top.missing.length) {
    const parents = new Map<number, [number, number]>();
    for (const [tx, ty] of top.missing) parents.set(tileId(z - 1, tx >> 1, ty >> 1), [tx >> 1, ty >> 1]);
    const mid = await fetchSet(z - 1, parents, opts.signal);
    if (mid.got.size) levels.set(z - 1, mid.got);
  }
  const base = await fetchSet(HIRES_FALLBACK_ZOOM, tilesAround(pts, HIRES_FALLBACK_ZOOM, Math.max(margin, 700)), opts.signal);
  if (base.got.size && z !== HIRES_FALLBACK_ZOOM) levels.set(HIRES_FALLBACK_ZOOM, base.got);
  if (opts.signal?.aborted || levels.size === 0) return null;
  return new HiresDem(levels);
}

/* ------------------------------------------------------------------ */
/* Finestra di quote per i tile pendenza (protocollo mappa)            */
/* ------------------------------------------------------------------ */

/**
 * Quote del tile (z,x,y) con un bordo di `pad` pixel dai tile vicini (niente cuciture).
 * Tile assente: si usa l'antenato più vicino (fino a z12) con interpolazione bilineare.
 * Vicino assente: il bordo replica l'ultima riga/colonna del tile. null se non c'è alcun dato.
 */
export async function loadElevationWindow(
  z: number,
  x: number,
  y: number,
  opts: { pad?: number; signal?: AbortSignal } = {},
): Promise<Float32Array | null> {
  const pad = opts.pad ?? 1;
  const W = HIRES_TILE + 2 * pad;
  const n = 2 ** z;
  const out = new Float32Array(W * W);
  const T = HIRES_TILE;

  // Il segnale non va al fetch: la promessa è condivisa in cache con altri tile.
  const center = await getDemTile(z, x, y);
  if (opts.signal?.aborted) return null;
  if (center) {
    const nb: Array<Float32Array | null> = await Promise.all(
      [-1, 0, 1].flatMap((dy) =>
        [-1, 0, 1].map((dx) => {
          if (dx === 0 && dy === 0) return center;
          const nx = x + dx;
          const ny = y + dy;
          if (ny < 0 || ny >= n) return null;
          return getDemTile(z, ((nx % n) + n) % n, ny);
        }),
      ),
    );
    const at = (gx: number, gy: number): number => {
      // gx, gy relativi al tile centrale, possono uscire di `pad`
      const dx = gx < 0 ? -1 : gx >= T ? 1 : 0;
      const dy = gy < 0 ? -1 : gy >= T ? 1 : 0;
      const t = nb[(dy + 1) * 3 + (dx + 1)];
      if (t) return t[(gy - dy * T) * T + (gx - dx * T)];
      return center[Math.max(0, Math.min(T - 1, gy)) * T + Math.max(0, Math.min(T - 1, gx))];
    };
    for (let r = 0; r < W; r++) {
      const gy = r - pad;
      if (gy >= 0 && gy < T) {
        out.set(center.subarray(gy * T, gy * T + T), r * W + pad);
        for (let c = 0; c < pad; c++) {
          out[r * W + c] = at(c - pad, gy);
          out[r * W + pad + T + c] = at(T + c, gy);
        }
      } else {
        for (let c = 0; c < W; c++) out[r * W + c] = at(c - pad, gy);
      }
    }
    return out;
  }

  // Fallback: antenato (tile più vasto, meno dettaglio), upsampling bilineare nella griglia di z.
  for (let d = 1; z - d >= 0 && d <= 6; d++) {
    const az = z - d;
    if (az < HIRES_FALLBACK_ZOOM - 3) break;
    const ax = x >> d;
    const ay = y >> d;
    const anc = await getDemTile(az, ax, ay);
    if (!anc) continue;
    const f = 2 ** d;
    for (let r = 0; r < W; r++) {
      for (let c = 0; c < W; c++) {
        // pixel globale a zoom z → coordinate continue nel tile antenato
        const gx = (x * T + c - pad + 0.5) / f - ax * T - 0.5;
        const gy = (y * T + r - pad + 0.5) / f - ay * T - 0.5;
        const cx = Math.max(0, Math.min(T - 1, gx));
        const cy = Math.max(0, Math.min(T - 1, gy));
        const x0 = Math.floor(cx);
        const y0 = Math.floor(cy);
        const x1 = Math.min(T - 1, x0 + 1);
        const y1 = Math.min(T - 1, y0 + 1);
        const tx = cx - x0;
        const ty = cy - y0;
        out[r * W + c] =
          (anc[y0 * T + x0] * (1 - tx) + anc[y0 * T + x1] * tx) * (1 - ty) +
          (anc[y1 * T + x0] * (1 - tx) + anc[y1 * T + x1] * tx) * ty;
      }
    }
    return out;
  }
  return null;
}
