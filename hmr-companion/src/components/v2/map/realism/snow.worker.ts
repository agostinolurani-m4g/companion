/// <reference lib="webworker" />
/**
 * Worker: genera una tile PNG 256px di neve (RGBA) dal DEM terrarium.
 * Pendenza/esposizione/curvatura dal DEM, rumore in coordinate mondo (tile senza cuciture).
 */
import { compositeInto, rockAlphaRaw, rockColorInto, rockContrast, smoothstep, snowAlphaRaw, snowColorInto, snowShade } from "@/lib/map/snow-cover";

export type SnowWorkerCancel = { cancel: number };
export type SnowWorkerRequest = {
  id: number;
  z: number;
  x: number;
  y: number;
  snowline: number;
  dark: boolean;
  /** Disegna la roccia dal DEM (false su basi raster/ortofoto). */
  rock: boolean;
  demUrl: string; // con {z}/{x}/{y}
  demMaxZoom: number;
  demSize: number;
};
/** `rgba` = 256x256 RGBA grezzo; `empty` = tile completamente trasparente (nessun buffer). */
export type SnowWorkerResponse = { id: number; rgba?: ArrayBuffer; empty?: boolean; error?: string };

const OUT = 256;
const BORDER = 4;
const EARTH = 40075016.686;

// --- cache DEM decodificati (LRU) ---
const demCache = new Map<string, Promise<Float32Array | null>>();
const DEM_CACHE_MAX = 48;

