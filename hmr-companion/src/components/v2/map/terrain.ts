import type { Map as MaplibreMap } from "maplibre-gl";
import { TERRAIN_3D_PITCH, TERRAIN_EXAGGERATION } from "./constants";
import { applySky, DEM_ATTRIBUTION, DEM_TILE_SIZE, OPEN_DEM_TILES } from "@/lib/map/topo-style";

/**
 * Sorgente DEM dedicata al terreno 3D: stesse tile Mapterhorn di ombreggiatura, neve e alberi
 * (così oggetti e neve combaciano con la mesh), ma separata dalla sorgente dell'ombreggiatura
 * come raccomanda MapLibre. Il terreno MapTiler non si usa più: le sue tile restavano in
 * caricamento e la mappa "3D" rimaneva piatta.
 */
export const TERRAIN_DEM_SOURCE_ID = "open-terrain-dem-3d";

/**
 * Leggerezza: la mesh 3D usa tile fino a z11 (la sorgente di ombreggiatura/neve resta a z12).
 * Oltre z11 MapLibre fa overzoom delle tile esistenti: meno richieste e meno memoria, la
 * differenza di dettaglio sulla mesh non si nota con esagerazione <= 1.3.
 */
const TERRAIN_MESH_MAXZOOM = 11;
/** Con il 3D acceso limitiamo i pixel renderizzati (schermi retina = 4x fragment shader). */
const TERRAIN_MAX_PIXEL_RATIO = 1.5;
const basePixelRatio = new WeakMap<MaplibreMap, number>();
const skyApplied = new WeakMap<MaplibreMap, boolean>();

type ElevationInternals = { _elevationFreeze?: boolean; _finalizeElevation?: () => void };
const elevationBound = new WeakSet<MaplibreMap>();

/**
 * MapLibre 5: dopo easeTo/flyTo/fitBounds con terreno la quota del centro resta "congelata"
 * al valore calcolato a inizio animazione (spesso 0 m se il DEM non era ancora arrivato) finché
 * l'utente non trascina la mappa. La camera finisce dentro le montagne e i jumpTo successivi
 * (sorvolo) non si adattano al terreno. A fine movimento la sblocchiamo come fa MapLibre stesso.
 */
export function releaseFrozenElevation(map: MaplibreMap): void {
  const m = map as unknown as ElevationInternals;
  if (!map.getTerrain() || map.isMoving() || !m._elevationFreeze) return;
  try {
    if (typeof m._finalizeElevation === "function") m._finalizeElevation();
    else m._elevationFreeze = false;
  } catch {
    m._elevationFreeze = false;
  }
  map.triggerRepaint();
}

function bindElevationRelease(map: MaplibreMap): void {
  if (elevationBound.has(map)) return;
  elevationBound.add(map);
  map.on("moveend", () => releaseFrozenElevation(map));
  map.on("sourcedata", (e) => {
    if ((e as { sourceId?: string }).sourceId === TERRAIN_DEM_SOURCE_ID && (e as { tile?: unknown }).tile) {
      releaseFrozenElevation(map);
    }
  });
}

function ensureTerrainSource(map: MaplibreMap): void {
  if (map.getSource(TERRAIN_DEM_SOURCE_ID)) return;
  map.addSource(TERRAIN_DEM_SOURCE_ID, {
    type: "raster-dem",
    tiles: [OPEN_DEM_TILES],
    tileSize: DEM_TILE_SIZE,
    encoding: "terrarium",
    maxzoom: TERRAIN_MESH_MAXZOOM,
    attribution: DEM_ATTRIBUTION,
  });
}

export function applyTerrain3d(map: MaplibreMap, enabled: boolean, animate: boolean, dark = false) {
  bindElevationRelease(map);
  if (enabled) {
    ensureTerrainSource(map);
    if (map.getTerrain()?.source !== TERRAIN_DEM_SOURCE_ID) {
      map.setTerrain({ source: TERRAIN_DEM_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION });
    }
    // Il cielo si riapplica solo se cambia il tema (setSky ridisegna).
    if (skyApplied.get(map) !== dark || !map.getSky()) {
      applySky(map, dark);
      skyApplied.set(map, dark);
    }
    if (!basePixelRatio.has(map)) {
      const base = map.getPixelRatio();
      basePixelRatio.set(map, base);
      if (base > TERRAIN_MAX_PIXEL_RATIO) map.setPixelRatio(TERRAIN_MAX_PIXEL_RATIO);
    }
    if (map.getPitch() < 20) {
      // freezeElevation: a fine animazione MapLibre ricalcola centro e zoom sul terreno vero.
      map.easeTo({ pitch: TERRAIN_3D_PITCH, duration: animate ? 800 : 0, freezeElevation: true });
    }
  } else {
    map.setTerrain(null);
    const base = basePixelRatio.get(map);
    if (base !== undefined) {
      basePixelRatio.delete(map);
      if (map.getPixelRatio() !== base) map.setPixelRatio(base);
    }
    if (map.getPitch() > 0) map.easeTo({ pitch: 0, duration: animate ? 500 : 0 });
  }
}
