"use client";

import { useEffect, useState, type RefObject } from "react";
import type { Map as MaplibreMap, RasterTileSource } from "maplibre-gl";
import { reliefInsertBefore } from "@/lib/map/topo-style";
import {
  estimateSnowline,
  NO_SNOW_LINE_M,
  quantizeSnowline,
  seasonalSnowline,
  WINTER_SNOWLINE_M,
} from "@/lib/map/snow-cover";
import { snowCellsForBbox } from "@/lib/snow-depth";
import { registerSnowProtocol, snowTileUrl } from "./snowProtocol";

export type SnowCoverOptions = {
  /** Layer attivo (neve e/o roccia dal DEM), in 2D e in 3D. */
  enabled: boolean;
  /** Disegna la neve; false = solo roccia sulle pareti ripide. */
  snow?: boolean;
  /** "today" = quota neve dal modello del giorno (fallback stagionale); "winter" = inverno pieno. */
  mode: "today" | "winter";
  dark: boolean;
};

export type SnowCoverState = {
  /** Quota neve stimata (m) per l'area visibile, null se neve spenta. */
  snowlineM: number | null;
  source: "model" | "season" | "winter" | null;
};

const SRC = "v2-snow-cover-src";
const LAYER = "v2-snow-cover";
/** Soglia di isteresi (m): evita di ricalcolare le tile per piccoli spostamenti. */
const HYSTERESIS_M = 100;

type Model = { m: number; source: "model" | "season" };

function removeSnow(map: MaplibreMap) {
  try {
    if (map.getLayer(LAYER)) map.removeLayer(LAYER);
    if (map.getSource(SRC)) map.removeSource(SRC);
  } catch {
    /* stile in ricarica */
  }
}

const HATCH = "landcover-rock-hatch";

/** Basi raster (ortofoto, OpenTopoMap...) mostrano gia la roccia: niente roccia dal DEM. */
function baseIsRaster(map: MaplibreMap): boolean {
  try {
    return (map.getStyle().layers ?? []).some(
      (l) => l.type === "raster" && !/^(v2-|topo-|overlay-|ski-|contour)/.test(l.id),
    );
  } catch {
    return false;
  }
}

function setHatch(map: MaplibreMap, visible: boolean) {
  try {
    if (map.getLayer(HATCH)) map.setLayoutProperty(HATCH, "visibility", visible ? "visible" : "none");
  } catch {
    /* stile in ricarica */
  }
}

function ensureSnow(map: MaplibreMap, snowline: number, dark: boolean, rock: boolean) {
  const url = snowTileUrl(snowline, dark, rock);
  try {
    const existing = map.getSource(SRC) as RasterTileSource | undefined;
    if (existing) {
      const cur = (existing as unknown as { tiles?: string[] }).tiles?.[0];
      if (cur !== url) existing.setTiles([url]);
    } else {
      map.addSource(SRC, { type: "raster", tiles: [url], tileSize: 256, minzoom: 7, maxzoom: 15 }); // z15 + overzoom: z16 costa 4x per la stessa vista (il DEM è z12)
    }
    if (!map.getLayer(LAYER)) {
      map.addLayer(
        {
          id: LAYER,
          type: "raster",
          source: SRC,
          paint: { "raster-fade-duration": 0, "raster-resampling": "linear", "raster-opacity": 1 },
        },
        reliefInsertBefore(map),
      );
    }
  } catch {
    /* stile non pronto: riprova al prossimo styleEpoch */
  }
}

