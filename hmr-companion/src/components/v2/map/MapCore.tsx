"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DataOverlayLegend, useDataOverlays } from "@/components/v2/map/dataOverlays";
import type { Map as MaplibreMap } from "maplibre-gl";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PoiCategory } from "@/lib/db";
import { resolvePoiKind } from "@/lib/categories";
import { DEFAULT_MAP_VIEW_CENTER, recallMapView, rememberMapView } from "@/lib/map-defaults";
import {
  applyRelief,
  baseMapDef,
  defaultBaseForSport,
  baseHasBakedContours,
  isBaseDark,
  type MapMode,
  isWinterTopo,
  OSM_RASTER_STYLE,
  styleForBaseId,
  type BaseStyleId,
} from "@/lib/map/topo-style";
import { AVAILABLE_OVERLAYS } from "@/lib/map/overlay-urls";
import type { MapOverlayId } from "@/lib/sports";
import { SPORTS } from "@/lib/sports";
import { ensureRockProtocol } from "@/lib/map/rock-protocol";
import { SKI_AVALANCHE_DEFAULT_OPACITY, SKI_SLOPE_DEFAULT_OPACITY, SKI_SLOPE_LIGHT_OPACITY } from "@/lib/ski-overlays";
import Icon from "@/components/v2/ui/Icon";
import { EMPTY_FC, TERRAIN_3D_PITCH } from "./constants";
import { circlePolygon, setGeoJson } from "./geojson";
import { attachGlobalHandlers, bindLayerHandlers } from "./mapHandlers";
import {
  addOverlaySourcesAndLayers,
  ROUTE_DEFAULT_COLOR,
  setRouteTheme,
  setSportOverlayVisibility,
  syncCriticalAvalancheOverlay,
} from "./overlayLayers";
import { CRITICAL_AVALANCHE_LEGEND } from "@/lib/slope/critical-avalanche-tile";
import { adaptLineColors } from "@/lib/map/route-colors";
import { applyTerrain3d } from "./terrain";
import type { V2PlanMapProps } from "./types";
import { ensureContourLayers, setContourLayerVisible, thematicInsertBefore } from "./contourLayer";
import { useMapPrefs, snowTogglePatch } from "./useMapPrefs";
import { usePhotoMarkers } from "./photoMarkers";
import { ensureHeatLayers, HEAT_SOURCE, setGeoJsonData, setHeatVisible, UNTRODDEN_SOURCE, type HeatScope } from "./heatmapLayer";
import { heatSportFamily } from "@/lib/activities/sport-family";
import { useV2Theme } from "@/components/v2/ui/theme";
import { attachMapImages } from "./mapImages";
import V2PlaceSearch, { type PlaceSearchResult } from "@/components/v2/V2PlaceSearch";
import { zoomForPlace } from "@/lib/place-search";
import { rainViewerTilePath, rainViewerTilesUrl } from "@/lib/map/rainviewer";
import { useSnowCover } from "./realism/useSnowCover";
import { useObservationsLayer } from "./observationsLayer"; // [observations]
import { ObservationDetail } from "@/components/v2/V2StationHistory"; // [observations]
import { useTerrainObjects } from "./realism/useTerrainObjects";
import dynamic from "next/dynamic";
const FlyoverControl = dynamic(() => import("./flyover/FlyoverControl"), { ssr: false, loading: () => null });
const MapLayersPanel = dynamic(() => import("./MapLayersPanel"), { ssr: false, loading: () => null });
const WhatsHere = dynamic(() => import("./whats-here/WhatsHere"), { ssr: false, loading: () => null });

type GeoState = "off" | "locating" | "on" | "error";

const AVAILABLE_OVERLAY_IDS = new Set(AVAILABLE_OVERLAYS.map((o) => o.id));

function bboxOf(map: MaplibreMap) {
  const b = map.getBounds();
  return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
}

/** Bussola isolata: si sottoscrive a "rotate" e ri-renderizza solo se stessa (gradi interi). */
function CompassButton({
  mapRef,
  ready,
  onReset,
}: {
  mapRef: { current: MaplibreMap | null };
  ready: boolean;
  onReset: () => void;
}) {
  const [bearing, setBearing] = useState(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const sync = () => setBearing(Math.round(map.getBearing()));
    sync();
    map.on("rotate", sync);
    return () => {
      map.off("rotate", sync);
    };
  }, [mapRef, ready]);
  if (Math.abs(bearing) < 1) return null;
  return (
    <button
      type="button"
      className="ui-glass pointer-events-auto grid h-11 w-11 place-items-center rounded-full text-[color:var(--hmr-danger)]"
      onClick={onReset}
      aria-label="Orienta a nord"
      title="Orienta a nord"
    >
      <Icon name="north" size={22} style={{ transform: `rotate(${-bearing}deg)` }} />
    </button>
  );
}

