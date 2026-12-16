import maplibregl, { type Map as MaplibreMap } from "maplibre-gl";
import mlcontour from "maplibre-contour";
import { DEM_MAXZOOM, firstSymbolLayer, OPEN_DEM_TILES, pickStyleFont, reliefInsertBefore } from "@/lib/map/topo-style";

const CONTOUR_WORKER_URL = "/vendor/maplibre-contour-worker.js";
const SOURCE_ID = "contour-src";
const LINE_ID = "contour-lines";
const LABEL_ID = "contour-labels";

type DemSourceT = InstanceType<typeof mlcontour.DemSource>;
let demSource: DemSourceT | null = null;

/** DemSource condiviso (cache tile DEM + worker), registrato una sola volta su maplibre. */
function getDemSource(): DemSourceT {
  if (demSource) return demSource;
  // Il worker Blob che maplibre-contour costruisce da `fn.toString()` viene rotto dal bundler
  // (helper iniettati non definiti nel Blob → "timed out"): usiamo la copia statica generata da
  // scripts/vendor-contour-worker.mjs a partire dal dist non trasformato.
  mlcontour.workerUrl = CONTOUR_WORKER_URL;
  demSource = new mlcontour.DemSource({
    url: OPEN_DEM_TILES,
    encoding: "terrarium",
    maxzoom: DEM_MAXZOOM,
    worker: true,
    timeoutMs: 30_000,
    cacheSize: 120,
  });
  demSource.setupMaplibre(maplibregl);
  return demSource;
}

/**
 * Curve di livello (isoipse) calcolate dal DEM: maestre ogni 100–500 m con etichetta,
 * intermedie più fitte allo zoom alto. Inserite sotto strade ed etichette del basemap.
 */
/**
 * Le basi MapTiler (Inverno, Outdoor) hanno già le loro isoipse, da un altro DEM: insieme alle
 * nostre danno due famiglie di curve quasi uguali ma sfalsate. Teniamo solo le nostre, che vengono
 * dallo stesso DEM di pendenza e modello valanghivo.
 */
function hideBaseContours(map: MaplibreMap): void {
  for (const l of map.getStyle().layers ?? []) {
    if (l.id === LINE_ID || l.id === LABEL_ID) continue;
    const src = "source" in l ? String(l.source) : "";
    const srcLayer = "source-layer" in l ? String(l["source-layer"]) : "";
    if (/^contours?$/i.test(src) || /^contours?(_ft)?$/i.test(srcLayer)) map.setLayoutProperty(l.id, "visibility", "none");
  }
}

/**
 * Dove inserire i raster tematici (pendenza, modello valanghivo): sotto le nostre curve di livello,
 * ma sempre sopra un'eventuale carta raster di base (Swisstopo, OpenTopo, ortofoto), altrimenti
 * la carta li copre del tutto.
 */
export function thematicInsertBefore(map: MaplibreMap): string | undefined {
  const layers = map.getStyle().layers ?? [];
  const iContour = layers.findIndex((l) => l.id === LINE_ID);
  let iBase = -1;
  layers.forEach((l, i) => {
    if (l.type === "raster" && !/^(ski-|overlay-|topo-|snow|heat)/.test(l.id)) iBase = i;
  });
  if (iContour > iBase) return LINE_ID;
  return layers.slice(iBase + 1).find((l) => !/^ski-(slope|hazard-model)$/.test(l.id))?.id;
}

export function ensureContourLayers(map: MaplibreMap, dark: boolean): void {
  if (map.getSource(SOURCE_ID)) return;
  hideBaseContours(map);
  const dem = getDemSource();
  map.addSource(SOURCE_ID, {
    type: "vector",
    tiles: [
      dem.contourProtocolUrl({
        multiplier: 1,
        thresholds: {
          // zoom: [intermedia, maestra] in metri
          11: [200, 1000],
          12: [100, 500],
          13: [50, 250],
          14: [20, 100],
          15: [10, 50],
        },
        elevationKey: "ele",
        levelKey: "level",
        contourLayer: "contours",
      }),
    ],
    maxzoom: 16,
  });

  // Sul fondo scuro linee chiare e fitte diventano rumore: più sottili e trasparenti.
  const lineColor = dark ? "rgba(196,210,214,0.5)" : "rgba(120,88,60,0.7)";
  const [indexWidth, minorWidth] = dark ? [1, 0.5] : [1.1, 0.55];
  const before = reliefInsertBefore(map);
  map.addLayer(
    {
      id: LINE_ID,
      type: "line",
      source: SOURCE_ID,
      "source-layer": "contours",
      minzoom: 11,
      paint: {
        "line-color": lineColor,
        "line-width": ["match", ["get", "level"], 1, indexWidth, minorWidth],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0.65, 13, 0.9],
      },
      layout: { "line-join": "round" },
    },
    before,
  );
  map.addLayer({
    id: LABEL_ID,
    type: "symbol",
    source: SOURCE_ID,
    "source-layer": "contours",
    minzoom: 12.5,
    filter: [">", ["get", "level"], 0],
    layout: {
      "symbol-placement": "line",
      "text-size": 10,
      "text-field": ["concat", ["to-string", ["round", ["get", "ele"]]], " m"],
      "text-font": pickStyleFont(map),
      "text-padding": 12,
      "symbol-spacing": 320,
    },
    paint: {
      "text-color": dark ? "#8f9ba1" : "#8a7058",
      "text-halo-color": dark ? "rgba(26,30,34,0.9)" : "rgba(244,243,239,0.9)",
      "text-halo-width": 1.4,
    },
  }, firstSymbolLayer(map));
  // I raster tematici (pendenza, modello valanghivo) stanno sotto le curve: le isoipse restano leggibili sopra il colore.
  for (const id of ["ski-slope", "ski-hazard-model"]) if (map.getLayer(id)) map.moveLayer(id, thematicInsertBefore(map));
}

export function setContourLayerVisible(map: MaplibreMap, visible: boolean): void {
  for (const id of [LINE_ID, LABEL_ID]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  }
}
