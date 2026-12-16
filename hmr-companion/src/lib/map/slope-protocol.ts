import maplibregl from "maplibre-gl";
import { loadElevationWindow, HIRES_TILE } from "@/lib/slope/dem-hires";
import { renderSlopeTileUpsampled, slopeGrid } from "@/lib/slope/slope-tile";
import { metersPerPixel } from "@/lib/slope/horn";

let registered = false;

/** Zoom nativo del DEM per la pendenza (z14 ≈ 3,3 m/px a 46°N). */
export const SLOPE_NATIVE_ZOOM = 14;
/** Oltre lo zoom nativo i tile si calcolano interpolando la pendenza: niente quadretti ingranditi. */
export const SLOPE_MAX_ZOOM = 18;
const UP_PAD = 2;
export const SLOPE_MIN_ZOOM = 9;
/** Passo su cui si misura la pendenza (m): quello delle carte delle pendenze swisstopo. */
export const SLOPE_STEP_M = 10;

/** Passo di Horn in pixel per avere ~SLOPE_STEP_M al suolo nel tile (z, y). */
function hornStep(z: number, y: number): number {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z))) * 180) / Math.PI;
  return Math.max(1, Math.min(4, Math.round(SLOPE_STEP_M / metersPerPixel(lat, z, SLOPE_TILE_SIZE))));
}
export const SLOPE_TILE_SIZE = HIRES_TILE;

async function encodePng(rgba: Uint8ClampedArray, size: number): Promise<ArrayBuffer> {
  const img = new ImageData(new Uint8ClampedArray(rgba), size, size);
  if (typeof OffscreenCanvas !== "undefined") {
    const c = new OffscreenCanvas(size, size);
    c.getContext("2d")!.putImageData(img, 0, 0);
    return (await c.convertToBlob({ type: "image/png" })).arrayBuffer();
  }
  const c = Object.assign(document.createElement("canvas"), { width: size, height: size });
  c.getContext("2d")!.putImageData(img, 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  if (!blob) throw new Error("PNG non generato");
  return blob.arrayBuffer();
}

let blank: ArrayBuffer | null = null;
async function blankTile(): Promise<ArrayBuffer> {
  blank ??= await encodePng(new Uint8ClampedArray(SLOPE_TILE_SIZE * SLOPE_TILE_SIZE * 4), SLOPE_TILE_SIZE);
  return blank.slice(0);
}

/**
 * Registra una volta il protocollo `hmr-slope://z/x/y`: tile PNG 512 px con la pendenza del
 * terreno (Horn per pixel dal DEM Mapterhorn), trasparenti sotto i 30°.
 */
export function ensureSlopeProtocol(): void {
  if (registered) return;
  maplibregl.addProtocol("hmr-slope", async (params, abortController) => {
    const m = /^hmr-slope:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`URL tile pendenza non valido: ${params.url}`);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (z > SLOPE_NATIVE_ZOOM) {
      const d = z - SLOPE_NATIVE_ZOOM;
      const ax = x >> d;
      const ay = y >> d;
      const k = hornStep(SLOPE_NATIVE_ZOOM, ay);
      const up = await loadElevationWindow(SLOPE_NATIVE_ZOOM, ax, ay, { pad: UP_PAD + k, signal: abortController.signal });
      if (!up) return { data: await blankTile() };
      const W = SLOPE_TILE_SIZE + 2 * (UP_PAD + k);
      const slopes = slopeGrid(up, W, SLOPE_NATIVE_ZOOM, ay, SLOPE_TILE_SIZE, -UP_PAD, k);
      const r = renderSlopeTileUpsampled(slopes, W - 2 * k, UP_PAD, d, x, y, ax, ay, SLOPE_TILE_SIZE);
      return { data: r.any ? await encodePng(r.rgba, SLOPE_TILE_SIZE) : await blankTile() };
    }
    const k = hornStep(z, y);
    const win = await loadElevationWindow(z, x, y, { pad: k, signal: abortController.signal });
    if (!win) return { data: await blankTile() };
    const slopes = slopeGrid(win, SLOPE_TILE_SIZE + 2 * k, z, y, SLOPE_TILE_SIZE, 0, k);
    const { rgba, any } = renderSlopeTileUpsampled(slopes, SLOPE_TILE_SIZE, 0, 0, x, y, x, y, SLOPE_TILE_SIZE);
    return { data: any ? await encodePng(rgba, SLOPE_TILE_SIZE) : await blankTile() };
  });
  registered = true;
}