function loadDem(req: SnowWorkerRequest, z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`;
  const hit = demCache.get(key);
  if (hit) {
    demCache.delete(key);
    demCache.set(key, hit);
    return hit;
  }
  const size = req.demSize;
  const p = (async () => {
    try {
      const res = await fetch(req.demUrl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob());
      const cv = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = cv.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const px = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const out = new Float32Array(cv.width * cv.height);
      for (let i = 0; i < out.length; i++) out[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
      void size;
      return out;
    } catch {
      return null;
    }
  })();
  demCache.set(key, p);
  if (demCache.size > DEM_CACHE_MAX) demCache.delete(demCache.keys().next().value as string);
  return p;
}

// --- massimi a blocchi per tile DEM (early exit conservativo) ---
const BLK = 16;
type DemMax = { nb: number; blocks: Float32Array; max: number };
const demMaxCache = new WeakMap<Float32Array, DemMax>();
function demMaxOf(t: Float32Array, side: number): DemMax {
  let m = demMaxCache.get(t);
  if (m) return m;
  const nb = Math.ceil(side / BLK);
  const blocks = new Float32Array(nb * nb).fill(-Infinity);
  let max = -Infinity;
  for (let y = 0; y < side; y++) {
    const row = y * side;
    const brow = Math.floor(y / BLK) * nb;
    for (let x = 0; x < side; x++) {
      const v = t[row + x];
      const bi = brow + Math.floor(x / BLK);
      if (v > blocks[bi]) blocks[bi] = v;
      if (v > max) max = v;
    }
  }
  m = { nb, blocks, max };
  demMaxCache.set(t, m);
  return m;
}

// --- rumore value-noise deterministico ---
function hash2(ix: number, iy: number): number {
  let h = (ix * 374761393 + iy * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}
function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Rumore frattale -1..1 in metri mondo. */
function worldNoise(mx: number, my: number): number {
  return (vnoise(mx / 700, my / 700) * 0.5 + vnoise(mx / 190, my / 190) * 0.3 + vnoise(mx / 55, my / 55) * 0.2) * 1.15;
}

const cancelled = new Set<number>();
const scratchSnow = new Float64Array(3);
const scratchRock = new Float64Array(3);
const scratchOut = new Float64Array(3);

async function render(req: SnowWorkerRequest): Promise<SnowWorkerResponse> {
  const { z, x, y, snowline, dark, rock, demMaxZoom, demSize } = req;
  const dz = Math.min(z, demMaxZoom);
  const shift = z - dz;
  const scale = 2 ** shift; // quante tile z per una tile DEM
  const tx = Math.floor(x / scale);
  const ty = Math.floor(y / scale);

  // Griglia 3x3 di tile DEM attorno a quella dell'antenato.
  const nTiles = 2 ** dz;
  const tiles: (Float32Array | null)[] = await Promise.all(
    [-1, 0, 1].flatMap((dy) =>
      [-1, 0, 1].map((dx) => {
        const nx = ((tx + dx) % nTiles + nTiles) % nTiles;
        const ny = ty + dy;
        if (ny < 0 || ny >= nTiles) return Promise.resolve(null);
        return loadDem(req, dz, nx, ny);
      }),
    ),
  );
  const id = req.id;
  if (cancelled.delete(id)) return { id, empty: true }; // annullata dal main thread
  const center = tiles[4];
  if (!center) return { id, empty: true };
  const dsz = demSize;
  const demSide = Math.round(Math.sqrt(center.length)); // pixel effettivi

  // Coordinata in pixel DEM (relativi all'angolo della tile antenato) per un pixel output (con bordo).
  const subX = (x - tx * scale) / scale; // frazione 0..1 dell'antenato
  const subY = (y - ty * scale) / scale;
  const pxPerOut = (demSide / scale) / OUT; // pixel DEM per pixel output
  const x0 = subX * demSide;
  const y0 = subY * demSide;

  // Early exit: massimo DEM nella finestra della tile (+bordo), conservativo (blocchi 16px, +-5 m di rumore).
  const skipBelow = Math.min(snowline - 600, 800);
  {
    const xlo = Math.floor(x0 - BORDER * pxPerOut) - 1;
    const xhi = Math.ceil(x0 + (OUT + BORDER) * pxPerOut) + 1;
    const ylo = Math.floor(y0 - BORDER * pxPerOut) - 1;
    const yhi = Math.ceil(y0 + (OUT + BORDER) * pxPerOut) + 1;
    let winMax = -Infinity;
    for (let gy = Math.max(-1, Math.floor(ylo / demSide)); gy <= Math.min(1, Math.floor(yhi / demSide)); gy++) {
      for (let gx = Math.max(-1, Math.floor(xlo / demSide)); gx <= Math.min(1, Math.floor(xhi / demSide)); gx++) {
        const t = tiles[(gy + 1) * 3 + (gx + 1)];
        if (!t) {
          winMax = Math.max(winMax, demMaxOf(center, demSide).max); // tile mancante: bordo del centro
          continue;
        }
        const dm = demMaxOf(t, demSide);
        const lx0 = Math.max(0, xlo - gx * demSide);
        const lx1 = Math.min(demSide - 1, xhi - gx * demSide);
        const ly0 = Math.max(0, ylo - gy * demSide);
        const ly1 = Math.min(demSide - 1, yhi - gy * demSide);
        // Le tile esterne a +-1 sono clampate: se la finestra le oltrepassa uso il massimo intero.
        if ((gx === -1 && xlo < -demSide) || (gx === 1 && xhi >= 2 * demSide) || (gy === -1 && ylo < -demSide) || (gy === 1 && yhi >= 2 * demSide)) {
          winMax = Math.max(winMax, dm.max);
          continue;
        }
        for (let by = Math.floor(ly0 / BLK); by <= Math.floor(ly1 / BLK); by++)
          for (let bx = Math.floor(lx0 / BLK); bx <= Math.floor(lx1 / BLK); bx++) {
            const v = dm.blocks[by * dm.nb + bx];
            if (v > winMax) winMax = v;
          }
      }
    }
    if (winMax + 5 < skipBelow) return { id, empty: true };
  }

  const elevAtInt = (ix: number, iy: number): number => {
    // ix, iy in pixel DEM relativi all'antenato; puo uscire dalla tile.
    const cx = Math.floor(ix / demSide);
    const cy = Math.floor(iy / demSide);
    const gx = Math.max(-1, Math.min(1, cx));
    const gy = Math.max(-1, Math.min(1, cy));
    let t = tiles[(gy + 1) * 3 + (gx + 1)];
    let lx = ix - gx * demSide;
    let ly = iy - gy * demSide;
    if (!t) {
      t = center;
      lx = Math.max(0, Math.min(demSide - 1, lx));
      ly = Math.max(0, Math.min(demSide - 1, ly));
    } else {
      lx = Math.max(0, Math.min(demSide - 1, lx));
      ly = Math.max(0, Math.min(demSide - 1, ly));
    }
    return t[ly * demSide + lx];
  };
  const elevBilinear = (fx: number, fy: number): number => {
    const ax = Math.floor(fx - 0.5);
    const ay = Math.floor(fy - 0.5);
    const u = fx - 0.5 - ax;
    const v = fy - 0.5 - ay;
    const a = elevAtInt(ax, ay);
    const b = elevAtInt(ax + 1, ay);
    const c = elevAtInt(ax, ay + 1);
    const d = elevAtInt(ax + 1, ay + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };

  // Elevazioni (OUT + 2*BORDER)^2
  const W = OUT + BORDER * 2;
  const E = new Float32Array(W * W);
  // Mercator-m del tile
  const tileM = EARTH / 2 ** z;
  const originMx = x * tileM - EARTH / 2;
  const originMy = EARTH / 2 - y * tileM;
  const lat0 = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z))) * 180) / Math.PI;
  const detail = z > demMaxZoom ? Math.min(1, (z - demMaxZoom) / 2) : 0;
  const pxM = tileM / OUT; // metri mercatore per pixel output
  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      const ox = i - BORDER + 0.5;
      const oy = j - BORDER + 0.5;
      let e = elevBilinear(x0 + ox * pxPerOut, y0 + oy * pxPerOut);
      if (detail > 0) {
        const mx = originMx + ox * pxM;
        const my = originMy - oy * pxM;
        e += (vnoise(mx / 14, my / 14) * 0.6 + vnoise(mx / 5, my / 5) * 0.4) * 5 * detail;
      }
      E[j * W + i] = e;
    }
  }

  const hGround = pxM * Math.cos((lat0 * Math.PI) / 180); // metri reali per pixel
  const k = Math.max(1, Math.min(BORDER, Math.round(14 / hGround)));
  const step = hGround * k;
  const data = new Uint8ClampedArray(OUT * OUT * 4);
  const R2D = 180 / Math.PI;
  let any = false;
  const snowCut = snowline - 600;
  const grainAmp = smoothstep(11, 14, z);
  for (let j = 0; j < OUT; j++) {
    for (let i = 0; i < OUT; i++) {
      const ci = i + BORDER;
      const cj = j + BORDER;
      const e = E[cj * W + ci];
      if (e < skipBelow) continue; // sotto neve e roccia: pixel vuoto
      const eE = E[cj * W + ci + k];
      const eW = E[cj * W + ci - k];
      const eS = E[(cj + k) * W + ci];
      const eN = E[(cj - k) * W + ci];
      const dzdx = (eE - eW) / (2 * step);
      const dzdy = (eN - eS) / (2 * step); // nord positivo
      const slope = Math.atan(Math.hypot(dzdx, dzdy)) * R2D;
      const aspect = ((Math.atan2(-dzdx, -dzdy) * R2D) + 360) % 360;
      const lap = (eE + eW + eS + eN - 4 * e) / step; // <0 convesso
      const curv = Math.max(-1, Math.min(1, -lap / 1.3));
      const mx = originMx + (i + 0.5) * pxM;
      const my = originMy - (j + 0.5) * pxM;
      const noise = worldNoise(mx, my);
      let a = e < snowCut ? 0 : snowAlphaRaw(e, slope, aspect, curv, noise, snowline);
      // Neve sottile: meno coprente, il terreno traspare nella zona di transizione.
      if (a > 0.004) a = Math.min(0.97, a * (0.55 + 0.45 * smoothstep(0, 0.7, a)) * 1.05);
      else a = 0;
      const ra = rock ? rockAlphaRaw(e, slope, noise, a) : 0;
      if (a <= 0 && ra <= 0.01) continue;
      // Ombra: forte sui pendii, piu morbida sul piano; cavita leggermente piu scure.
      const shade = Math.max(0, Math.min(1, snowShade(slope, aspect) - Math.max(0, -curv) * 0.06 + noise * 0.03));
      scratchRock[0] = scratchRock[1] = scratchRock[2] = 0;
      if (ra > 0.01) {
        // Grana fine in metri mondo (sfumata sotto z13, dove un pixel e > 10 m).
        const grain = (vnoise(mx / 7, my / 7) * 0.55 + vnoise(mx / 2.6, my / 2.6) * 0.45) * grainAmp;
        rockColorInto(rockContrast(shade, curv, grain), dark, noise * 0.6, scratchRock);
      }
      snowColorInto(shade, dark, scratchSnow);
      const pa = compositeInto(scratchSnow, a, scratchRock, ra, scratchOut);
      const o = (j * OUT + i) * 4;
      data[o] = scratchOut[0];
      data[o + 1] = scratchOut[1];
      data[o + 2] = scratchOut[2];
      data[o + 3] = Math.round(pa * 255);
      any = true;
    }
  }
  void dsz;
  if (!any) return { id, empty: true };
  return { id, rgba: data.buffer as ArrayBuffer };
}

self.onmessage = (ev: MessageEvent<SnowWorkerRequest | SnowWorkerCancel>) => {
  const msg = ev.data;
  if ("cancel" in msg) {
    cancelled.add(msg.cancel);
    if (cancelled.size > 256) cancelled.delete(cancelled.values().next().value as number);
    return;
  }
  render(msg)
    .then((res) => (self as unknown as Worker).postMessage(res, res.rgba ? [res.rgba] : []))
    .catch((e: unknown) =>
      (self as unknown as Worker).postMessage({ id: msg.id, error: e instanceof Error ? e.message : "errore" } satisfies SnowWorkerResponse),
    );
};
