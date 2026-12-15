/**
 * Analisi del terreno di una gita in un colpo solo: DEM ad alta risoluzione, griglia,
 * modello valanghivo (zone di distacco + scorrimento) e campioni lungo la traccia.
 * Gira in un Web Worker (terrain.worker.ts): sul thread principale bloccherebbe la mappa.
 */
import { buildModel, modelImage, type ModelImage } from "@/lib/avalanche-sim/exposure";
import { buildGrid } from "@/lib/avalanche-sim/grid";
import { analyzeTrackHires, type TerrainPoint } from "@/lib/ski-terrain";
import { loadHiresDem } from "@/lib/slope/dem-hires";
import { metersPerPixel } from "@/lib/slope/horn";

export type TerrainJobInput = { ascent: [number, number][] | null; descent: [number, number][] | null };

export type TerrainJobResult = {
  ascent: TerrainPoint[];
  descent: TerrainPoint[];
  /** Passo del DEM usato (m). */
  demM: number | null;
  /** Passo della griglia del modello (m), null se il modello non è stato calcolato. */
  modelM: number | null;
  /** Zone di distacco trovate nell'area. */
  zones: number;
  image: ModelImage | null;
  /** Tempo di calcolo del modello (ms). */
  ms: number;
};

/** Margine attorno alla traccia (m): distacchi a monte e arresti a valle. */
export const MODEL_MARGIN_M = 600;
export const MODEL_CELL_M = 10;

export async function runTerrainJob(input: TerrainJobInput, signal?: AbortSignal): Promise<TerrainJobResult | null> {
  const all = [...(input.ascent ?? []), ...(input.descent ?? [])];
  if (all.length < 2) return null;
  const dem = await loadHiresDem(all, { signal, marginM: MODEL_MARGIN_M, maxTiles: 160 });
  if (!dem || signal?.aborted) return null;
  const z = dem.zoomAt(all[0][0], all[0][1]);
  const demM = z != null ? metersPerPixel(all[0][1], z, 512) : null;
  const t0 = performance.now();
  let model = null;
  try {
    const grid = buildGrid(dem, all, { cellM: MODEL_CELL_M, marginM: MODEL_MARGIN_M });
    model = grid ? buildModel(grid) : null;
  } catch {
    model = null; // il modello è un di più: senza, resta l'analisi delle pendenze
  }
  const ms = performance.now() - t0;
  const leg = (c: [number, number][] | null) => (c && c.length >= 2 ? analyzeTrackHires(dem, c, { model }) : []);
  return {
    ascent: leg(input.ascent),
    descent: leg(input.descent),
    demM,
    modelM: model ? model.grid.cell : null,
    zones: model ? model.release.zones.length : 0,
    image: model ? modelImage(model) : null,
    ms,
  };
}
