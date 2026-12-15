/**
 * Render di un tile pendenza (RGBA) da una finestra di quote con bordo di 1 pixel.
 * Horn per pixel a passo nativo, scala Mercatore per riga, colore per classe,
 * trasparente sotto la prima classe (30°). Solo array tipizzati.
 */
import { hornGradient, metersPerPixel, slopeDeg } from "@/lib/slope/horn";
import { SLOPE_BREAKS, SLOPE_RGBA } from "@/lib/slope/classes";

/**
 * @param win quote (Float32) di (size+2)² pixel, righe da nord, bordo di 1 px
 * @param z zoom del tile; @param y indice riga del tile (per la latitudine di ogni riga)
 * @returns RGBA size×size e se c'è almeno un pixel colorato
 */
export function renderSlopeTile(
  win: Float32Array,
  z: number,
  y: number,
  size = 512,
  minSlope: number = SLOPE_BREAKS[0],
): { rgba: Uint8ClampedArray; any: boolean } {
  const W = size + 2;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const n = size * 2 ** z;
  let any = false;
  const b1 = SLOPE_BREAKS[1];
  const b2 = SLOPE_BREAKS[2];
  const b3 = SLOPE_BREAKS[3];
  for (let r = 0; r < size; r++) {
    // latitudine del centro riga (Mercatore inverso)
    const py = y * size + r + 0.5;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) * 180) / Math.PI;
    const s = metersPerPixel(lat, z, size);
    const o = (r + 1) * W + 1;
    for (let c = 0; c < size; c++) {
      const i = o + c;
      const { dzdx, dzdy } = hornGradient(
        win[i - W - 1], win[i - W], win[i - W + 1],
        win[i - 1], win[i + 1],
        win[i + W - 1], win[i + W], win[i + W + 1],
        s,
      );
      const slope = slopeDeg(dzdx, dzdy);
      if (!(slope >= minSlope)) continue;
      const k = slope >= b3 ? 4 : slope >= b2 ? 3 : slope >= b1 ? 2 : 1;
      const col = SLOPE_RGBA[k];
      const p = (r * size + c) * 4;
      rgba[p] = col[0];
      rgba[p + 1] = col[1];
      rgba[p + 2] = col[2];
      rgba[p + 3] = col[3];
      any = true;
    }
  }
  return { rgba, any };
}

/**
 * Pendenza (°) per pixel di una finestra di quote larga `W` (bordo di `k` pixel incluso): restituisce
 * la griglia interna (W-2k)², NaN dove manca il dato. `rowOffset` = riga di tile del primo pixel interno.
 * `k` = passo di Horn in pixel: con un DEM a 3 m il passo 1 segue ogni gradino del terreno e dà
 * striature; a ~10 m (come le carte swisstopo) le classi diventano zone compatte e leggibili.
 */
export function slopeGrid(win: Float32Array, W: number, z: number, y: number, size: number, rowOffset: number, k = 1): Float32Array {
  const S = W - 2 * k;
  const kW = k * W;
  const out = new Float32Array(S * S);
  const n = size * 2 ** z;
  for (let r = 0; r < S; r++) {
    const py = y * size + r + rowOffset + 0.5;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) * 180) / Math.PI;
    const s = metersPerPixel(lat, z, size) * k;
    const o = (r + k) * W + k;
    for (let c = 0; c < S; c++) {
      const i = o + c;
      const { dzdx, dzdy } = hornGradient(
        win[i - kW - k], win[i - kW], win[i - kW + k],
        win[i - k], win[i + k],
        win[i + kW - k], win[i + kW], win[i + kW + k],
        s,
      );
      out[r * S + c] = slopeDeg(dzdx, dzdy);
    }
  }
  return out;
}

/**
 * Tile pendenza oltre lo zoom nativo del DEM: la pendenza si calcola sulla griglia del tile antenato e
 * si interpola (bilineare) sui pixel del tile richiesto prima di classificarla. I confini fra le classi
 * diventano curve continue invece dei quadretti di un'immagine ingrandita.
 * @param slopes griglia di pendenze dell'antenato con bordo di `pad` pixel, lato `S`
 * @param d differenza di zoom; (x, y) tile richiesto; (ax, ay) tile antenato
 */
export function renderSlopeTileUpsampled(
  slopes: Float32Array,
  S: number,
  pad: number,
  d: number,
  x: number,
  y: number,
  ax: number,
  ay: number,
  size = 512,
  minSlope: number = SLOPE_BREAKS[0],
): { rgba: Uint8ClampedArray; any: boolean } {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const f = 2 ** d;
  const b1 = SLOPE_BREAKS[1];
  const b2 = SLOPE_BREAKS[2];
  const b3 = SLOPE_BREAKS[3];
  let any = false;
  for (let r = 0; r < size; r++) {
    const fy = (y * size + r + 0.5) / f - ay * size - 0.5 + pad;
    const y0 = Math.max(0, Math.min(S - 2, Math.floor(fy)));
    const ty = Math.max(0, Math.min(1, fy - y0));
    for (let c = 0; c < size; c++) {
      const fx = (x * size + c + 0.5) / f - ax * size - 0.5 + pad;
      const x0 = Math.max(0, Math.min(S - 2, Math.floor(fx)));
      const tx = Math.max(0, Math.min(1, fx - x0));
      const i = y0 * S + x0;
      const slope = (slopes[i] * (1 - tx) + slopes[i + 1] * tx) * (1 - ty) + (slopes[i + S] * (1 - tx) + slopes[i + S + 1] * tx) * ty;
      if (!(slope >= minSlope)) continue;
      const col = SLOPE_RGBA[slope >= b3 ? 4 : slope >= b2 ? 3 : slope >= b1 ? 2 : 1];
      const p = (r * size + c) * 4;
      rgba[p] = col[0];
      rgba[p + 1] = col[1];
      rgba[p + 2] = col[2];
      rgba[p + 3] = col[3];
      any = true;
    }
  }
  return { rgba, any };
}
