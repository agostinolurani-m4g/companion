/**
 * Disegno della roccia dal DEM, alla maniera della carta svizzera: dove il terreno è molto
 * ripido si tracciano tratti lungo la linea di massima pendenza (più fitti e pesanti sui
 * versanti in ombra, luce da nord-ovest) sopra una velatura grigia. Pochi tratti, ben leggibili. Non dipende dai poligoni OSM, quindi funziona ovunque ci sia il DEM.
 *
 * Funzioni pure su array tipizzati: i semi dei tratti stanno su una griglia globale (hash delle
 * coordinate), così i tile combaciano senza cuciture.
 */
import { metersPerPixel } from "@/lib/slope/horn";

/** Bordo di quote richiesto attorno al tile (pixel): i tratti nascono anche fuori dal tile. */
export const ROCK_PAD = 40;
/** Pendenza (°) dove la roccia comincia ad apparire e dove è piena. */
export const ROCK_SLOPE_START = 36;
export const ROCK_SLOPE_FULL = 47;

/** Classi di peso dei tratti (dal versante al sole a quello in ombra). */
export const ROCK_WEIGHTS = 4;

export type RockTile = {
  /** Velatura RGBA size×size. */
  tint: Uint8ClampedArray;
  /** Per classe di peso: polilinee [x0,y0,x1,y1,…] in pixel del tile. */
  strokes: Float32Array[][];
  any: boolean;
};

/** Lato della cella dei semi (px): un tratto al massimo per cella. Più grande = più pulito e veloce. */
const CELL = 7;

