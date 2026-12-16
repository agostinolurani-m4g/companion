/**
 * Lancia l'analisi del terreno nel Web Worker. Un worker per richiesta: se la traccia
 * cambia a metà calcolo lo si termina, senza aspettare un risultato che non serve più.
 */
import { runTerrainJob, type TerrainJobInput, type TerrainJobResult } from "@/lib/avalanche-sim/terrain-job";
import type { TerrainWorkerIn, TerrainWorkerOut } from "@/lib/avalanche-sim/terrain.worker";

export function analyzeTerrainInWorker(input: TerrainJobInput, signal: AbortSignal): Promise<TerrainJobResult | null> {
  if (typeof Worker === "undefined") return runTerrainJob(input, signal);
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = new Worker(new URL("./terrain.worker.ts", import.meta.url), { type: "module" });
    } catch {
      resolve(runTerrainJob(input, signal));
      return;
    }
    const done = (r: TerrainJobResult | null) => {
      signal.removeEventListener("abort", onAbort);
      w.terminate();
      resolve(r);
    };
    const onAbort = () => done(null);
    signal.addEventListener("abort", onAbort);
    w.onmessage = (ev: MessageEvent<TerrainWorkerOut>) => done(ev.data.result);
    w.onerror = () => done(null);
    const msg: TerrainWorkerIn = { id: 1, input };
    w.postMessage(msg);
  });
}
