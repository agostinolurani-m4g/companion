/// <reference lib="webworker" />
import { runTerrainJob, type TerrainJobInput, type TerrainJobResult } from "./terrain-job";

export type TerrainWorkerIn = { id: number; input: TerrainJobInput };
export type TerrainWorkerOut = { id: number; result: TerrainJobResult | null; error?: string };

self.onmessage = async (ev: MessageEvent<TerrainWorkerIn>) => {
  const { id, input } = ev.data;
  try {
    const result = await runTerrainJob(input);
    const out: TerrainWorkerOut = { id, result };
    self.postMessage(out, result?.image ? [result.image.rgba.buffer] : []);
  } catch (e) {
    const out: TerrainWorkerOut = { id, result: null, error: e instanceof Error ? e.message : String(e) };
    self.postMessage(out);
  }
};