export default function MapCore({
  waypoints,
  routeCoords,
  routeColoredSegments,
  routeStraightLines,
  pois,
  poiSearchCenter,
  poiSearchBbox,
  pendingPoint,
  onMapInteraction,
  onWaypointMove,
  onRouteDragStart,
  onViewportChange,
  initialCenter,
  placeSearch = false,
  flyTo,
  fitTo,
  hoverPoint,
  busy = false,
  slopeVisible = false,
  slopeOpacity: slopeOpacityProp = SKI_SLOPE_DEFAULT_OPACITY,
  avalancheGeoJson,
  avalancheVisible = false,
  observationsVisible = false, // [observations]
  avalancheOpacity = SKI_AVALANCHE_DEFAULT_OPACITY,
  criticalAvalancheVisible = false,
  criticalAvalancheRules = null,
  criticalAvalancheLabel = null,
  hazardImage = null,
  showWaypoints = true,
  exploreGeoJson,
  photosGeoJson,
  onPhotoSelect,
  segmentsGeoJson,
  onSegmentSelect,
  highlightsGeoJson,
  onHighlightSelect,
  outingStopsGeoJson,
  reportsGeoJson,
  onRouteSelect,
  onReportSelect,
  routeMarkersGeoJson,
  terrain3d = false,
  allow3d = true,
  mapSport,
  sportOverlays: sportOverlaysProp,
  initialOverlays,
  onSportOverlaysChange,
  featuresGeoJson,
  pickOutdoorFeatures = false,
  pickMapLabels = false,
  infoTap,
  controlsTopOffset = 0,
  viewPadding,
  untroddenGeoJson,
  onPointAction,
  onMapReady,
}: V2PlanMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const mapRef = useRef<MaplibreMap | null>(null);
  const layersReadyRef = useRef(false);
  const globalHandlersAttachedRef = useRef(false);
  const layerHandlerCleanupRef = useRef<(() => void) | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const userPosRef = useRef<{ lng: number; lat: number; acc: number } | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [styleEpoch, setStyleEpoch] = useState(0);
  const [view3d, setView3d] = useState(terrain3d);
  const view3dRef = useRef(terrain3d);
  const [layersOpen, setLayersOpen] = useState(false);
  const [geo, setGeo] = useState<GeoState>("off");
  const [tilesLoading, setTilesLoading] = useState(false);
  const { prefs, update: updatePrefs, loaded: prefsLoaded } = useMapPrefs();

  const { theme: appTheme, setTheme: setAppTheme } = useV2Theme();
  const baseStyle: BaseStyleId = prefs.base ?? defaultBaseForSport(mapSport);
  const mapMode: MapMode = prefs.mapMode === "auto" ? appTheme : prefs.mapMode;
  const baseDef = baseMapDef(baseStyle);
  const baseDark = isBaseDark(baseStyle, mapMode);
  // Carta chiara: colore più pieno (riferimento swisstopo); carta scura: leggero, altrimenti impasta.
  const slopeOpacity = baseDark ? slopeOpacityProp : Math.max(slopeOpacityProp, SKI_SLOPE_LIGHT_OPACITY);
  const styleKey = `${baseStyle}:${baseDef.supportsDark ? mapMode : "fixed"}`;
  const appliedBaseRef = useRef<string | null>(null);

  /* ── refs per i callback (evita ricreare la mappa) ── */
  const onInteractionRef = useRef(onMapInteraction);
  const onWaypointMoveRef = useRef(onWaypointMove);
  const onRouteDragStartRef = useRef(onRouteDragStart);
  const onViewportChangeRef = useRef(onViewportChange);
  const poisRef = useRef(pois);
  const waypointsRef = useRef(waypoints);
  const dragRef = useRef<{
    index: number;
    startX: number;
    startY: number;
    moved: boolean;
    fromRoute?: { lng: number; lat: number };
  } | null>(null);
  const suppressClickRef = useRef(false);
  const onRouteSelectRef = useRef(onRouteSelect);
  const onReportSelectRef = useRef(onReportSelect);
  const onSegmentSelectRef = useRef(onSegmentSelect);
  const onHighlightSelectRef = useRef(onHighlightSelect);
  const onPhotoSelectRef = useRef(onPhotoSelect);
  const outdoorFeaturesRef = useRef<GeoJSON.FeatureCollection | null>(featuresGeoJson ?? null);
  const allowOutdoorPickRef = useRef(pickOutdoorFeatures);
  const allowLabelPickRef = useRef(pickMapLabels);

  useEffect(() => {
    onRouteSelectRef.current = onRouteSelect;
    onReportSelectRef.current = onReportSelect;
    onSegmentSelectRef.current = onSegmentSelect;
    onHighlightSelectRef.current = onHighlightSelect;
    onPhotoSelectRef.current = onPhotoSelect;
    onInteractionRef.current = onMapInteraction;
    onWaypointMoveRef.current = onWaypointMove;
    onRouteDragStartRef.current = onRouteDragStart;
    onViewportChangeRef.current = onViewportChange;
    poisRef.current = pois;
    outdoorFeaturesRef.current = featuresGeoJson ?? null;
    allowOutdoorPickRef.current = pickOutdoorFeatures;
    allowLabelPickRef.current = pickMapLabels;
    waypointsRef.current = waypoints;
  });

  useEffect(() => {
    setView3d(terrain3d);
  }, [terrain3d]);
  useEffect(() => {
    view3dRef.current = view3d;
  }, [view3d]);

  /* ── Sovrapposizioni: controllate dal parent se fornite, altrimenti default sport ── */
  const recommended = useMemo<MapOverlayId[]>(
    () => (mapSport ? SPORTS[mapSport].defaultOverlays.filter((id) => AVAILABLE_OVERLAY_IDS.has(id)) : []),
    [mapSport],
  );
  const [localOverlays, setLocalOverlays] = useState<Partial<Record<MapOverlayId, boolean>>>({});
  useEffect(() => {
    const out: Partial<Record<MapOverlayId, boolean>> = {};
    // Carta pulita di default: per gli sport invernali solo piste e itinerari di sci; il resto si accende dai Livelli.
    for (const id of recommended) out[id] = id === "opensnow" || id === "ski_lines";
    // Aperto da una sezione (?section=): accende i suoi livelli solo per questa sessione.
    for (const id of initialOverlays ?? []) if (AVAILABLE_OVERLAY_IDS.has(id)) out[id] = true;
    setLocalOverlays(out);
  }, [recommended, initialOverlays]);
  const sportOverlays = sportOverlaysProp ?? localOverlays;
  const toggleOverlay = useCallback(
    (id: MapOverlayId) => {
      const next = { ...sportOverlays, [id]: !sportOverlays[id] };
      setLocalOverlays(next);
      onSportOverlaysChange?.(next);
    },
    [onSportOverlaysChange, sportOverlays],
  );

  const optsRef = useRef({ slopeVisible, slopeOpacity, avalancheVisible, avalancheOpacity, sportOverlays, prefs, baseStyle, mapSport, mapMode });
  useEffect(() => {
    optsRef.current = { slopeVisible, slopeOpacity, avalancheVisible, avalancheOpacity, sportOverlays, prefs, baseStyle, mapSport, mapMode };
  });

  usePhotoMarkers(mapRef, mapReady, photosGeoJson, onPhotoSelectRef);

  const onMapReadyRef = useRef(onMapReady);
  useEffect(() => {
    onMapReadyRef.current = onMapReady;
  });
  useEffect(() => {
    if (!mapReady) return;
    onMapReadyRef.current?.(mapRef.current);
    return () => onMapReadyRef.current?.(null);
  }, [mapReady]);

  /* ── Realismo (2D e 3D): neve e roccia dal DEM, alberi/massi/edifici veri al posto dei disegni ── */
  const snow = useSnowCover(mapRef, mapReady, styleEpoch, {
    enabled: prefs.snow3d !== "off" || prefs.objects3d,
    snow: prefs.snow3d !== "off",
    mode: prefs.snow3d === "winter" ? "winter" : "today",
    dark: baseDark,
  });
  useTerrainObjects(mapRef, mapReady, styleEpoch, {
    enabled: prefs.objects3d,
    snowlineM: prefs.snow3d !== "off" ? snow.snowlineM : null,
    dark: baseDark,
  });
  useDataOverlays(mapRef, mapReady, styleEpoch, sportOverlays);
  const observations = useObservationsLayer(mapRef, mapReady, styleEpoch, { visible: observationsVisible, dark: baseDark }); // [observations]

  const handlerRefs = useMemo(
    () => ({
      onInteractionRef,
      onWaypointMoveRef,
      onRouteDragStartRef,
      poisRef,
      waypointsRef,
      dragRef,
      suppressClickRef,
      onRouteSelectRef,
      onReportSelectRef,
      onSegmentSelectRef,
      onHighlightSelectRef,
      outdoorFeaturesRef,
      allowOutdoorPickRef,
      allowLabelPickRef,
    }),
    [],
  );

  /** Installa rilievo, curve, overlay e layer dati sullo stile corrente. */
  const installAll = useCallback(
    (map: MaplibreMap) => {
      const o = optsRef.current;
      const def = baseMapDef(o.baseStyle);
      const dark = isBaseDark(o.baseStyle, o.mapMode);
      const winter = isWinterTopo(o.mapSport);
      applyRelief(map, {
        hillshade: !def.ownRelief && o.prefs.hillshade,
        tint: !def.ownRelief && o.prefs.tint,
        dark,
        winter,
      });
      try {
        ensureContourLayers(map, dark);
        setContourLayerVisible(map, o.prefs.contours && !baseHasBakedContours(o.baseStyle));
      } catch (e) {
        console.warn("[map] curve di livello non disponibili", e);
      }
      addOverlaySourcesAndLayers(map, {
        slopeVisible: o.slopeVisible || !!o.sportOverlays.slope,
        slopeOpacity: o.slopeOpacity,
        avalancheVisible: o.avalancheVisible,
        avalancheOpacity: o.avalancheOpacity,
        sportOverlays: o.sportOverlays,
      });
      layerHandlerCleanupRef.current?.();
      layerHandlerCleanupRef.current = bindLayerHandlers(map, handlerRefs);
      if (!globalHandlersAttachedRef.current) {
        globalHandlersAttachedRef.current = true;
        attachGlobalHandlers(map, handlerRefs);
      }
      applyTerrain3d(map, view3dRef.current, false, dark);
      layersReadyRef.current = true;
      setStyleEpoch((n) => n + 1);
    },
    [handlerRefs],
  );

  /* ── Creazione mappa (una sola volta, dopo aver letto le preferenze) ── */
  useEffect(() => {
    if (!prefsLoaded || !containerRef.current || mapRef.current) return;
    const base = optsRef.current.baseStyle;
    ensureRockProtocol();
    appliedBaseRef.current = `${base}:${baseMapDef(base).supportsDark ? optsRef.current.mapMode : "fixed"}`;
    // Un centro esplicito vince; altrimenti si riparte dall'ultima vista (cambio sport/sezione).
    const explicit = initialCenter && initialCenter !== DEFAULT_MAP_VIEW_CENTER ? initialCenter : null;
    const start = explicit ?? recallMapView() ?? DEFAULT_MAP_VIEW_CENTER;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleForBaseId(base, optsRef.current.mapSport, optsRef.current.mapMode),
      center: [start.lng, start.lat],
      zoom: start.zoom ?? DEFAULT_MAP_VIEW_CENTER.zoom,
      pitch: terrain3d ? TERRAIN_3D_PITCH : 0,
      maxPitch: 80,
      attributionControl: { compact: true },
      fadeDuration: 150,
    });
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 90, unit: "metric" }), "bottom-right");
    map.touchZoomRotate.enableRotation();
    map.on("moveend", () => {
      const c = map.getCenter();
      rememberMapView({ lng: c.lng, lat: c.lat, zoom: map.getZoom() });
    });
    attachMapImages(map);

    let fellBack = false;
    map.on("error", (e) => {
      const msg = String((e as { error?: Error }).error?.message ?? "");
      // getStyle() è vuoto solo finché lo stile non è arrivato. isStyleLoaded() è falso anche mentre si caricano
      // le tile: offline bastava una tile fuori dal pacchetto per perdere tutta la carta.
      if (!fellBack && !map.getStyle() && /style|Failed to fetch|NetworkError/i.test(msg)) {
        fellBack = true;
        map.setStyle(OSM_RASTER_STYLE);
      }
    });
    map.on("style.load", () => {
      layersReadyRef.current = false;
      installAll(map);
      setMapReady(true);
      onViewportChangeRef.current?.(bboxOf(map), { zoom: map.getZoom() });
    });
    map.on("moveend", () => {
      onViewportChangeRef.current?.(bboxOf(map), { zoom: map.getZoom() });
    });
    map.on("dataloading", () => setTilesLoading(true));
    map.on("idle", () => setTilesLoading(false));
    mapRef.current = map;
    if (process.env.NODE_ENV !== "production") (window as unknown as { __v2map?: MaplibreMap }).__v2map = map;
    return () => {
      layerHandlerCleanupRef.current?.();
      layerHandlerCleanupRef.current = null;
      layersReadyRef.current = false;
      globalHandlersAttachedRef.current = false;
      if (watchIdRef.current != null) navigator.geolocation?.clearWatch(watchIdRef.current);
      userMarkerRef.current?.remove();
      setMapReady(false);
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- creata una sola volta; i cambi passano da effetti dedicati
  }, [prefsLoaded, installAll]);

  /* ── Cambio centro iniziale (es. percorso caricato): sposta senza ricreare ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !initialCenter || initialCenter === DEFAULT_MAP_VIEW_CENTER) return;
    map.jumpTo({ center: [initialCenter.lng, initialCenter.lat], zoom: initialCenter.zoom ?? map.getZoom() });
  }, [initialCenter?.lat, initialCenter?.lng, initialCenter?.zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Padding camera (pannelli che coprono la mappa) ── */
  const padTop = viewPadding?.top ?? 0;
  const padBottom = viewPadding?.bottom ?? 0;
  const padLeft = viewPadding?.left ?? 0;
  const padRight = viewPadding?.right ?? 0;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.easeTo({ padding: { top: padTop, bottom: padBottom, left: padLeft, right: padRight }, duration: 300 });
  }, [mapReady, padTop, padBottom, padLeft, padRight]);

  /* ── Cambio basemap ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || appliedBaseRef.current === styleKey) return;
    appliedBaseRef.current = styleKey;
    layersReadyRef.current = false;
    map.setStyle(styleForBaseId(baseStyle, mapSport, mapMode), { diff: false });
  }, [baseStyle, styleKey, mapMode, mapReady, mapSport]);

  /* ── Rilievo / curve ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    applyRelief(map, {
      hillshade: !baseDef.ownRelief && prefs.hillshade,
      tint: !baseDef.ownRelief && prefs.tint,
      dark: baseDark,
      winter: isWinterTopo(mapSport),
    });
    setContourLayerVisible(map, prefs.contours && !baseHasBakedContours(baseStyle));
  }, [mapReady, styleEpoch, prefs.hillshade, prefs.tint, prefs.contours, baseDef.ownRelief, baseDark, mapSport, baseStyle]);

  /* ── Heatmap (personale / community): ricarica i punti a ogni spostamento ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    ensureHeatLayers(map);
    const enabled: Record<HeatScope, boolean> = { me: prefs.heatMe, community: prefs.heatCommunity };
    setHeatVisible(map, "me", enabled.me);
    setHeatVisible(map, "community", enabled.community);
    if (!enabled.me && !enabled.community) return;
    const sports = mapSport ? heatSportFamily(mapSport).join(",") : "";
    let ctrl: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      const b = map.getBounds();
      const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((n) => n.toFixed(5)).join(",");
      const z = Math.round(map.getZoom());
      for (const scope of ["me", "community"] as const) {
        if (!enabled[scope]) continue;
        const qs = new URLSearchParams({ scope, bbox, z: String(z) });
        if (sports) qs.set("sport", sports);
        fetch(`/api/v2/heatmap?${qs}`, { signal: ctrl.signal })
          .then((r) => (r.ok ? r.json() : null))
          .then((fc: GeoJSON.FeatureCollection | null) => {
            if (fc && map.getSource(HEAT_SOURCE[scope])) setGeoJsonData(map, HEAT_SOURCE[scope], fc);
          })
          .catch(() => undefined);
      }
    };
    const onMove = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 250);
    };
    load();
    map.on("moveend", onMove);
    return () => {
      map.off("moveend", onMove);
      if (timer) clearTimeout(timer);
      ctrl?.abort();
    };
  }, [mapReady, styleEpoch, prefs.heatMe, prefs.heatCommunity, mapSport]);

  /* ── Tratti mai percorsi dalla community ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    ensureHeatLayers(map);
    setGeoJsonData(map, UNTRODDEN_SOURCE, untroddenGeoJson ?? { type: "FeatureCollection", features: [] });
  }, [mapReady, styleEpoch, untroddenGeoJson]);

  /* ── Dati (percorso, tappe, POI, …) ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;

    const routeGeo: GeoJSON.FeatureCollection = (() => {
      if (exploreGeoJson && exploreGeoJson.features.length > 0) return exploreGeoJson;
      const dashed: GeoJSON.Feature[] = (routeStraightLines ?? [])
        .filter((l) => l.length >= 2)
        .map((l) => ({
          type: "Feature" as const,
          properties: { dashed: true },
          geometry: { type: "LineString" as const, coordinates: l },
        }));
      if (routeColoredSegments && routeColoredSegments.length > 0) {
        return {
          type: "FeatureCollection",
          features: [
            ...routeColoredSegments.map((seg, i) => ({
              type: "Feature" as const,
              properties: { color: seg.color, surface: seg.surface, idx: i },
              geometry: { type: "LineString" as const, coordinates: seg.coordinates },
            })),
            ...dashed,
          ],
        };
      }
      // Percorso tutto in linea retta: solo il tratteggio, senza la linea piena sotto.
      if (dashed.length > 0) return { type: "FeatureCollection", features: dashed };
      if (routeCoords && routeCoords.length >= 2) {
        return {
          type: "FeatureCollection",
          features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: routeCoords } }],
        };
      }
      return EMPTY_FC;
    })();

    const n = waypoints.length;
    const wpGeo: GeoJSON.FeatureCollection = showWaypoints
      ? {
          type: "FeatureCollection",
          features: waypoints.map((w, i) => ({
            type: "Feature",
            properties: {
              idx: i + 1,
              label: w.label ?? String(i + 1),
              role: n === 1 ? "single" : i === 0 ? "start" : i === n - 1 ? "end" : "via",
            },
            geometry: { type: "Point", coordinates: [w.lng, w.lat] },
          })),
        }
      : EMPTY_FC;

    const poiGeo: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: pois.map((p) => {
        const kindMeta = resolvePoiKind(p.category as PoiCategory, p.sub_kind);
        return {
          type: "Feature",
          properties: {
            id: p.id,
            name: p.name ?? kindMeta.label,
            category: p.category,
            kind: kindMeta.label,
            color: kindMeta.color,
          },
          geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        };
      }),
    };

    const pendingGeo: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: pendingPoint
        ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [pendingPoint.lng, pendingPoint.lat] } }]
        : [],
    };

    let radiusGeo: GeoJSON.FeatureCollection = EMPTY_FC;
    if (poiSearchBbox) {
      const { south, west, north, east } = poiSearchBbox;
      radiusGeo = {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
            },
          },
        ],
      };
    } else if (poiSearchCenter) {
      radiusGeo = {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: { type: "Polygon", coordinates: [circlePolygon(poiSearchCenter.lng, poiSearchCenter.lat, 3000, 64)] },
          },
        ],
      };
    }

    const previewGeo: GeoJSON.FeatureCollection =
      showWaypoints && routeGeo.features.length === 0 && waypoints.length >= 2
        ? {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: {},
                geometry: { type: "LineString", coordinates: waypoints.map((w) => [w.lng, w.lat]) },
              },
            ],
          }
        : EMPTY_FC;

    // Colori sport pastello: sulla carta chiara vengono scuriti (stessa tinta) per restare leggibili.
    setGeoJson(map, "v2-route", adaptLineColors(routeGeo, baseDark, ROUTE_DEFAULT_COLOR));
    setGeoJson(map, "v2-route-preview", previewGeo);
    setGeoJson(map, "v2-route-markers", adaptLineColors(routeMarkersGeoJson ?? EMPTY_FC, baseDark, ROUTE_DEFAULT_COLOR));
    setRouteTheme(map, baseDark);
    setGeoJson(map, "v2-waypoints", wpGeo);
    setGeoJson(map, "v2-pois", poiGeo);
    setGeoJson(map, "v2-pending", pendingGeo);
    setGeoJson(map, "v2-poi-radius", radiusGeo);
    setGeoJson(map, "v2-photos", photosGeoJson ?? EMPTY_FC);
    setGeoJson(map, "v2-segments", segmentsGeoJson ?? EMPTY_FC);
    setGeoJson(map, "v2-highlights", highlightsGeoJson ?? EMPTY_FC);
    setGeoJson(map, "v2-outing-stops", outingStopsGeoJson ?? EMPTY_FC);
    setGeoJson(map, "v2-reports", reportsGeoJson ?? EMPTY_FC);
    setGeoJson(map, "v2-outdoor", featuresGeoJson ?? EMPTY_FC);
  }, [
    routeCoords,
    routeColoredSegments,
    routeStraightLines,
    exploreGeoJson,
    routeMarkersGeoJson,
    photosGeoJson,
    segmentsGeoJson,
    highlightsGeoJson,
    outingStopsGeoJson,
    reportsGeoJson,
    featuresGeoJson,
    waypoints,
    showWaypoints,
    pois,
    pendingPoint,
    poiSearchCenter,
    poiSearchBbox,
    mapReady,
    styleEpoch,
    baseDark,
  ]);

  /* ── Marker hover (profilo altimetrico ↔ mappa) ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    setGeoJson(
      map,
      "v2-hover",
      hoverPoint
        ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [hoverPoint.lng, hoverPoint.lat] } }] }
        : EMPTY_FC,
    );
  }, [hoverPoint?.lng, hoverPoint?.lat, mapReady, styleEpoch]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Pendenza / valanghe ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    const slopeOn = slopeVisible || !!sportOverlays.slope;
    if (map.getLayer("ski-slope")) {
      map.setLayoutProperty("ski-slope", "visibility", slopeOn ? "visible" : "none");
      map.setPaintProperty("ski-slope", "raster-opacity", slopeOpacity);
    }
    for (const layerId of ["ski-avalanche-fill", "ski-avalanche-line"]) {
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, "visibility", avalancheVisible ? "visible" : "none");
    }
    if (map.getLayer("ski-avalanche-fill")) map.setPaintProperty("ski-avalanche-fill", "fill-opacity", avalancheOpacity);
    if (map.getLayer("ski-avalanche-line")) {
      map.setPaintProperty("ski-avalanche-line", "line-opacity", avalancheVisible ? avalancheOpacity * 0.5 : 0);
    }
  }, [mapReady, slopeVisible, slopeOpacity, avalancheVisible, avalancheOpacity, styleEpoch, sportOverlays.slope]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    if (avalancheGeoJson) setGeoJson(map, "ski-avalanche", avalancheGeoJson);
  }, [avalancheGeoJson, mapReady, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    syncCriticalAvalancheOverlay(map, criticalAvalancheVisible, criticalAvalancheRules);
  }, [criticalAvalancheVisible, criticalAvalancheRules, mapReady, styleEpoch]);

  /* ── Modello valanghivo: distacchi e scorrimento attorno alla traccia ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    const id = "ski-hazard-model";
    const lineId = "ski-hazard-release";
    const clear = () => {
      for (const l of [id, `${lineId}-casing`, lineId]) if (map.getLayer(l)) map.removeLayer(l);
      for (const src of [id, lineId]) if (map.getSource(src)) map.removeSource(src);
    };
    clear();
    if (!hazardImage) return;
    const canvas = document.createElement("canvas");
    canvas.width = hazardImage.width;
    canvas.height = hazardImage.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(hazardImage.width, hazardImage.height);
    img.data.set(hazardImage.rgba);
    ctx.putImageData(img, 0, 0);
    map.addSource(id, { type: "image", url: canvas.toDataURL("image/png"), coordinates: hazardImage.corners });
    // Sotto le curve di livello e la traccia, sopra il rilievo.
    const before = thematicInsertBefore(map);
    map.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": 0.9, "raster-fade-duration": 0 } }, before);
    // Contorno delle zone di distacco: linea bianca con bordo scuro (leggibile su carta chiara e scura),
    // sopra le curve di livello e sotto etichette e traccia.
    if (hazardImage.outline?.length) {
      map.addSource(lineId, {
        type: "geojson",
        data: { type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: hazardImage.outline } },
      });
      const above = ["contour-labels", "ski-avalanche-fill"].find((l) => map.getLayer(l));
      const width = (w: number) => ["interpolate", ["linear"], ["zoom"], 12, w * 0.6, 15, w, 18, w * 1.5] as unknown as number;
      map.addLayer({ id: `${lineId}-casing`, type: "line", source: lineId, layout: { "line-cap": "round" }, paint: { "line-color": "#0f172a", "line-width": width(3.2), "line-opacity": 0.75 } }, above);
      map.addLayer({ id: lineId, type: "line", source: lineId, layout: { "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": width(1.4) } }, above);
    }
    return () => {
      try {
        clear();
      } catch {
        /* mappa già distrutta */
      }
    };
  }, [hazardImage, mapReady, styleEpoch]);

  /* ── Camera ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !poiSearchCenter || poiSearchBbox || pois.length === 0) return;
    map.flyTo({ center: [poiSearchCenter.lng, poiSearchCenter.lat], zoom: Math.max(map.getZoom(), 13), duration: 800 });
  }, [poiSearchCenter, poiSearchBbox, pois.length]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTo) return;
    map.flyTo({
      center: [flyTo.lng, flyTo.lat],
      zoom: flyTo.zoom ?? Math.max(map.getZoom(), 13),
      duration: 900,
    });
  }, [flyTo?.lng, flyTo?.lat, flyTo?.zoom, flyTo?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitTo || !mapReady) return;
    const [w, s, e, n] = fitTo.bbox;
    map.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      { padding: fitTo.padding ?? 60, duration: 900, maxZoom: 15 },
    );
  }, [fitTo?.key, mapReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    applyTerrain3d(map, view3d, true, baseDark);
  }, [view3d, mapReady]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Sovrapposizioni raster + radar ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layersReadyRef.current) return;
    setSportOverlayVisibility(map, sportOverlays);
    let cancelled = false;
    void (async () => {
      const layerId = "overlay-rainviewer-layer";
      if (!sportOverlays.rainviewer) {
        if (map.getLayer(layerId)) map.setLayoutProperty(layerId, "visibility", "none");
        return;
      }
      const path = await rainViewerTilePath();
      if (!path || cancelled || !map.isStyleLoaded()) return;
      const sourceId = "overlay-rainviewer";
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, { type: "raster", tiles: [rainViewerTilesUrl(path)], tileSize: 256, attribution: "© RainViewer" });
        map.addLayer({ id: layerId, type: "raster", source: sourceId, paint: { "raster-opacity": 0.6 } }, "v2-poi-radius");
      }
      map.setLayoutProperty(layerId, "visibility", "visible");
    })();
    return () => {
      cancelled = true;
    };
  }, [mapReady, sportOverlays, styleEpoch]);

  /* ── Mappe offline: area visibile e vai all'area ── */
  const getViewBbox = useCallback(() => {
    const map = mapRef.current;
    return map ? bboxOf(map) : null;
  }, []);
  const flyToBbox = useCallback((b: { south: number; west: number; north: number; east: number }) => {
    mapRef.current?.fitBounds(
      [
        [b.west, b.south],
        [b.east, b.north],
      ],
      { padding: 20, duration: 800 },
    );
    setLayersOpen(false);
  }, []);

  /* ── Geolocalizzazione ── */
  const updateUserPosition = useCallback((lng: number, lat: number, acc: number) => {
    const map = mapRef.current;
    if (!map) return;
    userPosRef.current = { lng, lat, acc };
    if (!userMarkerRef.current) {
      const el = document.createElement("div");
      el.className = "v2-user-dot";
      el.setAttribute("aria-label", "La tua posizione");
      userMarkerRef.current = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
    } else {
      userMarkerRef.current.setLngLat([lng, lat]);
    }
    if (map.getSource("v2-user-acc")) {
      setGeoJson(map, "v2-user-acc", {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: { type: "Polygon", coordinates: [circlePolygon(lng, lat, Math.max(5, Math.min(acc, 2000)), 48)] },
          },
        ],
      });
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const p = userPosRef.current;
    if (map && p && mapReady && layersReadyRef.current) updateUserPosition(p.lng, p.lat, p.acc);
  }, [styleEpoch, mapReady, updateUserPosition]);

  /* ── Ricerca luoghi sulla mappa: vola sul risultato e lo segna con un segnaposto ── */
  const searchMarkerRef = useRef<maplibregl.Marker | null>(null);
  const clearSearchMarker = useCallback(() => {
    searchMarkerRef.current?.remove();
    searchMarkerRef.current = null;
  }, []);
  const onSearchSelect = useCallback(
    (place: PlaceSearchResult) => {
      const map = mapRef.current;
      if (!map) return;
      clearSearchMarker();
      const color = getComputedStyle(map.getContainer()).getPropertyValue("--hmr-accent-2").trim() || "#8377c4";
      searchMarkerRef.current = new maplibregl.Marker({ color }).setLngLat([place.lng, place.lat]).addTo(map);
      map.flyTo({ center: [place.lng, place.lat], zoom: Math.max(map.getZoom(), zoomForPlace(place)), duration: 900, essential: true });
    },
    [clearSearchMarker],
  );
  const searchCenter = useCallback(() => {
    const c = mapRef.current?.getCenter();
    return c ? { lat: c.lat, lng: c.lng } : undefined;
  }, []);
  useEffect(() => clearSearchMarker, [clearSearchMarker]);

  const locate = useCallback(() => {
    const map = mapRef.current;
    if (!map || !("geolocation" in navigator)) {
      setGeo("error");
      return;
    }
    const known = userPosRef.current;
    if (geo === "on" && known) {
      map.flyTo({ center: [known.lng, known.lat], zoom: Math.max(map.getZoom(), 14), duration: 800 });
      return;
    }
    setGeo("locating");
    let first = true;
    if (watchIdRef.current != null) navigator.geolocation.clearWatch(watchIdRef.current);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { longitude, latitude, accuracy } = pos.coords;
        updateUserPosition(longitude, latitude, accuracy);
        setGeo("on");
        if (first) {
          first = false;
          map.flyTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom(), 14), duration: 900 });
        }
      },
      () => setGeo("error"),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
  }, [geo, updateUserPosition]);

  const resetNorth = () => mapRef.current?.easeTo({ bearing: 0, duration: 500 });

  return (
    <div
      ref={setRootEl}
      className="v2-map relative h-full w-full min-h-0 overflow-hidden bg-[color:var(--hmr-bg)]"
      style={{ ["--v2-pad-b" as string]: `${padBottom}px`, ["--v2-pad-l" as string]: `${padLeft}px` }}
    >
      <div ref={containerRef} className="h-full w-full min-h-0" />
      {busy || tilesLoading ? <div className="v2-progress" aria-hidden /> : null}
      <div
        className="pointer-events-none absolute left-2.5 z-20 flex flex-col items-start gap-1.5"
        style={{ bottom: "calc(var(--v2-pad-b, 0px) + 2rem)" }}
      >
        <DataOverlayLegend overlays={sportOverlays} stacked />
      {criticalAvalancheVisible && criticalAvalancheRules ? (
        <div className="ui-glass pointer-events-none max-w-[min(260px,calc(100vw-5rem))] space-y-1 rounded-lg px-2.5 py-2 text-[11px]">
          <p className="font-semibold">Zone critiche oggi (EAWS × DEM)</p>
          {criticalAvalancheLabel ? (
            <p className="text-[11px] text-[color:var(--hmr-muted)]">{criticalAvalancheLabel}</p>
          ) : null}
          <div className="mt-0.5 flex flex-col gap-0.5">
            {CRITICAL_AVALANCHE_LEGEND.map((item) => (
              <span key={item.label} className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-2.5 shrink-0 rounded-sm border border-white/30" style={{ background: item.color }} />
                {item.label}
              </span>
            ))}
          </div>
        </div>
      ) : null}
      </div>

      {placeSearch ? (
        <div
          className="absolute z-30 w-[min(22rem,calc(100%-4.75rem))]"
          style={{ top: `calc(${controlsTopOffset}px + 0.75rem)`, left: "calc(var(--v2-pad-l, 0px) + 0.625rem)" }}
        >
          <V2PlaceSearch floating onSelect={onSearchSelect} onClear={clearSearchMarker} getMapCenter={searchCenter} />
        </div>
      ) : null}

      {/* Controlli mappa */}
      <div
        className="pointer-events-none absolute right-2.5 z-30 flex flex-col items-end gap-2 sm:right-3"
        style={{ top: `calc(${controlsTopOffset}px + 0.75rem)` }}
      >
        <div className="ui-glass pointer-events-auto flex flex-col rounded-lg p-1">
          <button
            type="button"
            className="ui-icon-btn"
            onClick={() => setLayersOpen((v) => !v)}
            aria-pressed={layersOpen}
            aria-label="Livelli mappa"
            title="Livelli mappa"
          >
            <Icon name="layers" />
          </button>
          <button
            type="button"
            className="ui-icon-btn"
            onClick={() => updatePrefs(snowTogglePatch(prefs))}
            aria-pressed={prefs.snow3d !== "off"}
            aria-label="Neve"
            title={prefs.snow3d !== "off" ? "Neve: tocca per spegnere" : "Neve: tocca per accendere"}
          >
            <Icon name="snow" />
          </button>
          {infoTap ? (
            <button
              type="button"
              className="ui-icon-btn"
              onClick={infoTap.onToggle}
              aria-pressed={infoTap.on}
              aria-label="Info al tocco"
              title={infoTap.on ? "Info al tocco: accese. Tocca per spegnerle" : "Info al tocco: spente. Tocca per accenderle"}
            >
              <Icon name="info" />
            </button>
          ) : null}
          {allow3d ? (
            <button
              type="button"
              className="ui-icon-btn text-[12px] font-extrabold tracking-tight"
              onClick={() => setView3d((v) => !v)}
              aria-pressed={view3d}
              aria-label="Terreno 3D"
              title="Terreno 3D"
            >
              3D
            </button>
          ) : null}
          <button
            type="button"
            className={`ui-icon-btn ${geo === "on" ? "!text-[color:var(--hmr-accent-2)]" : geo === "error" ? "!text-[color:var(--hmr-danger)]" : ""}`}
            onClick={locate}
            aria-label="La mia posizione"
            title={geo === "error" ? "Posizione non disponibile" : "La mia posizione"}
          >
            <Icon name={geo === "on" ? "locateFixed" : "locate"} className={geo === "locating" ? "animate-pulse" : ""} />
          </button>
          {allow3d ? (
            <FlyoverControl
              mapRef={mapRef}
              ready={mapReady}
              coords={routeCoords}
              portalTarget={rootEl}
              onActiveChange={(active) => {
                if (active) setView3d(true);
              }}
            />
          ) : null}
        </div>
        <div className="ui-glass pointer-events-auto hidden flex-col rounded-lg p-1 sm:flex">
          <button type="button" className="ui-icon-btn" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom avanti">
            <Icon name="plus" />
          </button>
          <button type="button" className="ui-icon-btn" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom indietro">
            <Icon name="minus" />
          </button>
        </div>
        <CompassButton mapRef={mapRef} ready={mapReady} onReset={resetNorth} />
      </div>

      <MapLayersPanel
        open={layersOpen}
        onClose={() => setLayersOpen(false)}
        base={baseStyle}
        onBaseChange={(id) => updatePrefs({ base: id })}
        prefs={prefs}
        onPrefsChange={updatePrefs}
        view3d={view3d}
        onView3dChange={setView3d}
        overlays={sportOverlays}
        onToggleOverlay={toggleOverlay}
        recommended={recommended}
        sportLabel={mapSport ? SPORTS[mapSport].shortLabel : undefined}
        getViewBbox={getViewBbox}
        onFlyToBbox={flyToBbox}
        baseHasOwnRelief={baseDef.ownRelief}
        mapMode={prefs.mapMode}
        onMapModeChange={(m) => updatePrefs({ mapMode: m })}
        appTheme={appTheme}
        onAppThemeChange={setAppTheme}
        baseSupportsDark={baseDef.supportsDark}
        snowInfo={snow}
      />
      <WhatsHere mapRef={mapRef} ready={mapReady} portalTarget={rootEl} onPointAction={onPointAction} winter={isWinterTopo(mapSport)} />
      <ObservationDetail selected={observations.selected} onClose={observations.clear} /> {/* [observations] */}
    </div>
  );
}
