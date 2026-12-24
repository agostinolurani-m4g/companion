"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import V2PlanMap, { type V2MapClickTarget, type V2Waypoint } from "@/components/v2/V2PlanMap";
import V2SkiTerrainPanel from "@/components/v2/V2SkiTerrainPanel";
import type { ModelImage } from "@/lib/avalanche-sim/exposure";
import { analyzeTerrainInWorker } from "@/lib/avalanche-sim/terrain-client";
import V2SkiSafetyCheck from "@/components/v2/V2SkiSafetyCheck";
import type { ProfileCloudBand } from "@/lib/visibility";
import type { TerrainInput } from "@/lib/ski-safety";
import V2OutingList, { outingHref } from "@/components/v2/V2OutingList";
import V2OutingPlanPanel from "@/components/v2/V2OutingPlanPanel";
import { useOutingDraft } from "@/lib/use-outing-draft";
import { outingNewHref, outingPlanHref, type MapOverlayId } from "@/lib/sports";
import V2PrecisionForecast from "@/components/v2/V2PrecisionForecast";
import V2SportChips from "@/components/v2/V2SportChips";
import V2SkiRouteBanner from "@/components/v2/V2SkiRouteBanner";
import { InfoButton, InfoSheet } from "@/components/v2/ui/InfoSheet";
import MapPanel, { DESKTOP_PANEL_W, type PanelSnap } from "@/components/v2/ui/MapPanel";
import Icon from "@/components/v2/ui/Icon";
import { HsLegend } from "@/components/v2/V2StationHistory";
import { seedWaypointsFromTrack } from "@/lib/ski-seed";
import ElevationChart from "@/components/ElevationChart";
import type { UserRouteVisibility } from "@/lib/db";
import { DEFAULT_MAP_VIEW_CENTER } from "@/lib/map-defaults";
import { sampleElevationsForLine } from "@/lib/elevation";
import type { StoredCoord } from "@/lib/track-coords";
import { elevationGainLossSmoothed, smoothElevationProfile } from "@/lib/track-geometry";
import { lineLengthKm } from "@/lib/osrm-route";
import type { RouteColoredSegment } from "@/lib/ors-route-tech";
import type { RouteFacts } from "@/lib/route-facts";
import { routeAvalancheCheckUrl, type RouteAvalancheNote } from "@/lib/route-avalanche-query";
import {
  AVALANCHE_LEGEND,
  buildSkiGeoJson,
  buildRouteMarkersGeoJsonFromTracks,
  parseSkiGeoJson,
  parseSkiWaypoints,
  shouldStripSkiWaypoints,
  SKI_TRACK_COLORS,
  SKI_AVALANCHE_DEFAULT_OPACITY,
  SKI_SLOPE_DEFAULT_OPACITY,
  SLOPE_LEGEND,
  type SkiTrackMode,
} from "@/lib/ski-overlays";
import {
  buildSkiGpx,
  buildSlopeColoredSegments,
  buildTrackFromWaypoints,
  computeSkiElevationStats,
  estimateSkiTourTiming,
  SKI_DENSIFY_STEP_M,
  SKI_MAX_WAYPOINT_GAP_KM,
  steepSectionsOfPoints,
  validateWaypointGap,
  type SkiKeySpot,
  type SkiKeySpotKind,
} from "@/lib/ski-track";
import { parseGpxFile } from "@/lib/gpx-parse";
import { ASPECT_IT, type TerrainPoint } from "@/lib/ski-terrain";
import { pointInGeometry } from "@/lib/avalanche-caaml";
import type { SteepSection } from "@/lib/slope/track-slope";
import { SLOPE_COLOR_CLASSES, slopeClassIndex } from "@/lib/slope/classes";

type Props = {
  isAdmin?: boolean;
  username?: string;
};

const MODE_LABELS: Record<SkiTrackMode, string> = {
  ascent: "Salita",
  descent: "Discesa",
};

const SPOT_LABELS: Record<SkiKeySpotKind, string> = {
  decision: "Punto chiave",
  escape: "Via di fuga",
  hazard: "Trappola/Pericolo",
};

/** Altezza "peek" del foglio mobile: maniglia 44 + selettore 44 + riga dati 22 + azioni 44 + spazi. */
const PEEK_HEIGHT = 172;
/** Altezza fascia profilo agganciata sotto la mappa su desktop. */
const DESKTOP_PROFILE_H = 150;

