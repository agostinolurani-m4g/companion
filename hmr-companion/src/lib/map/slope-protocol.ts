import maplibregl from "maplibre-gl";
import { loadElevationWindow, HIRES_TILE } from "@/lib/slope/dem-hires";
import { renderSlopeTile } from "@/lib/slope/slope-tile";

let registered = false;

/** Zoom massimo dei tile pendenza: oltre MapLibre fa l'overzoom (z14 ≈ 3,3 m/px a 46°N). */
export const SLOPE_MAX_ZOOM = 14;
export const SLOPE_MIN_ZOOM = 9;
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
    const win = await loadElevationWindow(z, x, y, { pad: 1, signal: abortController.signal });
    if (!win) return { data: await blankTile() };
    const { rgba, any } = renderSlopeTile(win, z, y, SLOPE_TILE_SIZE);
    return { data: any ? await encodePng(rgba, SLOPE_TILE_SIZE) : await blankTile() };
  });
  registered = true;
}
