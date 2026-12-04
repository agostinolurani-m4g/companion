/**
 * Motore del panorama: scarica i tile DEM, esegue il raycast e sceglie le vette,
 * a stadi (grezzo → fine → con vette). Non tocca DOM né React: gira in un Web
 * Worker (`panorama.worker.ts`) o, se i worker mancano, sul thread principale.
 *
 * Cache: i tile DEM stanno nella LRU di dem-sample; i risultati per punto
 * (arrotondato a ~10 m) restano qui, quindi tornare su un punto già visto è immediato.
 */
import { createTileSampler, loadDemTilesForBbox, type DemSampler, type DemTiles } from "./dem-sample";
import {
  computeHorizon,
  findVisiblePeaks,
  panoramaFromCore,
  type ElevationSampler,
  type Panorama,
  type PanoramaCore,
  type PanoramaPeak,
} from "./panorama";

export type EngineIn =
  | { type: "compute"; id: number; observer: { lng: number; lat: number }; maxKm: number; nearKm: number }
  | { type: "peaks"; id: number; peaks: PanoramaPeak[] }
  | { type: "cancel" };

export type EngineOut =
  | { type: "pano"; id: number; stage: "coarse" | "fine" | "peaks"; pano: Panorama; ms: number }
  | { type: "error"; id: number; message: string };

export type TileLoader = (
  bbox: { west: number; south: number; east: number; north: number },
  z: number,
  opts: { cancelled: () => boolean },
) => Promise<DemTiles | null>;

const FAR_ZOOM = 9;
const NEAR_ZOOM = 12;
const MAX_RESULTS = 6;

function bboxAround(lng: number, lat: number, km: number) {
  const dLat = km / 111.32;
  const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  return { west: lng - dLng, east: lng + dLng, south: lat - dLat, north: lat + dLat };
}

type Computed = { core: PanoramaCore; sample: ElevationSampler };

export function createPanoramaEngine(emit: (m: EngineOut) => void, loader: TileLoader = loadDemTilesForBbox) {
  let current = 0;
  let latest: Computed | null = null;
  let pendingPeaks: PanoramaPeak[] | null = null;
  const results = new Map<string, { fine: Computed; maxKm: number }>();

  const key = (o: { lng: number; lat: number }, maxKm: number) => `${o.lng.toFixed(4)},${o.lat.toFixed(4)},${maxKm}`;
  const alive = (id: number) => id === current;

  /** Emette lo stadio con le vette già note (se arrivate), altrimenti senza. */
  function emitStage(id: number, stage: "coarse" | "fine" | "peaks", c: Computed, t0: number) {
    const peaks = pendingPeaks ? findVisiblePeaks(c.core, c.sample, pendingPeaks) : [];
    emit({ type: "pano", id, stage, pano: panoramaFromCore(c.core, peaks), ms: performance.now() - t0 });
  }

  async function compute(id: number, observer: { lng: number; lat: number }, maxKm: number, nearKm: number) {
    const t0 = performance.now();
    const cancelled = () => !alive(id);
    const k = key(observer, maxKm);
    const hit = results.get(k);
    if (hit) {
      results.delete(k);
      results.set(k, hit);
      latest = hit.fine;
      emitStage(id, "fine", hit.fine, t0);
      return;
    }
    // Stadio 1: tile lontani (zoom 9) → profilo grezzo a 1° quasi subito.
    const nearP = loader(bboxAround(observer.lng, observer.lat, nearKm + 1), NEAR_ZOOM, { cancelled });
    const farTiles = await loader(bboxAround(observer.lng, observer.lat, maxKm + 2), FAR_ZOOM, { cancelled });
    if (!alive(id)) return;
    if (!farTiles) throw new Error("Modello del terreno non raggiungibile");
    const far = createTileSampler(farTiles, FAR_ZOOM);
    const opts = { maxDistanceM: maxKm * 1000 };
    const coarseCore = computeHorizon(far, observer, { ...opts, stepDeg: 1 });
    if (!coarseCore) throw new Error("Quota del punto non disponibile");
    latest = { core: coarseCore, sample: far };
    emitStage(id, "coarse", latest, t0);

    // Stadio 2: dettaglio vicino (zoom 12) e passo 0,5°.
    const nearTiles = await nearP;
    if (!alive(id)) return;
    let sample: ElevationSampler = far;
    if (nearTiles) {
      const near: DemSampler = createTileSampler(nearTiles, NEAR_ZOOM);
      const nb = bboxAround(observer.lng, observer.lat, nearKm);
      // Il bbox evita di interrogare i tile vicini per punti lontani.
      sample = (lng, lat) =>
        lng >= nb.west && lng <= nb.east && lat >= nb.south && lat <= nb.north ? (near(lng, lat) ?? far(lng, lat)) : far(lng, lat);
    }
    await new Promise((r) => setTimeout(r, 0));
    if (!alive(id)) return;
    const fineCore = computeHorizon(sample, observer, { ...opts, stepDeg: 0.5 });
    if (!fineCore) throw new Error("Quota del punto non disponibile");
    const fine = { core: fineCore, sample };
    latest = fine;
    results.set(k, { fine, maxKm });
    while (results.size > MAX_RESULTS) results.delete(results.keys().next().value as string);
    emitStage(id, "fine", fine, t0);
  }

  return {
    handle(m: EngineIn) {
      if (m.type === "cancel") {
        current++;
        return;
      }
      if (m.type === "compute") {
        current = m.id;
        latest = null;
        pendingPeaks = null;
        compute(m.id, m.observer, m.maxKm, m.nearKm).catch((e) => {
          if (alive(m.id)) emit({ type: "error", id: m.id, message: e instanceof Error ? e.message : "Errore" });
        });
        return;
      }
      if (m.id !== current) return;
      pendingPeaks = m.peaks;
      if (latest) emitStage(m.id, "peaks", latest, performance.now());
    },
  };
}
