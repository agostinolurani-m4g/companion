/// <reference lib="webworker" />
/**
 * Worker: scarica le tile vettoriali OpenMapTiles z14, decodifica `landcover` / `water` e genera in modo
 * procedurale le istanze (alberi, arbusti, massi). Gli alberi NON sono reali: sono posizioni generate
 * dentro le aree boschive mappate da OSM.
 */
import Pbf from "pbf";
import { VectorTile } from "@mapbox/vector-tile";
import { DEM_ZOOM, ancestorUV, attachElevation, classifyRings, finalizeInstances, scatterTile, terrariumElev, tileCenterLat, treelineM, type Polygon, type ScatterClass } from "@/lib/map/scatter";

export type WorkerIn =
  | { type: "init"; tilejsonUrl: string; demUrl: string; spacingScale: number; maxPerTile: number }
  | { type: "tile"; key: string; z: number; x: number; y: number };

export type WorkerOut =
  | { type: "ready" }
  | { type: "tile"; key: string; data: Float32Array | null; grp?: Uint8Array; demOk?: boolean; error?: string };
// data = istanze finali (stride FINAL_STRIDE, specie/taglie gia' calcolate), grp = gruppo mesh per istanza

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let tileUrl: string | null = null;
let tilejsonUrl = "";
let demUrl = "";
let spacingScale = 1;
let maxPerTile = 20000;
const aborts = new Map<string, AbortController>();

async function resolveTemplate(): Promise<string> {
  if (tileUrl) return tileUrl;
  const res = await fetch(tilejsonUrl);
  if (!res.ok) throw new Error(`TileJSON ${res.status}`);
  const json = (await res.json()) as { tiles?: string[] };
  const t = json.tiles?.[0];
  if (!t) throw new Error("TileJSON senza tiles");
  tileUrl = t;
  return t;
}

function classOf(cls: unknown, sub: unknown): ScatterClass | null {
  if (cls === "wood") return "wood";
  if (cls === "rock") return sub === "scree" ? "scree" : "rock";
  if (cls === "grass") {
    if (sub === "scrub") return "scrub";
    if (sub === "heath") return "heath";
  }
  return null;
}

function geometry(feature: { loadGeometry(): { x: number; y: number }[][] }): Polygon[] {
  const rings = feature.loadGeometry().map((r) => {
    const flat = new Array<number>(r.length * 2);
    for (let i = 0; i < r.length; i++) {
      flat[i * 2] = r[i].x;
      flat[i * 2 + 1] = r[i].y;
    }
    return flat;
  });
  return classifyRings(rings);
}

/* ───────── DEM Terrarium (Mapterhorn z12): quota reale per ogni istanza, anche senza terreno 3D ───────── */

type Dem = { grid: Float32Array; size: number };
const demCache = new Map<string, Promise<Dem | null>>();
const DEM_CACHE_MAX = 10;

async function fetchDem(z: number, x: number, y: number): Promise<Dem | null> {
  try {
    const res = await fetch(demUrl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const w = bmp.width;
    const h = bmp.height;
    const oc = new OffscreenCanvas(w, h);
    const c = oc.getContext("2d", { willReadFrequently: true });
    if (!c || w !== h) return null;
    c.drawImage(bmp, 0, 0);
    bmp.close();
    const px = c.getImageData(0, 0, w, h).data;
    const grid = new Float32Array(w * h);
    for (let i = 0; i < grid.length; i++) grid[i] = terrariumElev(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    return { grid, size: w };
  } catch {
    return null;
  }
}

function getDem(z: number, x: number, y: number): Promise<Dem | null> {
  const key = `${z}/${x}/${y}`;
  let p = demCache.get(key);
  if (p) {
    demCache.delete(key); // LRU: riporta in coda
    demCache.set(key, p);
    return p;
  }
  p = fetchDem(z, x, y).then((d) => {
    if (!d) demCache.delete(key); // non memorizzare i fallimenti
    return d;
  });
  demCache.set(key, p);
  while (demCache.size > DEM_CACHE_MAX) demCache.delete(demCache.keys().next().value as string);
  return p;
}

async function handleTile(key: string, z: number, x: number, y: number): Promise<void> {
  const ac = new AbortController();
  aborts.set(key, ac);
  try {
    const tpl = await resolveTemplate();
    const url = tpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
    const res = await fetch(url, { signal: ac.signal });
    if (res.status === 404 || res.status === 204) {
      ctx.postMessage({ type: "tile", key, data: null } satisfies WorkerOut);
      return;
    }
    if (!res.ok) throw new Error(`tile ${res.status}`);
    const buf = await res.arrayBuffer();
    if (ac.signal.aborted) return; // annullata: niente decodifica/scatter
    const vt = new VectorTile(new Pbf(new Uint8Array(buf)));
    const areas: { cls: ScatterClass; poly: Polygon }[] = [];
    const water: Polygon[] = [];
    const lc = vt.layers.landcover;
    if (lc) {
      for (let i = 0; i < lc.length; i++) {
        const f = lc.feature(i);
        if (f.type !== 3) continue;
        const c = classOf(f.properties.class, f.properties.subclass);
        if (!c) continue;
        for (const poly of geometry(f)) areas.push({ cls: c, poly });
      }
    }
    const wl = vt.layers.water;
    if (wl) {
      for (let i = 0; i < wl.length; i++) {
        const f = wl.feature(i);
        if (f.type === 3) water.push(...geometry(f));
      }
    }
    if (areas.length === 0) {
      ctx.postMessage({ type: "tile", key, data: null } satisfies WorkerOut);
      return;
    }
    if (ac.signal.aborted) return;
    const scattered = scatterTile({ z, x, y, areas, water, spacingScale, maxInstances: maxPerTile });
    const a = ancestorUV(z, x, y, 0, 0, DEM_ZOOM);
    let dem = await getDem(DEM_ZOOM, a.ax, a.ay);
    if (!dem) dem = await getDem(DEM_ZOOM, a.ax, a.ay); // un solo nuovo tentativo
    if (ac.signal.aborted) return;
    const raw = attachElevation(scattered, z, x, y, dem, DEM_ZOOM);
    const { fin, grp } = finalizeInstances(raw, treelineM(tileCenterLat(z, y)));
    ctx.postMessage({ type: "tile", key, data: fin, grp, demOk: !!dem } satisfies WorkerOut, [fin.buffer, grp.buffer]);
  } catch (e) {
    if ((e as Error).name === "AbortError") return;
    ctx.postMessage({ type: "tile", key, data: null, error: String((e as Error).message ?? e) } satisfies WorkerOut);
  } finally {
    aborts.delete(key);
  }
}

ctx.onmessage = (ev: MessageEvent<WorkerIn | { type: "cancel"; key: string }>) => {
  const m = ev.data;
  if (m.type === "init") {
    tilejsonUrl = m.tilejsonUrl;
    demUrl = m.demUrl;
    spacingScale = m.spacingScale;
    maxPerTile = m.maxPerTile;
    ctx.postMessage({ type: "ready" } satisfies WorkerOut);
  } else if (m.type === "tile") {
    void handleTile(m.key, m.z, m.x, m.y);
  } else if (m.type === "cancel") {
    aborts.get(m.key)?.abort();
  }
};
