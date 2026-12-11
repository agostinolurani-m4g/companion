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
