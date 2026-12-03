import maplibregl from "maplibre-gl";
import { DEM_MAXZOOM, DEM_TILE_SIZE, OPEN_DEM_TILES } from "@/lib/map/topo-style";
import type { SnowWorkerCancel, SnowWorkerRequest, SnowWorkerResponse } from "./snow.worker";

export const SNOW_PROTOCOL = "hmrsnow";
const OUT = 256;
/** RGBA grezzo = 256 KB a tile: cache piccola. Le tile vuote non occupano memoria (solo la chiave). */
const CACHE_MAX = 64;
const EMPTY_MAX = 4000;
/** Job in volo per worker (il fetch del DEM e asincrono: 2 nascondono la latenza). */
const INFLIGHT_PER_WORKER = 2;

type Job = {
  req: Omit<SnowWorkerRequest, "id">;
  signal: AbortSignal;
  resolve: (r: Uint8ClampedArray | null) => void;
  reject: (e: unknown) => void;
  onAbort: () => void;
};
type InFlight = { job: Job; worker: number };

let workers: Worker[] | null = null;
let busy: number[] = [];
let seq = 0;
/** Coda LIFO: l'ultima richiesta e quella della vista corrente. */
const queue: Job[] = [];
const inflight = new Map<number, InFlight>();
const cache = new Map<string, ArrayBuffer>();
const emptyKeys = new Set<string>();
let registered = false;
let emptyData: ImageData | null = null;

function poolSize(): number {
  const hc = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  if (hc <= 4) return 1;
  if (hc >= 12) return 3;
  return 2;
}

function abortError(): DOMException {
  return new DOMException("abort", "AbortError");
}

function getWorkers(): Worker[] {
  if (workers) return workers;
  const n = poolSize();
  workers = [];
  busy = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const w = new Worker(new URL("./snow.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (ev: MessageEvent<SnowWorkerResponse>) => {
      const f = inflight.get(ev.data.id);
      if (!f) return; // job annullato: il risultato si scarta
      inflight.delete(ev.data.id);
      busy[f.worker]--;
      f.job.signal.removeEventListener("abort", f.job.onAbort);
      if (ev.data.rgba) f.job.resolve(new Uint8ClampedArray(ev.data.rgba));
      else if (ev.data.empty) f.job.resolve(null);
      else f.job.reject(new Error(ev.data.error ?? "errore neve"));
      pump();
    };
    workers.push(w);
  }
  return workers;
}

function pump(): void {
  const ws = getWorkers();
  while (queue.length > 0) {
    let wi = -1;
    for (let i = 0; i < ws.length; i++) if (busy[i] < INFLIGHT_PER_WORKER && (wi < 0 || busy[i] < busy[wi])) wi = i;
    if (wi < 0) return;
    const job = queue.pop()!;
    if (job.signal.aborted) {
      job.signal.removeEventListener("abort", job.onAbort);
      job.reject(abortError());
      continue;
    }
    const id = ++seq;
    inflight.set(id, { job, worker: wi });
    busy[wi]++;
    ws[wi].postMessage({ id, ...job.req } satisfies SnowWorkerRequest);
  }
}

/** Accoda il calcolo; con abort la tile in coda sparisce subito, quella in volo viene annullata nel worker. */
function compute(req: Job["req"], signal: AbortSignal): Promise<Uint8ClampedArray | null> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const job: Job = {
      req,
      signal,
      resolve,
      reject,
      onAbort: () => {
        const qi = queue.indexOf(job);
        if (qi >= 0) {
          queue.splice(qi, 1);
          reject(abortError());
          return;
        }
        for (const [id, f] of inflight) {
          if (f.job !== job) continue;
          inflight.delete(id);
          busy[f.worker]--;
          workers?.[f.worker].postMessage({ cancel: id } satisfies SnowWorkerCancel);
          reject(abortError());
          pump();
          return;
        }
      },
    };
    signal.addEventListener("abort", job.onAbort, { once: true });
    queue.push(job);
    pump();
  });
}

/** URL template per la sorgente raster (quota neve gia quantizzata). */
export function snowTileUrl(snowlineM: number, dark: boolean, rock = true): string {
  return `${SNOW_PROTOCOL}://{z}/{x}/{y}?l=${Math.round(snowlineM)}&d=${dark ? 1 : 0}&r=${rock ? 1 : 0}`;
}

/**
 * Bitmap nuova per ogni richiesta (da RGBA grezzo): MapLibre non la chiude ma la carica in texture,
 * quindi non condividiamo mai bitmap tra richieste.
 */
function toBitmap(rgba: Uint8ClampedArray | null): Promise<ImageBitmap> {
  if (!rgba) {
    emptyData ??= new ImageData(OUT, OUT);
    return createImageBitmap(emptyData);
  }
  return createImageBitmap(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, OUT, OUT));
}

export function registerSnowProtocol(): void {
  if (registered) return;
  registered = true;
  maplibregl.addProtocol(SNOW_PROTOCOL, async (params, abort) => {
    const m = /^hmrsnow:\/\/(\d+)\/(\d+)\/(\d+)\?l=(-?\d+)&d=([01])(?:&r=([01]))?/.exec(params.url);
    if (!m) throw new Error("URL neve non valido");
    const [z, x, y, l] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    const dark = m[5] === "1";
    const rock = m[6] !== "0";
    const key = params.url;
    if (emptyKeys.has(key)) return { data: await toBitmap(null) };
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return { data: await toBitmap(new Uint8ClampedArray(hit)) };
    }
    if (abort.signal.aborted) throw abortError();
    const rgba = await compute(
      { z, x, y, snowline: l, dark, rock, demUrl: OPEN_DEM_TILES, demMaxZoom: DEM_MAXZOOM, demSize: DEM_TILE_SIZE },
      abort.signal,
    );
    if (!rgba) {
      emptyKeys.add(key);
      if (emptyKeys.size > EMPTY_MAX) emptyKeys.delete(emptyKeys.values().next().value as string);
      return { data: await toBitmap(null) };
    }
    // Il buffer resta in cache: createImageBitmap ne fa una copia, quindi non viene mai modificato.
    cache.set(key, rgba.buffer as ArrayBuffer);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    return { data: await toBitmap(rgba) };
  });
}