/** Regole critiche EAWS della micro-regione che contiene il punto (altrimenti la prima con regole). */
function findCriticalRegion(geojson: GeoJSON.FeatureCollection | null, lng: number, lat: number): { rules: string; label: string } | null {
  const features = geojson?.features ?? [];
  if (features.length === 0) return null;
  let fallback: { rules: string; label: string } | null = null;
  for (const f of features) {
    const props = (f.properties ?? {}) as {
      regionName?: string;
      criticalRulesParam?: string;
      criticalSummary?: string | null;
    };
    if (!props.criticalRulesParam) continue;
    const label = `${props.regionName ?? "Zona EAWS"}${props.criticalSummary ? ` · ${props.criticalSummary}` : ""}`;
    if (!fallback) fallback = { rules: props.criticalRulesParam, label };
    if (f.geometry && (f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon") && pointInGeometry(lng, lat, f.geometry)) {
      return { rules: props.criticalRulesParam, label };
    }
  }
  return fallback;
}

export default function V2SkiTour({ isAdmin = false, username }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeId = searchParams.get("route");
  const outingId = searchParams.get("outing");
  const [outingPlanning, setOutingPlanning] = useState(
    () => searchParams.get("tab") === "outing" || !!searchParams.get("outing"),
  );
  useEffect(() => {
    setOutingPlanning(searchParams.get("tab") === "outing" || !!searchParams.get("outing"));
  }, [searchParams]);

  const [trackMode, setTrackMode] = useState<SkiTrackMode>("ascent");
  const [ascentWaypoints, setAscentWaypoints] = useState<V2Waypoint[]>([]);
  const [descentWaypoints, setDescentWaypoints] = useState<V2Waypoint[]>([]);
  const [ascentCoords, setAscentCoords] = useState<[number, number][] | null>(null);
  const [descentCoords, setDescentCoords] = useState<[number, number][] | null>(null);
  const [lengthKm, setLengthKm] = useState(0);
  const [elevGainM, setElevGainM] = useState(0);
  const [elevLossM, setElevLossM] = useState(0);
  const [profileCoords, setProfileCoords] = useState<StoredCoord[]>([]);
  const [hoverKm, setHoverKm] = useState<number | null>(null);
  const [riskSegments, setRiskSegments] = useState<RouteColoredSegment[] | null>(null);
  const [hazardImage, setHazardImage] = useState<ModelImage | null>(null);
  const [terrainInput, setTerrainInput] = useState<TerrainInput | null>(null);
  // Tratti ripidi del TERRENO (linea di massima pendenza dal DEM), non la pendenza lungo la traccia.
  const ascentSteep = useMemo<SteepSection[]>(() => (terrainInput ? steepSectionsOfPoints(terrainInput.ascent) : []), [terrainInput]);
  const descentSteep = useMemo<SteepSection[]>(() => (terrainInput ? steepSectionsOfPoints(terrainInput.descent) : []), [terrainInput]);
  const [terrainStatus, setTerrainStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [hlRange, setHlRange] = useState<{ lo: number; hi: number } | null>(null);
  const handleTerrain = useCallback((t: TerrainInput | null, st: "idle" | "loading" | "ready" | "error") => {
    setTerrainInput(t);
    setTerrainStatus(st);
  }, []);
  const [saveBusy, setSaveBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<UserRouteVisibility>("private");
  const [verticalSpeedMh, setVerticalSpeedMh] = useState(350);
  const [planStartTime, setPlanStartTime] = useState("07:00");
  const [keySpots, setKeySpots] = useState<SkiKeySpot[]>([]);
  const [placingSpotKind, setPlacingSpotKind] = useState<SkiKeySpotKind | null>(null);
  const gpxInputRef = useRef<HTMLInputElement>(null);
  const [snap, setSnap] = useState<PanelSnap>("peek");
  const [sheetH, setSheetH] = useState(0);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [flyTo, setFlyTo] = useState<{ lng: number; lat: number; zoom?: number; key?: number } | null>(
    null,
  );
  const [loadedMeta, setLoadedMeta] = useState<{
    owner: string;
    source: string | null;
    source_url: string | null;
    license: string | null;
    facts: RouteFacts | null;
  } | null>(null);
  const descentAnchoredRef = useRef(false);
  /** Tocco sulla mappa in pianificazione gita: sosta o pernotto, mai tappe della traccia. */
  const [outingPoint, setOutingPoint] = useState<{ lng: number; lat: number } | null>(null);

  const [slopeVisible, setSlopeVisible] = useState(true);
  const [aspectVisible, setAspectVisible] = useState(false);
  const [cliffsVisible, setCliffsVisible] = useState(false);
  /** Altri livelli accesi dal pannello Livelli della mappa (radar, piste, sentieri…). */
  const [panelOverlays, setPanelOverlays] = useState<Partial<Record<MapOverlayId, boolean>>>({});
  const [cloudBands, setCloudBands] = useState<ProfileCloudBand[] | null>(null);
  const [avalancheVisible, setAvalancheVisible] = useState(true);
  const [criticalAvalancheVisible, setCriticalAvalancheVisible] = useState(false);
  const [runoutLayerVisible, setRunoutLayerVisible] = useState(false);
  const [viewportHazardImage, setViewportHazardImage] = useState<ModelImage | null>(null);
  const [viewportHazardStatus, setViewportHazardStatus] = useState<"idle" | "zoom_in" | "loading" | "ready">("idle");
  const [mapViewport, setMapViewport] = useState<{ west: number; south: number; east: number; north: number; zoom: number } | null>(null);
  const [mapFocus, setMapFocus] = useState<{ lng: number; lat: number }>({
    lng: DEFAULT_MAP_VIEW_CENTER.lng,
    lat: DEFAULT_MAP_VIEW_CENTER.lat,
  });
  // Stazioni nivometriche ufficiali e valanghe osservate: accese di default nello scialpinismo.
  const [observationsVisible, setObservationsVisible] = useState(true);
  const [avalancheGeoJson, setAvalancheGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [avalancheMeta, setAvalancheMeta] = useState<{
    publicationTime: string | null;
    validUntil?: string | null;
    message: string | null;
    available: boolean;
  } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/v2/ski/avalanche");
        const data = (await res.json()) as {
          features?: GeoJSON.Feature[];
          meta?: {
            publicationTime: string | null;
            validUntil?: string | null;
            message: string | null;
            available: boolean;
          };
        };
        if (data.features) {
          setAvalancheGeoJson({ type: "FeatureCollection", features: data.features });
        }
        if (data.meta) setAvalancheMeta(data.meta);
      } catch {
        /* overlay opzionale */
      }
    })();
  }, []);

  // Esposizioni del percorso (route-facts) confrontate con il bollettino nel punto di partenza.
  const [avalancheNote, setAvalancheNote] = useState<RouteAvalancheNote | null>(null);
  const avalancheCheckUrl = routeAvalancheCheckUrl(ascentCoords?.[0] ?? descentCoords?.[0] ?? null, loadedMeta?.facts);
  useEffect(() => {
    if (!avalancheCheckUrl) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(avalancheCheckUrl);
        const data = (await res.json()) as { point?: { aspectCheck?: RouteAvalancheNote } };
        const check = data.point?.aspectCheck;
        if (!cancelled && check?.text) setAvalancheNote({ status: check.status, text: check.text });
      } catch {
        /* opzionale */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [avalancheCheckUrl]);

  // Regole critiche del bollettino EAWS nella micro-regione della traccia (o al centro mappa).
  const criticalRefLng = (ascentCoords?.[0] ?? descentCoords?.[0])?.[0] ?? mapFocus.lng;
  const criticalRefLat = (ascentCoords?.[0] ?? descentCoords?.[0])?.[1] ?? mapFocus.lat;
  const activeCriticalRegion = useMemo(
    () => findCriticalRegion(avalancheGeoJson, criticalRefLng, criticalRefLat),
    [avalancheGeoJson, criticalRefLng, criticalRefLat],
  );

  // Flag globale "Distacchi e scorrimento": calcola il modello Flow-Py sull'area visibile (senza bisogno di tracciare).
  useEffect(() => {
    if (!runoutLayerVisible) {
      setViewportHazardImage(null);
      setViewportHazardStatus("idle");
      return;
    }
    if (!mapViewport || mapViewport.zoom < 12.2) {
      setViewportHazardImage(null);
      setViewportHazardStatus("zoom_in");
      return;
    }
    const ctrl = new AbortController();
    setViewportHazardStatus("loading");
    const timer = setTimeout(() => {
      void analyzeTerrainInWorker(
        {
          ascent: null,
          descent: null,
          viewport: {
            west: mapViewport.west,
            south: mapViewport.south,
            east: mapViewport.east,
            north: mapViewport.north,
          },
        },
        ctrl.signal,
      ).then((res) => {
        if (ctrl.signal.aborted) return;
        setViewportHazardImage(res?.image ?? null);
        setViewportHazardStatus("ready");
      });
    }, 450);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [runoutLayerVisible, mapViewport]);

  const activeWaypoints = trackMode === "ascent" ? ascentWaypoints : descentWaypoints;

  useEffect(() => {
    if (ascentWaypoints.length < 2) {
      if (ascentWaypoints.length === 0) return;
      setAscentCoords(null);
      return;
    }
    setAscentCoords(buildTrackFromWaypoints(ascentWaypoints));
  }, [ascentWaypoints]);

  useEffect(() => {
    if (!descentAnchoredRef.current) return;
    const lastAscent = ascentWaypoints[ascentWaypoints.length - 1];
    if (!lastAscent) return;
    setDescentWaypoints((wps) => {
      if (wps.length === 0) return [lastAscent];
      const first = wps[0];
      if (first.lng === lastAscent.lng && first.lat === lastAscent.lat) return wps;
      return [lastAscent, ...wps.slice(1)];
    });
  }, [ascentWaypoints]);

  useEffect(() => {
    if (descentWaypoints.length < 2) {
      if (descentWaypoints.length === 0) return;
      setDescentCoords(null);
      return;
    }
    setDescentCoords(buildTrackFromWaypoints(descentWaypoints));
  }, [descentWaypoints]);

  useEffect(() => {
    const ascentLen = ascentCoords ? lineLengthKm(ascentCoords) : 0;
    const descentLen = descentCoords ? lineLengthKm(descentCoords) : 0;
    setLengthKm(ascentLen + descentLen);
  }, [ascentCoords, descentCoords]);

  const combinedCoords = useMemo(() => {
    const parts: [number, number][][] = [];
    if (ascentCoords && ascentCoords.length >= 2) parts.push(ascentCoords);
    if (descentCoords && descentCoords.length >= 2) parts.push(descentCoords);
    if (parts.length === 0) return null;
    const merged: [number, number][] = [];
    for (const part of parts) {
      if (merged.length === 0) {
        merged.push(...part);
        continue;
      }
      const last = merged[merged.length - 1];
      const first = part[0];
      const dup = last[0] === first[0] && last[1] === first[1];
      merged.push(...(dup ? part.slice(1) : part));
    }
    return merged.length >= 2 ? merged : null;
  }, [ascentCoords, descentCoords]);

  useEffect(() => {
    if (!combinedCoords || combinedCoords.length < 2) {
      setProfileCoords([]);
      setElevGainM(0);
      setElevLossM(0);
      return;
    }
    let cancelled = false;
    void (async () => {
      const [ascentRes, descentRes, combRes] = await Promise.all([
        ascentCoords && ascentCoords.length >= 2
          ? sampleElevationsForLine(ascentCoords, Math.min(ascentCoords.length, 300))
          : Promise.resolve(null),
        descentCoords && descentCoords.length >= 2
          ? sampleElevationsForLine(descentCoords, Math.min(descentCoords.length, 300))
          : Promise.resolve(null),
        sampleElevationsForLine(combinedCoords, Math.min(combinedCoords.length, 500)),
      ]);
      if (cancelled) return;
      const stats = computeSkiElevationStats(
        ascentRes?.elevationM ?? [],
        descentRes?.elevationM ?? [],
      );
      setElevGainM(stats.totalGain);
      setElevLossM(stats.totalLoss);
      const { distanceKm, elevationM, sampled } = combRes;
      const displayWindow = Math.max(3, Math.min(7, Math.round(elevationM.length / 20)));
      const smoothed = smoothElevationProfile(elevationM, displayWindow);
      setProfileCoords(
        sampled.map(
          (p, i) => [p[0], p[1], smoothed[i] ?? null, distanceKm[i] ?? 0] as StoredCoord,
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [combinedCoords, ascentCoords, descentCoords]);

  // Traccia colorata per classe di pendenza del terreno (30/35/40/45°) appena l'analisi DEM è pronta.
  const routeColoredSegments = useMemo((): RouteColoredSegment[] | null => {
    const segments: RouteColoredSegment[] = [];
    const leg = (coords: [number, number][] | null, pts: TerrainPoint[] | undefined, color: string) => {
      if (!coords || coords.length < 2) return;
      if (pts && pts.length > 1) segments.push(...buildSlopeColoredSegments(pts, color));
      else segments.push({ coordinates: coords, color, surface: "unknown" });
    };
    leg(ascentCoords, terrainInput?.ascent, SKI_TRACK_COLORS.ascent);
    leg(descentCoords, terrainInput?.descent, SKI_TRACK_COLORS.descent);
    return segments.length > 0 ? segments : null;
  }, [ascentCoords, descentCoords, terrainInput]);

  const routeMarkersGeoJson = useMemo(() => {
    return buildRouteMarkersGeoJsonFromTracks(ascentCoords, descentCoords, {
      elevGainM: elevGainM,
      elevLossM: elevLossM,
    });
  }, [ascentCoords, descentCoords, elevGainM, elevLossM]);

  const hasManualWaypoints = useMemo(() => {
    if (shouldStripSkiWaypoints(ascentWaypoints.map((w) => [w.lng, w.lat]), ascentCoords)) {
      return false;
    }
    if (shouldStripSkiWaypoints(descentWaypoints.map((w) => [w.lng, w.lat]), descentCoords)) {
      return false;
    }
    return ascentWaypoints.length > 0 || descentWaypoints.length > 0;
  }, [ascentWaypoints, descentWaypoints, ascentCoords, descentCoords]);

  const showTrackBanner = Boolean(
    (routeId && name) || (ascentCoords?.length || descentCoords?.length),
  );

  const mapWaypoints = useMemo(() => {
    const ascent = ascentWaypoints.map((w, i) => ({
      ...w,
      label: w.label ?? `S${i + 1}`,
    }));
    const descent = descentWaypoints.map((w, i) => ({
      ...w,
      label: w.label ?? `D${i + 1}`,
    }));
    const spots = keySpots.map((k, i) => ({
      lng: k.lng,
      lat: k.lat,
      label: k.kind === "escape" ? `F${i + 1}` : k.kind === "hazard" ? `!${i + 1}` : `K${i + 1}`,
    }));
    return [...ascent, ...descent, ...spots];
  }, [ascentWaypoints, descentWaypoints, keySpots]);

  const timingEstimate = useMemo(
    () =>
      lengthKm > 0 || elevGainM > 0
        ? estimateSkiTourTiming({
            ascentGainM: elevGainM,
            descentLossM: elevLossM || elevGainM,
            lengthKm,
            verticalSpeedMh,
            startTime: planStartTime,
          })
        : null,
    [lengthKm, elevGainM, elevLossM, verticalSpeedMh, planStartTime],
  );

  useEffect(() => {
    if (!routeId) return;
    void (async () => {
      try {
        const res = await fetch(`/api/v2/routes/${encodeURIComponent(routeId)}`);
        const data = (await res.json()) as {
          error?: string;
          route?: {
            name: string;
            activity: string;
            owner: string;
            waypoints: unknown;
            geojson: GeoJSON.GeoJSON;
            length_km: number;
            elev_gain_m: number;
            elev_loss_m: number;
            source: string | null;
            source_url: string | null;
            license: string | null;
            facts?: RouteFacts;
          };
        };
        if (!res.ok || !data.route) throw new Error(data.error ?? "Caricamento fallito");
        const r = data.route;
        if (r.activity !== "ski") throw new Error("Percorso non di scialpinismo");
        setName(r.name);
        descentAnchoredRef.current = false;
        const wp = parseSkiWaypoints(r.waypoints);
        const { ascentCoords: ac, descentCoords: dc } = parseSkiGeoJson(r.geojson);
        setAscentWaypoints(
          shouldStripSkiWaypoints(wp.ascent, ac) ? [] : wp.ascent.map(([lng, lat]) => ({ lng, lat })),
        );
        setDescentWaypoints(
          shouldStripSkiWaypoints(wp.descent, dc) ? [] : wp.descent.map(([lng, lat]) => ({ lng, lat })),
        );
        if (ac) setAscentCoords(ac);
        if (dc) setDescentCoords(dc);
        setLengthKm(r.length_km);
        setElevGainM(r.elev_gain_m);
        setElevLossM(r.elev_loss_m);
        setLoadedMeta({
          owner: r.owner,
          source: r.source,
          source_url: r.source_url,
          license: r.license,
          facts: r.facts ?? null,
        });
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [routeId]);

  useEffect(() => {
    if (!routeId) return;
    const coords = combinedCoords ?? ascentCoords ?? descentCoords;
    if (!coords || coords.length < 2) return;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const c of coords) {
      minLng = Math.min(minLng, c[0]);
      maxLng = Math.max(maxLng, c[0]);
      minLat = Math.min(minLat, c[1]);
      maxLat = Math.max(maxLat, c[1]);
    }
    const span = Math.max(maxLng - minLng, maxLat - minLat);
    const zoom = span > 0.5 ? 10 : span > 0.15 ? 12 : span > 0.05 ? 13 : 14;
    setFlyTo({
      lng: (minLng + maxLng) / 2,
      lat: (minLat + maxLat) / 2,
      zoom,
      key: Date.now(),
    });
  }, [routeId, combinedCoords, ascentCoords, descentCoords]);

  const onMapInteraction = useCallback(
    (target: V2MapClickTarget) => {
      if (target.kind !== "map") return;
      if (placingSpotKind) {
        const prefix =
          placingSpotKind === "escape"
            ? "Via di fuga"
            : placingSpotKind === "hazard"
              ? "Pericolo / Trappola"
              : "Punto chiave";
        const defaultNote =
          placingSpotKind === "decision"
            ? "Se whumpf/crepe o vento forte → dietrofront"
            : placingSpotKind === "escape"
              ? "Discesa sicura alternativa / Piano B"
              : "Cornice, canale o salto di roccia";
        setKeySpots((prev) => [
          ...prev,
          {
            id: `ks-${Date.now()}`,
            kind: placingSpotKind,
            label: `${prefix} ${prev.length + 1}`,
            note: defaultNote,
            lng: target.lng,
            lat: target.lat,
          },
        ]);
        setPlacingSpotKind(null);
        return;
      }
      // Pianificazione gita: il tocco propone una sosta, la traccia non si modifica.
      if (outingPlanning) {
        setOutingPoint({ lng: target.lng, lat: target.lat });
        return;
      }
      const wp: V2Waypoint = { lng: target.lng, lat: target.lat };
      const tooFar = (gap: ReturnType<typeof validateWaypointGap>) => {
        if (gap.ok) return false;
        setErr(
          `Tappa troppo distante (${Math.round(gap.distanceKm * 1000)} m). Massimo ${gap.maxGapKm * 1000} m — aggiungi un punto intermedio.`,
        );
        return true;
      };
      if (trackMode === "ascent") {
        // Traccia caricata senza tappe: si parte dalla traccia stessa, cosi' un nuovo punto la estende.
        const base: V2Waypoint[] =
          ascentWaypoints.length === 0 && ascentCoords && ascentCoords.length >= 2
            ? seedWaypointsFromTrack(ascentCoords)
            : ascentWaypoints;
        const prev = base[base.length - 1] ?? null;
        if (tooFar(validateWaypointGap(prev, wp))) return;
        setErr(null);
        setAscentWaypoints([...base, wp]);
        return;
      }

      const lastAscent = ascentWaypoints[ascentWaypoints.length - 1] ?? null;
      const loadedDescent = descentWaypoints.length === 0 && descentCoords && descentCoords.length >= 2;
      const descentList: V2Waypoint[] = loadedDescent
        ? seedWaypointsFromTrack(descentCoords)
        : descentWaypoints.length === 0 && lastAscent
          ? [lastAscent]
          : descentWaypoints;
      const prev = descentList[descentList.length - 1] ?? lastAscent;
      if (tooFar(validateWaypointGap(prev, wp))) return;
      setErr(null);
      if (lastAscent && !loadedDescent) descentAnchoredRef.current = true;
      setDescentWaypoints([...descentList, wp]);
    },
    [placingSpotKind, outingPlanning, trackMode, ascentWaypoints, descentWaypoints, ascentCoords, descentCoords],
  );

  // Piazzare un punto o pianificare una gita: il foglio scende a "peek" per lasciare libera la mappa.
  useEffect(() => {
    if (placingSpotKind || outingPlanning) setSnap("peek");
  }, [placingSpotKind, outingPlanning]);

  const selectTrackMode = (mode: SkiTrackMode) => {
    setTrackMode(mode);
    if (mode !== "descent") return;
    const lastAscent = ascentWaypoints[ascentWaypoints.length - 1];
    if (!lastAscent || descentWaypoints.length > 0 || (descentCoords && descentCoords.length >= 2)) return;
    descentAnchoredRef.current = true;
    setDescentWaypoints([lastAscent]);
  };

  const undoLastWaypoint = () => {
    if (trackMode === "ascent") {
      setAscentWaypoints((wps) => wps.slice(0, -1));
    } else {
      setDescentWaypoints((wps) => {
        const minKeep = descentAnchoredRef.current && ascentWaypoints.length > 0 ? 1 : 0;
        return wps.length <= minKeep ? wps.slice(0, minKeep) : wps.slice(0, -1);
      });
    }
  };

  /* ── Gita su questo percorso: la traccia è salita + discesa ── */
  const skiAllCoords = useMemo<[number, number][] | null>(() => {
    const all = [...(ascentCoords ?? []), ...(descentCoords ?? [])];
    return all.length >= 2 ? all : null;
  }, [ascentCoords, descentCoords]);
  const outingDraft = useOutingDraft(routeId ? skiAllCoords : null, outingId, searchParams.get("group"));
  const outingOvernights = useMemo(
    () =>
      outingDraft.draft.stops
        .filter((x) => x.role === "stop" && x.overnight && x.along_km != null)
        .map((x) => ({ km: x.along_km as number, name: x.name, exposed: x.kind === "bivouac" || x.kind === "other" })),
    [outingDraft.draft.stops],
  );

  const closeOutingPlanner = () => {
    setOutingPlanning(false);
    setOutingPoint(null);
    if (routeId) router.replace(`/v2/scialpinismo?route=${encodeURIComponent(routeId)}`);
  };

  const saveOuting = async () => {
    if (!routeId) return;
    try {
      const id = await outingDraft.save(routeId, name.trim() || "Gita scialpinismo");
      router.push(outingHref(id));
    } catch {
      /* errore mostrato nel pannello */
    }
  };

  const clearAll = () => {
    descentAnchoredRef.current = false;
    setAscentWaypoints([]);
    setDescentWaypoints([]);
    setAscentCoords(null);
    setDescentCoords(null);
    setKeySpots([]);
    setPlacingSpotKind(null);
    setLengthKm(0);
    setElevGainM(0);
    setElevLossM(0);
    setProfileCoords([]);
    setErr(null);
  };

  const handleImportGpx = async (file: File) => {
    try {
      const parsed = await parseGpxFile(file);
      if (parsed.coordinates.length < 2) {
        setErr("File GPX privo di punti traccia validi.");
        return;
      }
      setErr(null);
      if (parsed.name && !name.trim()) setName(parsed.name);
      descentAnchoredRef.current = false;
      setAscentWaypoints([]);
      setDescentWaypoints([]);
      setAscentCoords(parsed.coordinates);
      setDescentCoords(null);
      const mid = parsed.coordinates[Math.floor(parsed.coordinates.length / 2)];
      if (mid) setFlyTo({ lng: mid[0], lat: mid[1], zoom: 13, key: Date.now() });
    } catch {
      setErr("Impossibile leggere il file GPX.");
    }
  };

  const handleExportGpx = () => {
    if (!ascentCoords?.length && !descentCoords?.length) return;
    const xml = buildSkiGpx({
      name: name.trim() || "Gita scialpinismo",
      ascentCoords,
      descentCoords,
      keySpots,
    });
    const blob = new Blob([xml], { type: "application/gpx+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(name.trim() || "scialpinismo").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.gpx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveRoute = async () => {
    if (!ascentCoords?.length && !descentCoords?.length) {
      setErr("Disegna almeno una traccia di salita o discesa");
      return;
    }
    setSaveBusy(true);
    setErr(null);
    try {
      const geojson = buildSkiGeoJson(ascentCoords, descentCoords);
      const routeVisibility: UserRouteVisibility = visibility;
      const res = await fetch("/api/v2/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || "Percorso scialpinismo",
          activity: "ski",
          visibility: routeVisibility,
          length_km: lengthKm,
          elev_gain_m: elevGainM,
          elev_loss_m: elevLossM,
          waypoints: {
            ascent: ascentWaypoints.map((w) => [w.lng, w.lat] as [number, number]),
            descent: descentWaypoints.map((w) => [w.lng, w.lat] as [number, number]),
          },
          geojson,
        }),
      });
      const data = (await res.json()) as { error?: string; id?: string };
      if (!res.ok || !data.id) throw new Error(data.error ?? "Salvataggio fallito");
      // Solo la traccia: le gite si pianificano dopo, sul percorso salvato.
      router.push(`/v2/scialpinismo?route=${encodeURIComponent(data.id)}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaveBusy(false);
    }
  };

  /* ─────────────── Render: header / corpo del foglio ─────────────── */
  const hasAnyTrack =
    ascentWaypoints.length > 0 || descentWaypoints.length > 0 || !!ascentCoords?.length || !!descentCoords?.length;
  const hasCoords = !!ascentCoords?.length || !!descentCoords?.length;
  const levelCount = [
    slopeVisible,
    aspectVisible,
    cliffsVisible,
    avalancheVisible,
    criticalAvalancheVisible,
    runoutLayerVisible,
    observationsVisible,
  ].filter(Boolean).length;
  const hhmm = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
  const shortTime = timingEstimate
    ? `~${hhmm(timingEstimate.ascentMin)}${timingEstimate.summitEta ? ` · vetta ${timingEstimate.summitEta}` : ""}`
    : null;
  const hasProfile = profileCoords.length >= 2;

  const closeMore = () => setMoreOpen(false);
  const moreRow =
    "flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left text-[14px] hover:bg-[color:var(--hmr-elev)] active:bg-[color:var(--hmr-elev)]";

  const layerRows: { id: string; label: string; desc: string; on: boolean; toggle: () => void }[] = [
    {
      id: "slope",
      label: "Pendenza",
      desc: "Colora i pendii per inclinazione: giallo da 30°, rosso da 40°",
      on: slopeVisible,
      toggle: () => {
        setSlopeVisible((v) => {
          const next = !v;
          if (next) setCriticalAvalancheVisible(false);
          return next;
        });
      },
    },
    {
      id: "aspect",
      label: "Esposizione",
      desc: "Direzione verso cui è rivolto il pendio (N, NE, E…)",
      on: aspectVisible,
      toggle: () => setAspectVisible((v) => !v),
    },
    {
      id: "cliffs",
      label: "Dirupi >50°",
      desc: "Evidenzia pareti e salti di roccia oltre i 50°",
      on: cliffsVisible,
      toggle: () => setCliffsVisible((v) => !v),
    },
    {
      id: "avalanche",
      label: "Valanghe",
      desc: "Grado di pericolo del bollettino EAWS per zona",
      on: avalancheVisible,
      toggle: () => setAvalancheVisible((v) => !v),
    },
    {
      id: "critical",
      label: "Zone critiche oggi",
      desc: activeCriticalRegion?.label ?? "Evidenzia solo pendii ≥30° in esposizione e quota critiche del bollettino EAWS",
      on: criticalAvalancheVisible,
      toggle: () => {
        setCriticalAvalancheVisible((v) => {
          const next = !v;
          if (next) setSlopeVisible(false);
          return next;
        });
      },
    },
    {
      id: "runout",
      label: "Distacchi e scorrimento",
      desc: "Mostra distacchi potenziali e scorrimento (Flow-Py) sull'area visibile della mappa",
      on: runoutLayerVisible,
      toggle: () => setRunoutLayerVisible((v) => !v),
    },
    {
      id: "obs",
      label: "Neve e valanghe osservate",
      desc: "Stazioni nivometriche e valanghe osservate: tocca un simbolo per i dettagli",
      on: observationsVisible,
      toggle: () => setObservationsVisible((v) => !v),
    },
  ];

  const legendContent = (
    <div className="space-y-4">
      <section>
        <h3 className="ui-eyebrow mb-1.5">Pendenza del terreno (DEM Mapterhorn)</h3>
        <div className="flex flex-wrap gap-x-3 gap-y-1.5">
          {SLOPE_LEGEND.filter((item) => item.color !== "transparent").map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5 text-[12px]">
              <span className="inline-block h-3 w-3 rounded-sm border border-black/20" style={{ background: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
      </section>
      <section>
        <h3 className="ui-eyebrow mb-1.5">Altezza neve misurata (stazioni ufficiali)</h3>
        <HsLegend />
        <p className="mt-1.5 text-[12px] text-[color:var(--hmr-muted)]">
          Cerchi: stazioni nivometriche (altezza neve e neve fresca 24 h). Triangoli: valanghe osservate, più chiari se vecchie.
          Tocca un simbolo per storico, bollettini dei giorni scorsi e previsione.
        </p>
      </section>
      <section>
        <h3 className="ui-eyebrow mb-1.5">Bollettino valanghe (EAWS)</h3>
        {avalancheMeta ? (
          <p className="mb-2 text-[12px] text-[color:var(--hmr-muted)]">
            {avalancheMeta.available && avalancheMeta.publicationTime
              ? `Bollettino del ${new Date(avalancheMeta.publicationTime).toLocaleString("it-IT")}${
                  avalancheMeta.validUntil ? ` · valido fino a ${new Date(avalancheMeta.validUntil).toLocaleString("it-IT")}` : ""
                }`
              : (avalancheMeta.message ?? "Fonte AINEVA / avalanche.report")}
          </p>
        ) : null}
        <div className="flex flex-col gap-1">
          {AVALANCHE_LEGEND.map((item) => (
            <span key={item.level} className="inline-flex items-center gap-2 text-[12px]">
              <span className="inline-block h-3 w-6 rounded-sm border border-black/20" style={{ background: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
      </section>
    </div>
  );

  const profileChart = hasProfile ? (
    <ElevationChart
      coords={profileCoords}
      sections={[]}
      checkpoints={[]}
      atKm={null}
      hoverKm={hoverKm}
      onHoverKm={setHoverKm}
      pinAKm={hlRange?.lo ?? null}
      pinBKm={hlRange?.hi ?? null}
      surfaceBands={undefined}
      cloudBands={cloudBands ?? undefined}
    />
  ) : null;

  const header = (
    <div className="flex flex-col gap-1">
      <h1 className="mb-1 hidden text-[15px] font-semibold lg:block">Scialpinismo</h1>
      <div className="flex gap-1.5" role="group" aria-label="Traccia da disegnare">
        {(["ascent", "descent"] as SkiTrackMode[]).map((mode) => {
          const active = trackMode === mode;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={active}
              onClick={() => selectTrackMode(mode)}
              className={`ui-btn !min-h-11 min-w-0 flex-1 !text-[14px] font-semibold ${active ? "!text-white" : "!text-[color:var(--hmr-muted)]"}`}
              style={active ? { background: SKI_TRACK_COLORS[mode], borderColor: SKI_TRACK_COLORS[mode] } : undefined}
            >
              {MODE_LABELS[mode]}
            </button>
          );
        })}
      </div>
      {placingSpotKind ? (
        <>
          <p className="flex min-h-[22px] items-center text-[13px] font-medium text-[color:var(--hmr-accent)]">
            Tocca la mappa per piazzare: {SPOT_LABELS[placingSpotKind]}
          </p>
          <div className="flex gap-1.5">
            <button type="button" className="ui-btn min-w-0 flex-1" onClick={() => setPlacingSpotKind(null)}>
              Annulla
            </button>
          </div>
        </>
      ) : (
        <>
          {hasAnyTrack ? (
            <div className="flex min-h-[22px] items-center justify-between gap-3 text-[13px]">
              <span className="shrink-0 font-medium tabular-nums">
                {lengthKm.toFixed(1)} km · D+ {Math.round(elevGainM)} · D− {Math.round(elevLossM)}
              </span>
              {shortTime ? <span className="min-w-0 truncate text-[12px] text-[color:var(--hmr-muted)]">{shortTime}</span> : null}
            </div>
          ) : (
            <p className="flex min-h-[22px] items-center text-[13px] text-[color:var(--hmr-muted)]">Tocca la mappa per aggiungere le tappe</p>
          )}
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={undoLastWaypoint}
              disabled={activeWaypoints.length === 0}
              className="ui-btn min-w-0 flex-1 !px-2"
              aria-label="Annulla ultima tappa"
            >
              <Icon name="undo" size={16} />
              <span className="truncate">Annulla</span>
            </button>
            <button type="button" onClick={() => setLevelsOpen(true)} className="ui-btn min-w-0 flex-1 !px-2" aria-label={`Livelli mappa, ${levelCount} accesi`}>
              <Icon name="layers" size={16} />
              <span className="truncate">Livelli</span>
              <span className="text-[12px] font-semibold tabular-nums text-[color:var(--hmr-accent)]">{levelCount}</span>
            </button>
            <button
              type="button"
              disabled={saveBusy || !hasCoords}
              onClick={() => void saveRoute()}
              className="ui-btn ui-btn-primary min-w-0 flex-1 !px-2 font-semibold"
            >
              <Icon name="save" size={16} />
              <span className="truncate">{saveBusy ? "Salvo…" : "Salva"}</span>
            </button>
            <button type="button" onClick={() => setMoreOpen(true)} className="ui-btn w-11 shrink-0 !px-0" aria-label="Altre azioni">
              <Icon name="settings" size={18} />
            </button>
          </div>
        </>
      )}
    </div>
  );

  const body = (
    <div className="flex flex-col gap-5 pt-1">
      <section aria-label="Sicurezza e terreno" className="flex flex-col gap-3">
        <h2 className="ui-eyebrow">Sicurezza e terreno</h2>
        {(ascentSteep.length > 0 || descentSteep.length > 0) && (
          <div className="flex items-center gap-2 rounded-lg border border-[color:var(--hmr-warn)]/40 bg-[color:var(--hmr-warn)]/10 p-2.5 text-[13px]">
            <p className="min-w-0 flex-1">
              <span className="font-medium text-[color:var(--hmr-warn)]">Tratti ripidi</span>{" "}
              <span className="text-[color:var(--hmr-muted)]">
                {ascentSteep.length + descentSteep.length} sopra 30° · max{" "}
                {Math.round(Math.max(...ascentSteep.map((x) => x.maxSlope), ...descentSteep.map((x) => x.maxSlope)))}°
              </span>
            </p>
            <InfoButton
              label="Elenco"
              title="Tratti ripidi del terreno"
              subtitle="Pendenza nella direzione di massima pendenza (DEM), non lungo la traccia. Tocca un tratto per vederlo."
            >
              {(
                [
                  ["Salita", ascentSteep],
                  ["Discesa", descentSteep],
                ] as const
              ).map(([leg, list]) =>
                list.length ? (
                  <section key={leg} className="mb-3">
                    <h3 className="ui-eyebrow mb-1.5">{leg}</h3>
                    <ul className="space-y-1">
                      {list.map((x, i) => (
                        <li key={i}>
                          <button
                            type="button"
                            className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-[color:var(--hmr-border)]/60 px-2 py-1.5 text-left"
                            onClick={() => setFlyTo({ lng: x.maxPoint.lng, lat: x.maxPoint.lat, zoom: 16, key: Date.now() })}
                          >
                            <span
                              className="inline-block h-3 w-3 shrink-0 rounded-sm"
                              style={{ background: SLOPE_COLOR_CLASSES[slopeClassIndex(x.maxSlope)].color }}
                            />
                            <span className="min-w-0 flex-1 text-[12.5px]">
                              km {x.kmStart.toFixed(2)}–{x.kmEnd.toFixed(2)} · {Math.round(x.lengthM)} m
                              {x.aspect ? ` · esp. ${ASPECT_IT[x.aspect]}` : ""}
                            </span>
                            <span className="shrink-0 text-[12.5px] font-semibold tabular-nums">{Math.round(x.maxSlope)}°</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null,
              )}
            </InfoButton>
          </div>
        )}

        <V2SkiSafetyCheck
          ascentCoords={ascentCoords}
          descentCoords={descentCoords}
          terrain={terrainInput}
          terrainStatus={terrainStatus}
          date={routeId ? outingDraft.draft.outing_date || null : null}
          startTime={routeId ? outingDraft.draft.start_time || null : null}
          elevGainM={elevGainM}
          elevLossM={elevLossM}
          onHighlightRange={setHlRange}
          onFocusPoint={(lng, lat) => setFlyTo({ lng, lat, zoom: 15, key: Date.now() })}
          onCloudBands={setCloudBands}
        />

        <V2SkiTerrainPanel ascentCoords={ascentCoords} descentCoords={descentCoords} onRiskSegments={setRiskSegments} onTerrain={handleTerrain} onModelImage={setHazardImage} />
      </section>

      {hasProfile ? (
        <section aria-label="Profilo altimetrico" className="lg:hidden">
          <h2 className="ui-eyebrow mb-2">Profilo altimetrico</h2>
          <div className="h-32 overflow-hidden rounded-lg border border-[color:var(--hmr-border)]/70 text-[color:var(--hmr-text)]">{profileChart}</div>
        </section>
      ) : null}

      <section aria-label="Tempi e punti chiave">
        <details className="rounded-lg border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-elev)]/60">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 text-[14px] font-medium">
            <span>Tempi e punti chiave</span>
            <span className="text-[12px] font-normal text-[color:var(--hmr-muted)]">
              {keySpots.length === 0 ? "nessun punto" : keySpots.length === 1 ? "1 punto" : `${keySpots.length} punti`}
            </span>
          </summary>
          <div className="space-y-3 px-3 pb-3 pt-1 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-[12px] text-[color:var(--hmr-muted)]">
                <span>Partenza</span>
                <input
                  type="time"
                  value={planStartTime}
                  onChange={(e) => setPlanStartTime(e.target.value)}
                  className="ui-input !w-auto !px-2"
                />
              </label>
              <select
                aria-label="Velocità ascensionale"
                value={verticalSpeedMh}
                onChange={(e) => setVerticalSpeedMh(Number(e.target.value))}
                className="ui-input !w-auto !px-2"
              >
                <option value={250}>250 m/h</option>
                <option value={300}>300 m/h</option>
                <option value={350}>350 m/h</option>
                <option value={400}>400 m/h</option>
                <option value={500}>500 m/h</option>
              </select>
            </div>
            {timingEstimate ? (
              <p className="text-[12px] text-[color:var(--hmr-muted)]">
                Salita ~{hhmm(timingEstimate.ascentMin)}
                {timingEstimate.summitEta ? ` (vetta ${timingEstimate.summitEta})` : ""}
                {timingEstimate.returnEta ? ` · rientro ${timingEstimate.returnEta}` : ""}
                {timingEstimate.lateWarmingWarning ? (
                  <span className="ml-1 font-semibold text-[color:var(--hmr-warn)]">· attenzione riscaldamento diurno</span>
                ) : null}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["decision", "+ Punto chiave"],
                  ["escape", "+ Via di fuga"],
                  ["hazard", "+ Trappola/Pericolo"],
                ] as const
              ).map(([kind, lbl]) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={placingSpotKind === kind}
                  onClick={() => setPlacingSpotKind((cur) => (cur === kind ? null : kind))}
                  className={`ui-chip !text-[12px] ${placingSpotKind === kind ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
                >
                  {placingSpotKind === kind ? "Tocca mappa…" : lbl}
                </button>
              ))}
            </div>
            {keySpots.length > 0 ? (
              <ul className="space-y-1">
                {keySpots.map((k) => (
                  <li key={k.id} className="flex items-center justify-between gap-1.5 rounded bg-[color:var(--hmr-bg)]/70 px-2 text-[12px]">
                    <button
                      type="button"
                      className="min-h-11 min-w-0 flex-1 truncate text-left"
                      onClick={() => setFlyTo({ lng: k.lng, lat: k.lat, zoom: 15, key: Date.now() })}
                    >
                      <span className="font-medium">{k.label}</span>
                      {k.note ? <span className="text-[color:var(--hmr-muted)]"> · {k.note}</span> : null}
                    </button>
                    <button
                      type="button"
                      aria-label={`Rimuovi ${k.label}`}
                      onClick={() => setKeySpots((prev) => prev.filter((x) => x.id !== k.id))}
                      className="grid min-h-11 min-w-11 place-items-center text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-danger)]"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </details>
      </section>

      <section aria-label="Salvataggio" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="ui-eyebrow">Traccia ({visibility === "public" ? "pubblica" : "privata"})</h2>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[13px] text-[color:var(--hmr-muted)]">
            <input
              type="checkbox"
              className="h-5 w-5 accent-[color:var(--hmr-accent)]"
              checked={visibility === "public"}
              onChange={(e) => setVisibility(e.target.checked ? "public" : "private")}
            />
            Pubblica
          </label>
        </div>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome percorso"
          aria-label="Nome percorso"
          className="ui-input"
        />

        {routeId ? (
          <div className="space-y-2">
            <V2OutingList routeId={routeId} planHref={outingPlanning ? undefined : outingPlanHref("ski", routeId)} />
            {outingPlanning ? (
              <section className="rounded-lg border border-[color:var(--hmr-accent)]/40 p-2.5">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="ui-eyebrow">{outingId ? "Modifica gita" : "Pianifica gita"}</h3>
                  <button type="button" className="min-h-11 px-2 text-[13px] text-[color:var(--hmr-muted)]" onClick={closeOutingPlanner}>
                    Chiudi
                  </button>
                </div>
                <V2OutingPlanPanel
                  api={outingDraft}
                  hasRoute={!!skiAllCoords && skiAllCoords.length >= 2}
                  profile={profileCoords.length >= 2 ? profileCoords : null}
                  activity="ski"
                  onFocusStop={(lng, lat) => setFlyTo({ lng, lat, zoom: 15, key: Date.now() })}
                />
                <button
                  type="button"
                  disabled={outingDraft.saving}
                  onClick={() => void saveOuting()}
                  className="ui-btn ui-btn-primary mt-3 w-full"
                >
                  {outingDraft.saving ? "Salvo…" : "Salva gita"}
                </button>
              </section>
            ) : null}
          </div>
        ) : (
          <p className="text-[12px] text-[color:var(--hmr-muted)]">
            Salva la traccia: poi potrai pianificare una o più gite su questo percorso (data, compagni, rifugi, soste).
          </p>
        )}

        {hasProfile ? (
          <details className="rounded-lg border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-elev)]">
            <summary className="flex min-h-11 cursor-pointer items-center px-3 text-[13px] font-medium">
              Meteo di precisione (temperatura, umidità, percepita)
            </summary>
            <div className="px-3 pb-3">
              <V2PrecisionForecast
                activity="ski"
                date={routeId ? outingDraft.draft.outing_date || null : null}
                startTime={routeId ? outingDraft.draft.start_time || null : null}
                profile={profileCoords}
                overnights={routeId ? outingOvernights : undefined}
              />
            </div>
          </details>
        ) : null}

        <button
          type="button"
          disabled={saveBusy || !hasCoords}
          onClick={() => void saveRoute()}
          className="ui-btn ui-btn-primary w-full"
        >
          {saveBusy ? "Salvo…" : routeId ? "Salva come nuovo percorso" : "Salva percorso"}
        </button>
      </section>
    </div>
  );

  /** Pannelli che coprono la mappa: la camera centra nell'area libera. */
  const viewPadding =
    sheetH > 0 ? { bottom: sheetH } : { left: DESKTOP_PANEL_W, bottom: hasProfile ? DESKTOP_PROFILE_H : 0 };
  /** Zona mappa libera da pannello/profilo: lì vivono banner e card (stessa logica di RouteBuilder). */
  const overlayZoneStyle: React.CSSProperties = {
    bottom: sheetH > 0 ? sheetH : hasProfile ? DESKTOP_PROFILE_H : 0,
  };

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden" style={{ ["--v2-sheet-b" as string]: `${sheetH}px` }}>
      <div className="absolute inset-0">
        <V2PlanMap
          waypoints={mapWaypoints}
          routeCoords={null}
          routeColoredSegments={riskSegments ?? routeColoredSegments}
          routeMarkersGeoJson={routeMarkersGeoJson}
          pois={[]}
          onMapInteraction={onMapInteraction}
          showWaypoints={hasManualWaypoints}
          flyTo={flyTo}
          initialCenter={DEFAULT_MAP_VIEW_CENTER}
          viewPadding={viewPadding}
          placeSearch
          slopeVisible={slopeVisible}
          slopeOpacity={SKI_SLOPE_DEFAULT_OPACITY}
          sportOverlays={{ ...panelOverlays, aspect: aspectVisible, cliffs: cliffsVisible }}
          onSportOverlaysChange={(next) => {
            setAspectVisible(!!next.aspect);
            setCliffsVisible(!!next.cliffs);
            setPanelOverlays(next);
          }}
          avalancheGeoJson={avalancheGeoJson}
          avalancheVisible={avalancheVisible}
          avalancheOpacity={SKI_AVALANCHE_DEFAULT_OPACITY}
          criticalAvalancheVisible={criticalAvalancheVisible}
          criticalAvalancheRules={activeCriticalRegion?.rules ?? null}
          criticalAvalancheLabel={activeCriticalRegion?.label ?? null}
          onViewportChange={(b, meta) => {
            setMapFocus({ lng: (b.west + b.east) / 2, lat: (b.south + b.north) / 2 });
            setMapViewport({ west: b.west, south: b.south, east: b.east, north: b.north, zoom: meta?.zoom ?? 0 });
          }}
          hazardImage={runoutLayerVisible ? (viewportHazardImage ?? hazardImage) : hazardImage}
          observationsVisible={observationsVisible}
          allow3d={true}
          mapSport="ski"
          outingStopsGeoJson={outingPlanning ? outingDraft.stopsGeoJson : null}
        />
      </div>

      <MapPanel header={header} snap={snap} onSnapChange={setSnap} peekHeight={PEEK_HEIGHT} onMobileHeight={setSheetH}>
        {body}
      </MapPanel>

      {/* Profilo altimetrico agganciato in basso (desktop); su mobile sta nel corpo del foglio. */}
      {hasProfile ? (
        <div
          className="absolute bottom-0 right-0 z-20 hidden border-t border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] p-2 text-[color:var(--hmr-text)] lg:block"
          style={{ left: DESKTOP_PANEL_W, height: DESKTOP_PROFILE_H }}
        >
          {profileChart}
        </div>
      ) : null}

      {/* Zona overlay: area di mappa libera (sopra il foglio mobile / a destra del pannello desktop). */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-40 lg:left-[384px]" style={overlayZoneStyle}>
        <div className="absolute inset-x-2 bottom-2 top-16 flex flex-col justify-end gap-2 sm:bottom-3 sm:items-start">
          {err ? (
            <p role="alert" className="ui-glass pointer-events-auto w-full max-w-[420px] shrink-0 rounded-lg !border-[color:var(--hmr-danger)]/60 px-3 py-2 text-[13px] font-medium text-[color:var(--hmr-danger)]">
              {err}
            </p>
          ) : null}
          {runoutLayerVisible ? (
            <div className="ui-glass pointer-events-none max-w-[260px] shrink-0 rounded-lg px-2.5 py-1.5 text-[12px]">
              {viewportHazardStatus === "zoom_in" ? (
                <p className="text-[color:var(--hmr-warn)]">Avvicina lo zoom (z ≥ 13) per calcolare distacchi e scorrimento</p>
              ) : viewportHazardStatus === "loading" ? (
                <p className="text-[color:var(--hmr-muted)]">Calcolo distacchi e scorrimento…</p>
              ) : (
                <div className="space-y-0.5">
                  <p className="font-semibold">Distacchi e scorrimento (Flow-Py)</p>
                  <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-[color:var(--hmr-muted)]">
                    <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#1e40af]" />&gt;30 kPa</span>
                    <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#0ea5e9]" />Flusso</span>
                    <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#38bdf8]/70" />Conoide</span>
                  </p>
                </div>
              )}
            </div>
          ) : null}
          {outingPlanning && outingPoint ? (
            <div className="ui-glass v2-anim-in pointer-events-auto w-full max-w-[380px] shrink-0 rounded-lg p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold">Punto della gita</p>
                  <p className="truncate text-[12px] text-[color:var(--hmr-muted)]">
                    {outingPoint.lat.toFixed(5)}, {outingPoint.lng.toFixed(5)} · la traccia non cambia
                  </p>
                </div>
                <button type="button" onClick={() => setOutingPoint(null)} className="ui-icon-btn shrink-0" aria-label="Annulla">
                  <Icon name="x" size={16} />
                </button>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className="ui-btn ui-btn-sm ui-btn-primary"
                  onClick={() => {
                    outingDraft.addStop({ kind: "other", name: "", lng: outingPoint.lng, lat: outingPoint.lat });
                    setOutingPoint(null);
                  }}
                >
                  Sosta
                </button>
                <button
                  type="button"
                  className="ui-btn ui-btn-sm"
                  onClick={() => {
                    outingDraft.addStop({ kind: "bivouac", name: "", lng: outingPoint.lng, lat: outingPoint.lat, overnight: true });
                    setOutingPoint(null);
                  }}
                >
                  Pernotto
                </button>
              </div>
            </div>
          ) : null}
          {showTrackBanner ? (
            <div className="pointer-events-none min-h-0 w-full max-w-[420px] overflow-y-auto overscroll-contain">
              <V2SkiRouteBanner
                name={name || "Percorso scialpinismo"}
                lengthKm={lengthKm}
                elevGainM={elevGainM}
                elevLossM={elevLossM}
                owner={loadedMeta?.owner}
                source={loadedMeta?.source}
                sourceUrl={loadedMeta?.source_url}
                license={loadedMeta?.license}
                facts={loadedMeta?.facts}
                avalancheNote={avalancheCheckUrl ? avalancheNote : null}
                start={profileCoords.length ? { lng: profileCoords[0][0], lat: profileCoords[0][1], ele: profileCoords[0][2] } : null}
              />
            </div>
          ) : null}
        </div>
      </div>

      <input
        ref={gpxInputRef}
        type="file"
        accept=".gpx,application/gpx+xml,application/xml,text/xml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportGpx(f);
          e.currentTarget.value = "";
        }}
      />

      <InfoSheet
        open={levelsOpen}
        onClose={() => setLevelsOpen(false)}
        title="Livelli mappa"
        subtitle={`${levelCount} ${levelCount === 1 ? "acceso" : "accesi"} su ${layerRows.length}`}
      >
        <ul className="-mx-1 divide-y divide-[color:var(--hmr-border)]/50">
          {layerRows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                role="switch"
                aria-checked={row.on}
                onClick={row.toggle}
                className="flex min-h-14 w-full items-center gap-3 px-1 py-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium">{row.label}</span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-[color:var(--hmr-muted)]">{row.desc}</span>
                </span>
                <span
                  aria-hidden
                  className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors ${
                    row.on ? "border-[color:var(--hmr-accent)] bg-[color:var(--hmr-accent)]" : "border-[color:var(--hmr-border)] bg-[color:var(--hmr-elev)]"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left] ${row.on ? "left-[1.625rem]" : "left-0.5"}`}
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-3 border-t border-[color:var(--hmr-border)]/60 pt-3">
          <InfoButton label="Legenda" title="Legenda dei livelli" icon="info" className="ui-btn w-full">
            {legendContent}
          </InfoButton>
        </div>
      </InfoSheet>

      <InfoSheet open={moreOpen} onClose={closeMore} title="Altre azioni" subtitle="Scialpinismo">
        <div className="-mx-1 flex flex-col">
          <button
            type="button"
            className={moreRow}
            onClick={() => {
              closeMore();
              gpxInputRef.current?.click();
            }}
          >
            <Icon name="download" size={18} className="rotate-180" />
            Importa GPX
          </button>
          <button
            type="button"
            className={`${moreRow} disabled:opacity-40`}
            disabled={!hasCoords}
            onClick={() => {
              closeMore();
              handleExportGpx();
            }}
          >
            <Icon name="download" size={18} />
            Esporta GPX
          </button>
          <InfoButton label="Come si usa" title="Come tracciare la gita" icon="info" className={moreRow}>
            <div className="space-y-2 text-[13px] leading-snug">
              <p>
                Clicca sulla mappa per aggiungere tappe, punto a punto: salita e discesa sono tracce separate (max{" "}
                {SKI_MAX_WAYPOINT_GAP_KM * 1000} m tra due punti).
              </p>
              <p>La discesa parte automaticamente dall&apos;ultimo punto di salita.</p>
              <p>
                La traccia non segue i sentieri: le tappe sono unite in linea retta (un punto ogni {SKI_DENSIFY_STEP_M} m). La pendenza è
                quella del terreno nella direzione di massima pendenza (linea di caduta), calcolata dal DEM ogni 5 m lungo la traccia e
                nei 10 m ai lati: un traverso su un pendio di 38° risulta 38° anche se la traccia sale piano. Colori: giallo da 30°,
                arancio da 35°, rosso da 40°, viola da 45°.
              </p>
              <p>Su una traccia caricata, un nuovo punto la estende senza cancellarla. In pianificazione gita il tocco aggiunge una sosta.</p>
            </div>
          </InfoButton>
          <Link href="/v2/scialpinismo/esplora" className={moreRow} onClick={closeMore}>
            <Icon name="map" size={18} />
            Esplora mappa
          </Link>
          <Link href={outingNewHref("ski")} className={`${moreRow} text-[color:var(--hmr-accent)]`} onClick={closeMore}>
            <Icon name="plus" size={18} />
            + Gita (GPX)
          </Link>
          <div className="my-2 border-t border-[color:var(--hmr-border)]/60 pt-3">
            <p className="ui-eyebrow mb-2 px-1">Sport</p>
            <V2SportChips value="ski" onChange={(a) => router.push(`/v2/plan?activity=${encodeURIComponent(a)}`)} />
          </div>
          <button
            type="button"
            className={`${moreRow} border-t border-[color:var(--hmr-border)]/60 text-[color:var(--hmr-danger)] disabled:opacity-40`}
            disabled={!hasAnyTrack}
            onClick={() => {
              closeMore();
              clearAll();
            }}
          >
            <Icon name="trash" size={18} />
            Pulisci tutto
          </button>
        </div>
      </InfoSheet>
    </div>
  );
}
