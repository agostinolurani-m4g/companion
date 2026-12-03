import type { Map as MaplibreMap, SourceSpecification } from "maplibre-gl";

const SRC_ID = "v2-obj-omt";
export const BUILDINGS_LAYER_ID = "v2-obj-buildings";
const OMT_TILEJSON = "https://tiles.openfreemap.org/planet";

type StyleLike = { sources?: Record<string, { type?: string; url?: string; tiles?: string[] }>; layers?: { id: string; type: string; source?: string; "source-layer"?: string }[] };

export function firstSymbolLayerId(map: MaplibreMap): string | undefined {
  return map.getStyle()?.layers?.find((l) => l.type === "symbol")?.id;
}

function findOmtSource(style: StyleLike): string | null {
  for (const [id, s] of Object.entries(style.sources ?? {})) {
    if (id === SRC_ID) continue;
    if (s.type === "vector" && (s.url?.includes("openfreemap.org") || s.tiles?.some((t) => t.includes("openfreemap.org")))) return id;
  }
  return null;
}

/** Edifici estrusi da OSM (OpenMapTiles `building`), solo da zoom 14. Se lo stile ne ha gia' di 3D non aggiunge nulla. */
export function addBuildings(map: MaplibreMap, dark: boolean, visible = true): void {
  const style = map.getStyle() as StyleLike | undefined;
  if (!style || map.getLayer(BUILDINGS_LAYER_ID)) return;
  const hasOwn = style.layers?.some((l) => l.type === "fill-extrusion" && l["source-layer"] === "building");
  if (hasOwn) return;
  let source = findOmtSource(style);
  if (!source) {
    if (!map.getSource(SRC_ID)) {
      map.addSource(SRC_ID, {
        type: "vector",
        url: OMT_TILEJSON,
        attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      } as SourceSpecification);
    }
    source = SRC_ID;
  }
  map.addLayer(
    {
      id: BUILDINGS_LAYER_ID,
      type: "fill-extrusion",
      source,
      "source-layer": "building",
      minzoom: 14,
      layout: { visibility: visible ? "visible" : "none" },
      filter: ["!=", ["get", "hide_3d"], true],
      paint: {
        "fill-extrusion-height": ["coalesce", ["get", "render_height"], 6],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-color": dark ? "#3a4252" : "#d9d3c8",
        "fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0.0, 14.6, 0.92],
        "fill-extrusion-vertical-gradient": true,
      },
    },
    firstSymbolLayerId(map),
  );
}

/** Mostra / nasconde gli edifici (dall'alto in 2D piatto sono quasi invisibili: inutile pagarli). */
export function setBuildingsVisible(map: MaplibreMap, visible: boolean): void {
  try {
    if (!map.getLayer(BUILDINGS_LAYER_ID)) return;
    const v = visible ? "visible" : "none";
    if (map.getLayoutProperty(BUILDINGS_LAYER_ID, "visibility") !== v) map.setLayoutProperty(BUILDINGS_LAYER_ID, "visibility", v);
  } catch {
    /* stile in ricarica */
  }
}

export function setBuildingsDark(map: MaplibreMap, dark: boolean): void {
  if (map.getLayer(BUILDINGS_LAYER_ID)) map.setPaintProperty(BUILDINGS_LAYER_ID, "fill-extrusion-color", dark ? "#3a4252" : "#d9d3c8");
}

export function removeBuildings(map: MaplibreMap): void {
  try {
    if (map.getLayer(BUILDINGS_LAYER_ID)) map.removeLayer(BUILDINGS_LAYER_ID);
    if (map.getSource(SRC_ID)) map.removeSource(SRC_ID);
  } catch {
    /* stile gia' ricaricato */
  }
}