/** Neve realistica sul terreno 3D: tile calcolate nel worker dal DEM, quota neve dal modello Open-Meteo. */
export function useSnowCover(
  mapRef: RefObject<MaplibreMap | null>,
  ready: boolean,
  styleEpoch: number,
  opts: SnowCoverOptions,
): SnowCoverState {
  const { enabled, mode, dark } = opts;
  const snowOn = opts.snow !== false;
  const [model, setModel] = useState<Model | null>(null);
  const [lat, setLat] = useState(46.4);

  // Quota neve dal modello (solo "oggi"): griglia della vista -> soglia di quota.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !enabled || !snowOn || mode !== "today") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let seq = 0;
    const load = () => {
      const my = ++seq;
      const b = map.getBounds();
      const bbox = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
      const zoom = map.getZoom();
      const center = map.getCenter();
      const season = seasonalSnowline(new Date(), center.lat);
      if (my === seq) setLat(center.lat);
      const q = `${bbox.south.toFixed(4)},${bbox.west.toFixed(4)},${bbox.north.toFixed(4)},${bbox.east.toFixed(4)}`;
      void fetch(`/api/v2/snow/depth?bbox=${q}&zoom=${zoom.toFixed(1)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { geojson?: GeoJSON.FeatureCollection } | null) => {
          if (my !== seq) return;
          let next: Model = { m: season, source: "season" };
          if (d?.geojson) {
            // Celle senza feature = nessuna neve (il server omette quelle < 1 cm).
            const withSnow = new Map<string, number>();
            for (const f of d.geojson.features) {
              const ring = (f.geometry as GeoJSON.Polygon).coordinates[0];
              const cm = (f.properties as { cm?: number } | null)?.cm;
              if (!ring || typeof cm !== "number") continue;
              const lng = (ring[0][0] + ring[1][0]) / 2;
              const la = (ring[0][1] + ring[2][1]) / 2;
              withSnow.set(`${lng.toFixed(3)},${la.toFixed(3)}`, cm);
            }
            if (withSnow.size > 0 && map.getTerrain()) {
              // In 2D (senza terreno) queryTerrainElevation e sempre null: si resta sulla stagionale.
              const cells = snowCellsForBbox(bbox, zoom, 400).map((c) => {
                const elev = map.queryTerrainElevation([c.lng, c.lat]);
                return {
                  elevM: typeof elev === "number" ? elev : Number.NaN,
                  depthCm: withSnow.get(`${c.lng.toFixed(3)},${c.lat.toFixed(3)}`) ?? 0,
                };
              });
              const est = estimateSnowline(cells);
              if (est != null) next = { m: Math.max(300, Math.min(4200, est)), source: "model" };
            }
          }
          setModel((prev) => (prev && Math.abs(prev.m - next.m) < HYSTERESIS_M && prev.source === next.source ? prev : next));
        })
        .catch(() => undefined);
    };
    const onMove = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 900);
    };
    timer = setTimeout(load, 300);
    map.on("moveend", onMove);
    return () => {
      seq++;
      if (timer) clearTimeout(timer);
      map.off("moveend", onMove);
    };
  }, [mapRef, ready, enabled, snowOn, mode]);

  let snowlineM: number | null = null;
  let source: SnowCoverState["source"] = null;
  if (enabled && snowOn) {
    if (mode === "winter") {
      snowlineM = WINTER_SNOWLINE_M;
      source = "winter";
    } else if (model) {
      snowlineM = model.m;
      source = model.source;
    } else {
      snowlineM = seasonalSnowline(new Date(), lat);
      source = "season";
    }
    snowlineM = quantizeSnowline(snowlineM);
  }

  // Layer raster: aggiunto/aggiornato quando cambiano quota, tema o stile.
  const line = enabled ? (snowlineM ?? NO_SNOW_LINE_M) : null;
  const [rockActive, setRockActive] = useState(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const rock = !baseIsRaster(map);
    if (line == null || (!rock && !snowOn)) {
      removeSnow(map);
      setRockActive(false);
      return;
    }
    registerSnowProtocol();
    ensureSnow(map, line, dark, rock);
    setRockActive(rock);
  }, [mapRef, ready, styleEpoch, line, dark, snowOn]);

  // Con la roccia dal DEM il tratteggio disegnato va nascosto (ripristinato allo spegnimento).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !rockActive) return;
    setHatch(map, false);
    return () => setHatch(map, true);
  }, [mapRef, ready, styleEpoch, rockActive]);

  return { snowlineM, source };
}
