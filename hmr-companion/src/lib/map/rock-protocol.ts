import maplibregl from "maplibre-gl";
import { loadElevationWindow } from "@/lib/slope/dem-hires";
import { ROCK_TILE_SIZE } from "@/lib/map/rock-source";
import { buildRockTile, ROCK_PAD, ROCK_WEIGHTS } from "@/lib/map/rock-tile";

let registered = false;

/* Larghezza e opacità dei tratti per classe di peso (sole → ombra). */
const WIDTH = [0.7, 0.9, 1.15, 1.45];
const ALPHA_LIGHT = [0.34, 0.5, 0.66, 0.82];
const ALPHA_DARK = [0.16, 0.24, 0.32, 0.42];

type Ctx2d = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type TileImage = ImageBitmap | ArrayBuffer;

/** Con OffscreenCanvas il tile passa a MapLibre come ImageBitmap: niente codifica/decodifica PNG. */
function makeCanvas(size: number): { ctx: Ctx2d; finish: () => Promise<TileImage> } {
  if (typeof OffscreenCanvas !== "undefined") {
    const c = new OffscreenCanvas(size, size);
    return { ctx: c.getContext("2d")!, finish: async () => c.transferToImageBitmap() };
  }
  const c = Object.assign(document.createElement("canvas"), { width: size, height: size });
  return {
    ctx: c.getContext("2d")!,
    finish: async () => {
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
      if (!blob) throw new Error("PNG non generato");
      return blob.arrayBuffer();
    },
  };
}

const blankTile = (): Promise<TileImage> => makeCanvas(ROCK_TILE_SIZE).finish();

/**
 * Registra una volta il protocollo `hmr-rock://tema/z/x/y`: tile 512 px con il disegno
 * della roccia calcolato dal DEM Mapterhorn (vedi rock-tile.ts), trasparenti dove non è ripido.
 */
export function ensureRockProtocol(): void {
  if (registered) return;
  maplibregl.addProtocol("hmr-rock", async (params, abortController) => {
    const m = /^hmr-rock:\/\/(light|dark)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`URL tile roccia non valido: ${params.url}`);
    const dark = m[1] === "dark";
    const [z, x, y] = [Number(m[2]), Number(m[3]), Number(m[4])];
    const win = await loadElevationWindow(z, x, y, { pad: ROCK_PAD, signal: abortController.signal });
    if (!win) return { data: await blankTile() };
    const tile = buildRockTile(win, z, x, y, ROCK_TILE_SIZE, ROCK_PAD, dark);
    if (!tile.any) return { data: await blankTile() };
    const { ctx, finish } = makeCanvas(ROCK_TILE_SIZE);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(tile.tint), ROCK_TILE_SIZE, ROCK_TILE_SIZE), 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const ink = dark ? "214,222,230" : "58,50,44";
    for (let w = 0; w < ROCK_WEIGHTS; w++) {
      const list = tile.strokes[w];
      if (!list.length) continue;
      ctx.strokeStyle = `rgba(${ink},${(dark ? ALPHA_DARK : ALPHA_LIGHT)[w]})`;
      ctx.lineWidth = WIDTH[w];
      ctx.beginPath();
      for (const s of list) {
        ctx.moveTo(s[0], s[1]);
        for (let i = 2; i < s.length; i += 2) ctx.lineTo(s[i], s[i + 1]);
      }
      ctx.stroke();
    }
    return { data: await finish() };
  });
  registered = true;
}
