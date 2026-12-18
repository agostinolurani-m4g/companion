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
import type { MapOverlayId } from "@/lib/sports";
import type { TerrainInput } from "@/lib/ski-safety";
import V2OutingList, { outingHref } from "@/components/v2/V2OutingList";
import V2OutingPlanPanel from "@/components/v2/V2OutingPlanPanel";
import { useOutingDraft } from "@/lib/use-outing-draft";
import { outingNewHref, outingPlanHref } from "@/lib/sports";
import V2PrecisionForecast from "@/components/v2/V2PrecisionForecast";
import V2SportChips from "@/components/v2/V2SportChips";
import V2SkiRouteBanner from "@/components/v2/V2SkiRouteBanner";
import { InfoButton } from "@/components/v2/ui/InfoSheet";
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
  const activeCriticalRegion = useMemo(() => {
    const features = avalancheGeoJson?.features ?? [];
    if (features.length === 0) return null;
    const refPt: [number, number] = ascentCoords?.[0] ?? descentCoords?.[0] ?? [mapFocus.lng, mapFocus.lat];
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
      if (f.geometry && (f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon") && pointInGeometry(refPt[0], refPt[1], f.geometry)) {
        return { rules: props.criticalRulesParam, label };
      }
    }
    return fallback;
  }, [avalancheGeoJson, ascentCoords, descentCoords, mapFocus]);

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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="hmr-panel z-10 flex max-h-[50vh] shrink-0 flex-col gap-3 overflow-y-auto border-b border-[color:var(--hmr-border)]/60 p-3 lg:max-h-none lg:w-80 lg:border-b-0 lg:border-r">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-wide text-[color:var(--hmr-faint)]">Pianifica · traccia</p>
            <h1 className="text-base font-semibold">Scialpinismo</h1>
            <V2SportChips
              value="ski"
              onChange={(a) => router.push(`/v2/plan?activity=${encodeURIComponent(a)}`)}
              className="mt-2"
            />
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <InfoButton label="Come si usa" title="Come tracciare la gita" icon="info">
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
              <Link
                href="/v2/scialpinismo/esplora"
                className="ui-chip !text-[12px]"
              >
                Esplora mappa
              </Link>
              <Link
                href={outingNewHref("ski")}
                className="ui-chip !text-[12px] !border-[color:var(--hmr-accent)]/50 !text-[color:var(--hmr-accent)]"
              >
                + Gita (GPX)
              </Link>
            </div>
          </div>

          <div className="flex gap-1">
            {(["ascent", "descent"] as SkiTrackMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => selectTrackMode(mode)}
                className={
                  trackMode === mode
                    ? "flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-white"
                    : "flex-1 rounded-lg border border-[color:var(--hmr-border)] px-2.5 py-1.5 text-xs text-[color:var(--hmr-muted)]"
                }
                style={
                  trackMode === mode
                    ? { background: SKI_TRACK_COLORS[mode] }
                    : undefined
                }
              >
                {MODE_LABELS[mode]}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-4 gap-2 text-center text-xs">
            <div className="rounded-lg bg-[color:var(--hmr-elev)] p-2">
              <div className="text-[9px] uppercase text-[color:var(--hmr-faint)]">Km</div>
              <div className="font-medium">{lengthKm.toFixed(1)}</div>
            </div>
            <div className="rounded-lg bg-[color:var(--hmr-elev)] p-2">
              <div className="text-[9px] uppercase text-[color:var(--hmr-faint)]">D+</div>
              <div className="font-medium">{Math.round(elevGainM)}</div>
            </div>
            <div className="rounded-lg bg-[color:var(--hmr-elev)] p-2">
              <div className="text-[9px] uppercase text-[color:var(--hmr-faint)]">D-</div>
              <div className="font-medium">{Math.round(elevLossM)}</div>
            </div>
            <div className="rounded-lg bg-[color:var(--hmr-elev)] p-2">
              <div className="text-[9px] uppercase text-[color:var(--hmr-faint)]">Attiva</div>
              <div className="font-medium">{activeWaypoints.length}</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={undoLastWaypoint}
              disabled={activeWaypoints.length === 0}
              className="rounded-lg border border-[color:var(--hmr-border)] px-3 py-1.5 text-xs disabled:opacity-40"
            >
              Annulla ultima tappa
            </button>
            <button
              type="button"
              onClick={clearAll}
              disabled={
                ascentWaypoints.length === 0 &&
                descentWaypoints.length === 0 &&
                !ascentCoords?.length &&
                !descentCoords?.length
              }
              className="rounded-lg border border-[color:var(--hmr-danger)]/40 px-3 py-1.5 text-xs text-[color:var(--hmr-danger)] disabled:opacity-40"
            >
              Pulisci tutto
            </button>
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
            <button
              type="button"
              onClick={() => gpxInputRef.current?.click()}
              className="rounded-lg border border-[color:var(--hmr-border)] px-2.5 py-1.5 text-xs"
            >
              Importa GPX
            </button>
            <button
              type="button"
              onClick={handleExportGpx}
              disabled={!ascentCoords?.length && !descentCoords?.length}
              className="rounded-lg border border-[color:var(--hmr-border)] px-2.5 py-1.5 text-xs disabled:opacity-40"
            >
              Esporta GPX
            </button>
          </div>

          <section className="space-y-2 rounded-lg border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-elev)]/60 p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[color:var(--hmr-faint)]">
                Passo &amp; 3×3 (Key Spots)
              </span>
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-1 text-[11px] text-[color:var(--hmr-muted)]">
                  <span>Partenza</span>
                  <input
                    type="time"
                    value={planStartTime}
                    onChange={(e) => setPlanStartTime(e.target.value)}
                    className="rounded border border-[color:var(--hmr-border)] bg-[color:var(--hmr-bg)] px-1 py-0.5 text-[11px]"
                  />
                </label>
                <select
                  aria-label="Velocità ascensionale"
                  value={verticalSpeedMh}
                  onChange={(e) => setVerticalSpeedMh(Number(e.target.value))}
                  className="rounded border border-[color:var(--hmr-border)] bg-[color:var(--hmr-bg)] px-1 py-0.5 text-[11px]"
                >
                  <option value={250}>250 m/h</option>
                  <option value={300}>300 m/h</option>
                  <option value={350}>350 m/h</option>
                  <option value={400}>400 m/h</option>
                  <option value={500}>500 m/h</option>
                </select>
              </div>
            </div>
            {timingEstimate ? (
              <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
                Salita ~{Math.floor(timingEstimate.ascentMin / 60)}h{String(timingEstimate.ascentMin % 60).padStart(2, "0")}
                {timingEstimate.summitEta ? ` (vetta ${timingEstimate.summitEta})` : ""}
                {timingEstimate.returnEta ? ` · rientro ${timingEstimate.returnEta}` : ""}
                {timingEstimate.lateWarmingWarning ? (
                  <span className="ml-1 font-semibold text-[color:var(--hmr-warn)]">· attenzione riscaldamento diurno</span>
                ) : null}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-1.5">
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
                  onClick={() => setPlacingSpotKind((cur) => (cur === kind ? null : kind))}
                  className={`ui-chip !text-[11px] ${placingSpotKind === kind ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
                >
                  {placingSpotKind === kind ? "Tocca mappa…" : lbl}
                </button>
              ))}
            </div>
            {keySpots.length > 0 ? (
              <ul className="space-y-1">
                {keySpots.map((k) => (
                  <li key={k.id} className="flex items-center justify-between gap-1.5 rounded bg-[color:var(--hmr-bg)]/70 px-2 py-1 text-[11px]">
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left"
                      onClick={() => setFlyTo({ lng: k.lng, lat: k.lat, zoom: 15, key: Date.now() })}
                    >
                      <span className="font-medium">{k.label}</span>
                      {k.note ? <span className="text-[color:var(--hmr-muted)]"> · {k.note}</span> : null}
                    </button>
                    <button
                      type="button"
                      aria-label={`Rimuovi ${k.label}`}
                      onClick={() => setKeySpots((prev) => prev.filter((x) => x.id !== k.id))}
                      className="text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-danger)]"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Livelli mappa">
            <button
              type="button"
              aria-pressed={slopeVisible}
              onClick={() => {
                setSlopeVisible((v) => {
                  const next = !v;
                  if (next) setCriticalAvalancheVisible(false);
                  return next;
                });
              }}
              className={`ui-chip !text-[12px] ${slopeVisible ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
            >
              Pendenza
            </button>
            <button
              type="button"
              aria-pressed={aspectVisible}
              onClick={() => setAspectVisible((v) => !v)}
              className={`ui-chip !text-[12px] ${aspectVisible ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
            >
              Esposizione
            </button>
            <button
              type="button"
              aria-pressed={cliffsVisible}
              onClick={() => setCliffsVisible((v) => !v)}
              className={`ui-chip !text-[12px] ${cliffsVisible ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
            >
              Dirupi &gt;50°
            </button>
            <button
              type="button"
              aria-pressed={avalancheVisible}
              onClick={() => setAvalancheVisible((v) => !v)}
              className={`ui-chip !text-[12px] ${avalancheVisible ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
            >
              Valanghe
            </button>
            <button
              type="button"
              aria-pressed={criticalAvalancheVisible}
              onClick={() => {
                setCriticalAvalancheVisible((v) => {
                  const next = !v;
                  if (next) setSlopeVisible(false);
                  return next;
                });
              }}
              title={activeCriticalRegion?.label ?? "Evidenzia solo pendii ≥30° in esposizione e quota critiche del bollettino EAWS"}
              className={`ui-chip !text-[12px] ${criticalAvalancheVisible ? "!border-[#dc2626] !text-[#dc2626]" : ""}`}
            >
              Zone critiche oggi
            </button>
            <button
              type="button"
              aria-pressed={runoutLayerVisible}
              onClick={() => setRunoutLayerVisible((v) => !v)}
              title="Mostra distacchi potenziali e scorrimento (Flow-Py) sull'area visibile della mappa"
              className={`ui-chip !text-[12px] ${runoutLayerVisible ? "!border-[#0ea5e9] !text-[#0ea5e9]" : ""}`}
            >
              Distacchi e scorrimento
            </button>
            <button
              type="button"
              aria-pressed={observationsVisible}
              onClick={() => setObservationsVisible((v) => !v)}
              className={`ui-chip !text-[12px] ${observationsVisible ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
            >
              Neve e valanghe osservate
            </button>
            <InfoButton label="Legenda" title="Legenda dei livelli" icon="info">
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
            </InfoButton>
          </div>

          {(ascentSteep.length > 0 || descentSteep.length > 0) && (
            <section className="flex items-center gap-2 rounded-lg border border-[color:var(--hmr-warn)]/40 bg-[color:var(--hmr-warn)]/10 p-2.5 text-xs">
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
                              className="flex w-full items-center gap-2 rounded-lg border border-[color:var(--hmr-border)]/60 px-2 py-1.5 text-left"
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
            </section>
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

          <div className="mt-auto space-y-2 border-t border-[color:var(--hmr-border)]/60 pt-3">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-medium uppercase tracking-wide text-[color:var(--hmr-faint)]">
                Traccia ({visibility === "public" ? "pubblica" : "privata"})
              </p>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[color:var(--hmr-muted)]">
                <input
                  type="checkbox"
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
              className="w-full rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-bg)] px-3 py-2 text-sm"
            />

            {routeId ? (
              <div className="space-y-2">
                <V2OutingList routeId={routeId} planHref={outingPlanning ? undefined : outingPlanHref("ski", routeId)} />
                {outingPlanning ? (
                  <section className="rounded-lg border border-[color:var(--hmr-accent)]/40 p-2.5">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-[10px] font-medium uppercase tracking-wide text-[color:var(--hmr-faint)]">
                        {outingId ? "Modifica gita" : "Pianifica gita"}
                      </p>
                      <button type="button" className="text-[11px] text-[color:var(--hmr-muted)]" onClick={closeOutingPlanner}>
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
                      className="mt-3 w-full rounded-lg bg-[color:var(--hmr-accent)] px-3 py-2 text-sm font-medium text-[color:var(--hmr-bg)] disabled:opacity-50"
                    >
                      {outingDraft.saving ? "Salvo…" : "Salva gita"}
                    </button>
                  </section>
                ) : null}
              </div>
            ) : (
              <p className="text-[11px] text-[color:var(--hmr-muted)]">
                Salva la traccia: poi potrai pianificare una o più gite su questo percorso (data, compagni, rifugi, soste).
              </p>
            )}

            {profileCoords.length >= 2 ? (
              <details className="rounded-lg border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-elev)] p-2.5">
                <summary className="cursor-pointer text-[10px] font-medium uppercase tracking-wide text-[color:var(--hmr-faint)]">
                  Meteo di precisione (temperatura, umidità, percepita)
                </summary>
                <div className="mt-2">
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
              disabled={saveBusy || (!ascentCoords?.length && !descentCoords?.length)}
              onClick={() => void saveRoute()}
              className="w-full rounded-lg bg-[color:var(--hmr-accent)] px-3 py-2 text-sm font-medium text-[color:var(--hmr-bg)] disabled:opacity-50"
            >
              {saveBusy ? "Salvo…" : routeId ? "Salva come nuovo percorso" : "Salva percorso"}
            </button>
          </div>

          {err ? <p className="text-xs text-[color:var(--hmr-danger)]">{err}</p> : null}
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="relative min-h-[45vh] flex-1 lg:min-h-0">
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
            {outingPlanning && outingPoint ? (
              <div className="absolute inset-x-2 bottom-2 flex justify-center">
                <div className="ui-glass v2-anim-in pointer-events-auto w-full max-w-[380px] rounded-lg p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-bold">Punto della gita</p>
                      <p className="truncate text-[11.5px] text-[color:var(--hmr-muted)]">
                        {outingPoint.lat.toFixed(5)}, {outingPoint.lng.toFixed(5)} · la traccia non cambia
                      </p>
                    </div>
                    <button type="button" onClick={() => setOutingPoint(null)} className="ui-icon-btn !h-9 !w-9 shrink-0" aria-label="Annulla">
                      ×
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
              </div>
            ) : null}
            {runoutLayerVisible ? (
              <div className="ui-glass pointer-events-none absolute left-2.5 top-14 z-20 max-w-[260px] rounded-lg px-2.5 py-1.5 text-[11px]">
                {viewportHazardStatus === "zoom_in" ? (
                  <p className="text-[color:var(--hmr-warn)]">Avvicina lo zoom (z ≥ 13) per calcolare distacchi e scorrimento</p>
                ) : viewportHazardStatus === "loading" ? (
                  <p className="text-[color:var(--hmr-muted)]">Calcolo distacchi e scorrimento…</p>
                ) : (
                  <div className="space-y-0.5 text-[10.5px]">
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
            {showTrackBanner ? (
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
            ) : null}
          </div>
          {profileCoords.length >= 2 ? (
            <div className="shrink-0 border-t border-[color:var(--hmr-border)]/60 bg-[color:var(--hmr-surface)] p-2 text-[color:var(--hmr-text)]">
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
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