function hash(ix: number, iy: number, k: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(k + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/* Campi di lavoro riusati tra un tile e l'altro (allocare 4 array da 1,4 MB a tile costa). */
let scratchN = 0;
let sDx = new Float32Array(0);
let sDy = new Float32Array(0);
let sRock = new Float32Array(0);
let sShade = new Float32Array(0);

/**
 * @param win quote (m) di (size+2·pad)² pixel, righe da nord
 * @param dark tema scuro: inchiostro chiaro, più forte sui versanti illuminati
 */
export function buildRockTile(
  win: Float32Array,
  z: number,
  x: number,
  y: number,
  size = 512,
  pad = ROCK_PAD,
  dark = false,
): RockTile {
  const W = size + 2 * pad;
  const N = W * W;
  const strokes: Float32Array[][] = Array.from({ length: ROCK_WEIGHTS }, () => []);
  const tint = new Uint8ClampedArray(size * size * 4);

  const n = size * 2 ** z;
  const latC = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5) * size) / n))) * 180) / Math.PI;
  const mpp = metersPerPixel(latC, z, size);

  if (scratchN !== N) {
    scratchN = N;
    sDx = new Float32Array(N); // direzione di discesa (unitaria), x verso est
    sDy = new Float32Array(N); // y verso sud
    sRock = new Float32Array(N); // 0..1
    sShade = new Float32Array(N); // 0 = al sole, 1 = in ombra
  } else {
    sRock.fill(0);
  }
  const dx = sDx;
  const dy = sDy;
  const rock = sRock;
  const shade = sShade;

  const tanStart = Math.tan((ROCK_SLOPE_START * Math.PI) / 180);
  const tanFull = Math.tan((ROCK_SLOPE_FULL * Math.PI) / 180);
  const tanStart2 = tanStart * tanStart;
  const invRange = 1 / (tanFull - tanStart);
  // Luce da nord-ovest, 45° sull'orizzonte: vettore verso la luce (x est, y sud, z su).
  const LX = -0.5;
  const LY = -0.5;
  const LZ = Math.SQRT1_2;
  const [tr, tg, tb] = dark ? [176, 186, 196] : [112, 102, 94];
  const a0 = dark ? 0.05 : 0.07;
  const a1 = dark ? 0.2 : 0.25;
  let any = false;
  // Gradiente di Horn (3x3 pesato): liscia da sé gli scalini del DEM, senza una passata di sfocatura.
  const k = 1 / (8 * mpp);
  const e = win;
  for (let r = 1; r < W - 1; r++) {
    const inRow = r >= pad && r < pad + size;
    for (let c = 1, i = r * W + 1; c < W - 1; c++, i++) {
      const nw = e[i - W - 1];
      const ne = e[i - W + 1];
      const sw = e[i + W - 1];
      const se = e[i + W + 1];
      const gx = (ne + 2 * e[i + 1] + se - nw - 2 * e[i - 1] - sw) * k;
      const gy = (sw + 2 * e[i + W] + se - nw - 2 * e[i - W] - ne) * k;
      // niente Math.hypot (lento): quasi tutti i pixel escono qui col solo confronto
      const t2 = gx * gx + gy * gy;
      if (t2 < tanStart2) continue;
      const t = Math.sqrt(t2);
      const u = Math.min(1, (t - tanStart) * invRange);
      const rk = u * u * (3 - 2 * u);
      rock[i] = rk;
      dx[i] = -gx / t;
      dy[i] = -gy / t;
      const lambert = (-gx * LX - gy * LY + LZ) / Math.sqrt(t2 + 1);
      const sh = Math.max(0, Math.min(1, 0.5 - (lambert - LZ) * 1.25));
      shade[i] = sh;
      any = true;
      // Velatura: corpo grigio della parete, più scura in ombra.
      if (inRow && c >= pad && c < pad + size) {
        const p = ((r - pad) * size + c - pad) * 4;
        tint[p] = tr;
        tint[p + 1] = tg;
        tint[p + 2] = tb;
        tint[p + 3] = 255 * rk * (a0 + a1 * (dark ? 1 - sh : sh));
      }
    }
  }
  if (!any) return { tint, strokes, any: false };

  /* Tratti: un seme per cella, un solo hash per seme (i numeri casuali sono i suoi bit). */
  const gx0 = x * size - pad;
  const gy0 = y * size - pad;
  const cx0 = Math.floor(gx0 / CELL);
  const cy0 = Math.floor(gy0 / CELL);
  const cx1 = Math.floor((gx0 + W - 1) / CELL);
  const cy1 = Math.floor((gy0 + W - 1) / CELL);
  const buf = new Float32Array(32);
  const lim = W - 2;
  // Agli zoom alti il terreno è più "grande" sullo schermo: tratti più lunghi.
  const lenScale = z >= 16 ? 1.7 : z >= 15 ? 1.35 : 1;
  const lo = pad - 2;
  const hi = pad + size + 2;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const h = (hash(cx, cy, z) * 4294967296) >>> 0;
      let px = (cx + (h & 255) / 256) * CELL - gx0;
      let py = (cy + ((h >>> 8) & 255) / 256) * CELL - gy0;
      if (px < 1 || py < 1 || px >= lim || py >= lim) continue;
      let i = (py | 0) * W + (px | 0);
      const rk = rock[i];
      if (rk < 0.2) continue;
      const s = dark ? 1 - 0.65 * shade[i] : shade[i];
      if (((h >>> 16) & 255) / 256 > rk * (0.3 + 0.7 * s)) continue;
      const len = (7 + 9 * (((h >>> 24) & 15) / 15)) * (0.6 + 0.5 * s) * lenScale;
      let m = 0;
      const sx = px;
      const sy = py;
      buf[m++] = px - pad;
      buf[m++] = py - pad;
      // passo di 2 px lungo la linea di caduta
      for (let d = 2; d <= len && m < 30; d += 2) {
        px += dx[i] * 2;
        py += dy[i] * 2;
        if (px < 1 || py < 1 || px >= lim || py >= lim) break;
        i = (py | 0) * W + (px | 0);
        if (rock[i] < 0.06) break;
        buf[m++] = px - pad;
        buf[m++] = py - pad;
      }
      if (m < 4) continue;
      if ((sx < lo && px < lo) || (sy < lo && py < lo) || (sx > hi && px > hi) || (sy > hi && py > hi)) continue;
      const w = s * (0.6 + 0.4 * ((h >>> 28) / 15));
      strokes[Math.min(ROCK_WEIGHTS - 1, Math.floor(w * ROCK_WEIGHTS))].push(buf.slice(0, m));
    }
  }
  return { tint, strokes, any: true };
}
