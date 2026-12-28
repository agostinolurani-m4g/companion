import type { V2SearchPoi } from "@/app/api/v2/pois/search/route";
import type { RouteColoredSegment } from "@/lib/ors-route-tech";
import type { MapOverlayId, UserRouteActivity } from "@/lib/sports";
import type { ViewBbox } from "@/lib/overpass";

export type V2Waypoint = { lng: number; lat: number; label?: string };

export type V2OutdoorFeaturePick = {
  id: string;
  name: string;
  kind: string;
  lat: number;
  lng: number;
};

/** Luogo cliccato sulle etichette della mappa base (vetta, paese, rifugio, lago…). */
export type V2MapPlacePick = {
  id: string;
  name: string;
  kindLabel: string;
  lat: number;
  lng: number;
  ele?: number | null;
  wikidata?: string | null;
};

export type V2MapClickTarget =
  | { kind: "map"; lng: number; lat: number }
  | { kind: "waypoint"; index: number; lng: number; lat: number }
  | { kind: "poi"; poi: V2SearchPoi }
  | { kind: "feature"; feature: V2OutdoorFeaturePick }
  | { kind: "place"; place: V2MapPlacePick };

export type V2PlanMapProps = {
  waypoints: V2Waypoint[];
  routeCoords: [number, number][] | null;
  routeColoredSegments?: RouteColoredSegment[] | null;
  /** Tratti in linea retta (tappa irraggiungibile o lontana da ogni via): disegnati tratteggiati. */
  routeStraightLines?: [number, number][][] | null;
  pois: V2SearchPoi[];
  poiSearchCenter?: { lng: number; lat: number } | null;
  poiSearchBbox?: ViewBbox | null;
  pendingPoint?: { lng: number; lat: number } | null;
  onMapInteraction: (target: V2MapClickTarget) => void;
  onWaypointMove?: (index: number, lng: number, lat: number) => void;
  /** Trascinamento della linea del percorso: crea una tappa e ne restituisce l'indice. */
  onRouteDragStart?: (lng: number, lat: number) => number | null;
  onViewportChange?: (bbox: ViewBbox, meta?: { zoom: number }) => void;
  initialCenter?: { lng: number; lat: number; zoom?: number };
  flyTo?: { lng: number; lat: number; zoom?: number; key?: number } | null;
  /** Inquadra un bbox [w, s, e, n] quando cambia `key`. */
  fitTo?: { bbox: [number, number, number, number]; key: number; padding?: number | { top: number; bottom: number; left: number; right: number } } | null;
  /** Punto evidenziato (hover sul profilo altimetrico). */
  hoverPoint?: { lng: number; lat: number } | null;
  /** Mostra la barra di caricamento (routing, ricerche…). */
  busy?: boolean;
  /** Area coperta da pannelli (px): la camera centra e inquadra nella parte visibile. */
  viewPadding?: { top?: number; bottom?: number; left?: number; right?: number };
  /** Barra di ricerca luoghi flottante in alto a sinistra (per le mappe senza un pannello con la ricerca). */
  placeSearch?: boolean;
  /** Spazio libero in alto per i controlli (px), es. sotto una barra di ricerca. */
  controlsTopOffset?: number;
  slopeVisible?: boolean;
  slopeOpacity?: number;
  avalancheGeoJson?: GeoJSON.FeatureCollection | null;
  avalancheVisible?: boolean;
  avalancheOpacity?: number;
  /** Maschera DEM dinamica: solo pendii >=30° in esposizione e quota critiche del bollettino EAWS. */
  criticalAvalancheVisible?: boolean;
  criticalAvalancheRules?: string | null;
  criticalAvalancheLabel?: string | null;
  /** Raster del modello valanghivo (zone di distacco e di scorrimento) attorno alla traccia. */
  hazardImage?: { width: number; height: number; rgba: Uint8ClampedArray; corners: [[number, number], [number, number], [number, number], [number, number]]; outline?: [[number, number], [number, number]][] } | null;
  /** Livello "Osservazioni neve e valanghe" (stazioni ufficiali + incidenti). */
  observationsVisible?: boolean;
  showWaypoints?: boolean;
  exploreGeoJson?: GeoJSON.FeatureCollection | null;
  /** Foto geolocalizzate (properties: photoId, url, caption, owner): miniature stile Komoot. */
  photosGeoJson?: GeoJSON.FeatureCollection | null;
  onPhotoSelect?: (photoIds: string[], index: number) => void;
  /** Segmenti (properties: segmentId, name, mine): linee arancio cliccabili. */
  segmentsGeoJson?: GeoJSON.FeatureCollection | null;
  onSegmentSelect?: (segmentId: string) => void;
  /** Highlights della community (stelle): clic → scheda. */
  highlightsGeoJson?: GeoJSON.FeatureCollection | null;
  onHighlightSelect?: (highlightId: string) => void;
  /** Soste della gita pianificata (properties: role, kind, name). */
  outingStopsGeoJson?: GeoJSON.FeatureCollection | null;
  reportsGeoJson?: GeoJSON.FeatureCollection | null;
  onRouteSelect?: (routeId: string) => void;
  onReportSelect?: (reportId: string) => void;
  routeMarkersGeoJson?: GeoJSON.FeatureCollection | null;
  terrain3d?: boolean;
  /** false: nasconde il toggle 3D (planner scialpinismo: 2D, il 3D e' troppo pesante). Default true. */
  allow3d?: boolean;
  /** "Cosa c'è qui": azioni di pianificazione sul punto premuto (solo planner). */
  onPointAction?: (action: import("./whats-here/WhatsHere").PointAction, p: { lng: number; lat: number }) => void;
  /** Istanza MapLibre pronta (null allo smontaggio): per componenti che guidano la camera (navigazione). */
  onMapReady?: (map: import("maplibre-gl").Map | null) => void;
  /** Sport attivo: stile topo e sovrapposizioni default. */
  mapSport?: UserRouteActivity;
  sportOverlays?: Partial<Record<MapOverlayId, boolean>>;
  /** Livelli accesi all'apertura oltre al default (non salvati nelle preferenze). Array stabile. */
  initialOverlays?: readonly MapOverlayId[];
  onSportOverlaysChange?: (next: Partial<Record<MapOverlayId, boolean>>) => void;
  featuresGeoJson?: GeoJSON.FeatureCollection | null;
  /** In pianifica: i POI outdoor non intercettano il click (tappe). */
  pickOutdoorFeatures?: boolean;
  /** Le etichette della mappa base (vette, paesi, laghi…) sono cliccabili per le info. */
  pickMapLabels?: boolean;
  /** "Info al tocco": stato e interruttore tra i controlli mappa (assente = funzione non disponibile). */
  infoTap?: { on: boolean; onToggle: () => void };
  /** Tratti del percorso mai percorsi dalla community (tratteggio arancio). */
  untroddenGeoJson?: GeoJSON.FeatureCollection | null;
};
