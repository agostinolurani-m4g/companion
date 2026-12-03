"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { Map as MaplibreMap } from "maplibre-gl";
import { TerrainObjectsEngine } from "./terrainObjectsEngine";

export type TerrainObjectsOptions = {
  /** Preferenza "objects3d" attiva (vale sia in 3D sia nella vista 2D piatta). */
  enabled: boolean;
  /** Quota neve (m) per innevare chiome e rocce; null = niente neve. */
  snowlineM: number | null;
  dark: boolean;
};

/**
 * Alberi, massi ed edifici sul terreno (3D da zoom ~13.4, 2D piatto da ~14.3), con ombre proiettate. Gli alberi sono posizionati in modo procedurale
 * dentro le aree boschive mappate da OSM (OpenMapTiles): non sono alberi reali singoli.
 * Con `enabled` falso non c'e' nessun lavoro (nessun layer, nessun worker).
 */
export function useTerrainObjects(
  mapRef: RefObject<MaplibreMap | null>,
  ready: boolean,
  styleEpoch: number,
  opts: TerrainObjectsOptions,
): void {
  const engineRef = useRef<TerrainObjectsEngine | null>(null);
  const { enabled, snowlineM, dark } = opts;
  const initRef = useRef({ snowlineM, dark });
  useEffect(() => {
    initRef.current = { snowlineM, dark };
  });

  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !ready || !map) return;
    const engine = new TerrainObjectsEngine(map, initRef.current);
    engineRef.current = engine;
    engine.start();
    return () => {
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
    // styleEpoch: dopo il reload dello stile layer e sorgenti vanno ricreati
  }, [enabled, ready, styleEpoch, mapRef]);

  useEffect(() => {
    engineRef.current?.setOptions({ snowlineM, dark });
  }, [snowlineM, dark, enabled, ready, styleEpoch]);
}
