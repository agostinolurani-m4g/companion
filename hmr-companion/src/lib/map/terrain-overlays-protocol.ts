import maplibregl from "maplibre-gl";
import { loadElevationWindow, HIRES_TILE } from "@/lib/slope/dem-hires";
import { renderAspectTile, renderCliffsTile } from "@/lib/slope/aspect-cliff-tile";
import { decodeCriticalRulesParam, renderCriticalAvalancheTile } from "@/lib/slope/critical-avalanche-tile";
import { metersPerPixel } from "@/lib/slope/horn";

let registeredAspect = false;
let registeredCliffs = false;
let registeredCritAvalanche = false;

export const TERRAIN_OVERLAY_MIN_ZOOM = 9;
export const TERRAIN_OVERLAY_MAX_ZOOM = 14;
export const TERRAIN_OVERLAY_TILE_SIZE = HIRES_TILE;
export const ASPECT_TILES_URL = "hmr-aspect://{z}/{x}/{y}";
export const CLIFFS_TILES_URL = "hmr-cliffs://{z}/{x}/{y}";

function hornStep(z: number, y: number, targetStepM: number): number {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z))) * 180) / Math.PI;
  return Math.max(1, Math.min(4, Math.round(targetStepM / metersPerPixel(lat, z, TERRAIN_OVERLAY_TILE_SIZE))));
}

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
  blank ??= await encodePng(
    new Uint8ClampedArray(TERRAIN_OVERLAY_TILE_SIZE * TERRAIN_OVERLAY_TILE_SIZE * 4),
    TERRAIN_OVERLAY_TILE_SIZE,
  );
  return blank.slice(0);
}

/** Registra il protocollo `hmr-aspect://z/x/y` (esposizione versanti >15° da DEM). */
export function ensureAspectProtocol(): void {
  if (registeredAspect) return;
  maplibregl.addProtocol("hmr-aspect", async (params, abortController) => {
    const m = /^hmr-aspect:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`URL tile esposizione non valido: ${params.url}`);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const k = hornStep(z, y, 12);
    const win = await loadElevationWindow(z, x, y, { pad: k, signal: abortController.signal });
    if (!win) return { data: await blankTile() };
    const { rgba, any } = renderAspectTile(win, z, y, TERRAIN_OVERLAY_TILE_SIZE, k, 15);
    return { data: any ? await encodePng(rgba, TERRAIN_OVERLAY_TILE_SIZE) : await blankTile() };
  });
  registeredAspect = true;
}

/** Registra il protocollo `hmr-cliffs://z/x/y` (dirupi e pareti >50° da DEM). */
export function ensureCliffsProtocol(): void {
  if (registeredCliffs) return;
  maplibregl.addProtocol("hmr-cliffs", async (params, abortController) => {
    const m = /^hmr-cliffs:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`URL tile dirupi non valido: ${params.url}`);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const k = hornStep(z, y, 6);
    const win = await loadElevationWindow(z, x, y, { pad: k, signal: abortController.signal });
    if (!win) return { data: await blankTile() };
    const { rgba, any } = renderCliffsTile(win, z, y, TERRAIN_OVERLAY_TILE_SIZE, k, 50);
    return { data: any ? await encodePng(rgba, TERRAIN_OVERLAY_TILE_SIZE) : await blankTile() };
  });
  registeredCliffs = true;
}

/**
 * Registra `hmr-avalanche-crit://z/x/y?r=<rules>`: maschera DEM dinamica delle zone critiche
 * del bollettino EAWS del giorno (pendenza >=30° + esposizione + fascia di quota).
 */
export function ensureCriticalAvalancheProtocol(): void {
  if (registeredCritAvalanche) return;
  maplibregl.addProtocol("hmr-avalanche-crit", async (params, abortController) => {
    const m = /^hmr-avalanche-crit:\/\/(\d+)\/(\d+)\/(\d+)(?:\?r=([^&]+))?/.exec(params.url);
    if (!m) throw new Error(`URL tile zone critiche non valido: ${params.url}`);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const rules = decodeCriticalRulesParam(m[4] ? decodeURIComponent(m[4]) : "");
    if (rules.length === 0) return { data: await blankTile() };
    const k = hornStep(z, y, 10);
    const win = await loadElevationWindow(z, x, y, { pad: k, signal: abortController.signal });
    if (!win) return { data: await blankTile() };
    const { rgba, any } = renderCriticalAvalancheTile(win, z, y, rules, TERRAIN_OVERLAY_TILE_SIZE, k, 30);
    return { data: any ? await encodePng(rgba, TERRAIN_OVERLAY_TILE_SIZE) : await blankTile() };
  });
  registeredCritAvalanche = true;
}
