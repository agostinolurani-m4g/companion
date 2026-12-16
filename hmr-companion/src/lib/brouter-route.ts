/**
 * Motore routing BRouter per bikepacking / bici carica (18–25 kg):
 * penalizza naturalmente singletrack tecnici (mtb:scale >= S2), scalini e sterrate
 * estreme (tracktype grade4/5 ripide), evitando tratti inutili di hike-a-bike.
 *
 * Converte la tabella `messages` di BRouter nel formato `RouteTech` standard dell'app
 * così breakdown fondi, Hike-a-Bike e scala S0–S5 funzionano senza differenze.
 */
import type { UserRouteActivity } from "@/lib/sports";
import { lineLengthKm } from "@/lib/osrm-route";
import {
  SURFACE_COLORS,
  WAY_CATEGORY_COLORS,
  wayCategoryOf,
  type RouteColoredSegment,
  type RouteTech,
  type RouteTechSegment,
  type WayCategory,
} from "@/lib/ors-route-tech";
import type { SurfaceKmSpan, TrackSurfaceKind } from "@/lib/surface-osm";

const DEFAULT_BROUTER_URL = "https://brouter.de/brouter";

export type BrouterProfile = "trekking" | "trekking-ignore-cr" | "mtb" | "fastbike-lowtraffic";

/** Profilo BRouter ottimizzato per bici carica vs gravel/MTB. */
export function brouterProfileForActivity(activity: UserRouteActivity, loadedBike: boolean): BrouterProfile {
  if (activity === "bikepacking" || loadedBike) return "trekking";
  if (activity === "mtb") return "mtb";
  if (activity === "gravel") return "trekking";
  return "fastbike-lowtraffic";
}

export function buildBrouterUrl(
  coordinates: [number, number][],
  profile: BrouterProfile,
  baseUrl = process.env.HMR_BROUTER_URL?.trim() || DEFAULT_BROUTER_URL,
): string {
  const lonlats = coordinates.map(([lng, lat]) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join("|");
  const cleanBase = baseUrl.replace(/\/$/, "");
  const qs = new URLSearchParams({
    lonlats,
    profile,
    alternativeidx: "0",
    format: "geojson",
  });
  return `${cleanBase}?${qs.toString()}`;
}

/** Parsing dei tag OSM da una riga `WayTags` di BRouter (es. `highway=track surface=gravel tracktype=grade2 mtb:scale=1`). */
export function parseBrouterWayTags(raw: string): {
  surface: TrackSurfaceKind;
  waytype: string;
  difficulty: string;
} {
  const tags: Record<string, string> = {};
  for (const tok of raw.split(/\s+/)) {
    const eq = tok.indexOf("=");
    if (eq > 0) tags[tok.slice(0, eq).toLowerCase()] = tok.slice(eq + 1).toLowerCase();
  }
  const hw = tags.highway ?? "";
  const surf = tags.surface ?? "";
  const tt = tags.tracktype ?? "";

  let waytype = "unknown";
  if (hw === "steps") waytype = "steps";
  else if (hw === "cycleway") waytype = "cycleway";
  else if (hw === "path" || hw === "bridleway") waytype = "path";
  else if (hw === "footway") waytype = "footway";
  else if (hw === "track") waytype = "track";
  else if (hw === "primary" || hw === "secondary" || hw === "trunk") waytype = "state_road";
  else if (hw === "tertiary" || hw === "unclassified" || hw === "residential" || hw === "service") waytype = "road";

  let surface: TrackSurfaceKind = "unknown";
  if (["asphalt", "paved", "concrete", "paving_stones"].includes(surf)) surface = "asphalt";
  else if (["gravel", "fine_gravel", "compacted", "dirt", "unpaved", "ground", "pebblestone"].includes(surf)) surface = "gravel";
  else if (["rock", "sand", "mud", "grass", "wood"].includes(surf)) surface = "single";
  else if (waytype === "path" || waytype === "footway" || waytype === "steps") surface = "single";
  else if (waytype === "track") surface = tt === "grade1" ? "asphalt" : "gravel";
  else if (waytype === "road" || waytype === "state_road" || waytype === "cycleway") surface = "asphalt";

  let difficulty = "";
  const mtbScale = tags["mtb:scale"] ?? "";
  const sac = tags.sac_scale ?? "";
  if (/^[0-5]/.test(mtbScale)) {
    difficulty = `S${mtbScale[0]}`;
  } else if (sac) {
    if (sac.includes("difficult_alpine")) difficulty = "T6";
    else if (sac.includes("demanding_alpine")) difficulty = "T5";
    else if (sac.includes("alpine")) difficulty = "T4";
    else if (sac.includes("demanding_mountain")) difficulty = "T3";
    else if (sac.includes("mountain")) difficulty = "T2";
    else if (sac.includes("hiking")) difficulty = "T1";
  }

  return { surface, waytype, difficulty };
}

type BrouterGeoJson = {
  type: "FeatureCollection";
  features?: Array<{
    type: "Feature";
    geometry?: { type: string; coordinates?: number[][] };
    properties?: {
      "track-length"?: string;
      messages?: string[][];
    };
  }>;
};

/** Converte la risposta GeoJSON di BRouter in geometria + RouteTech compatibile con HMR Companion. */
export function parseBrouterGeoJson(data: BrouterGeoJson): {
  feature: GeoJSON.Feature<GeoJSON.LineString>;
  length_km: number;
  tech: RouteTech;
} | null {
  const f = data?.features?.[0];
  const rawCoords = f?.geometry?.type === "LineString" ? f.geometry.coordinates : null;
  if (!rawCoords || rawCoords.length < 2) return null;

  const coords: [number, number][] = rawCoords
    .filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
    .map((c) => [c[0]!, c[1]!]);
  if (coords.length < 2) return null;

  const totalKm = lineLengthKm(coords);
  const msgs = f?.properties?.messages ?? [];
  const header = msgs[0] ?? [];
  const distIdx = header.indexOf("Distance");
  const tagsIdx = header.indexOf("WayTags");

  const segments: RouteTechSegment[] = [];
  const surfaceSpans: SurfaceKmSpan[] = [];
  const surfKm: Record<TrackSurfaceKind, number> = { asphalt: 0, gravel: 0, single: 0, unknown: 0 };
  const catKm: Partial<Record<WayCategory, number>> = {};

  let cursorKm = 0;
  let maxDiff: string | null = null;
  let maxDiffRank = 0;

  for (let i = 1; i < msgs.length; i++) {
    const row = msgs[i];
    if (!row) continue;
    const distM = distIdx >= 0 ? Number(row[distIdx]) : 0;
    if (!(distM > 0)) continue;
    const dKm = distM / 1000;
    const tagsStr = tagsIdx >= 0 ? String(row[tagsIdx] ?? "") : "";
    const parsed = parseBrouterWayTags(tagsStr);
    const fromKm = cursorKm;
    const toKm = cursorKm + dKm;
    cursorKm = toKm;

    segments.push({
      fromKm,
      toKm,
      surface: parsed.surface,
      waytype: parsed.waytype,
      steepness: "",
      difficulty: parsed.difficulty,
    });
    surfaceSpans.push({ km_start: fromKm, km_end: toKm, surface: parsed.surface });
    surfKm[parsed.surface] += dKm;
    const cat = wayCategoryOf(parsed.waytype);
    catKm[cat] = (catKm[cat] ?? 0) + dKm;

    const dm = /^[ST](\d)$/.exec(parsed.difficulty);
    if (dm && Number(dm[1]) > maxDiffRank) {
      maxDiffRank = Number(dm[1]);
      maxDiff = parsed.difficulty;
    }
  }

  // Costruisci colored_segments allineando i vertici ai km cumulativi
  const colored: RouteColoredSegment[] = [];
  const catColored: RouteColoredSegment[] = [];
  const cum: number[] = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1]! + lineLengthKm([coords[i - 1]!, coords[i]!]));

  if (segments.length > 0) {
    let segIdx = 0;
    let curSurf: TrackSurfaceKind | null = null;
    let curCat: WayCategory | null = null;
    let surfStart = 0;
    let catStart = 0;

    for (let i = 0; i < coords.length - 1; i++) {
      const mid = (cum[i]! + cum[i + 1]!) / 2;
      while (segIdx < segments.length - 1 && segments[segIdx]!.toKm < mid) segIdx++;
      const s = segments[segIdx]!;
      const cat = wayCategoryOf(s.waytype);

      if (curSurf !== null && curSurf !== s.surface) {
        colored.push({ coordinates: coords.slice(surfStart, i + 1), color: SURFACE_COLORS[curSurf], surface: curSurf });
        surfStart = i;
      }
      curSurf = s.surface;

      if (curCat !== null && curCat !== cat) {
        catColored.push({ coordinates: coords.slice(catStart, i + 1), color: WAY_CATEGORY_COLORS[curCat], surface: s.surface, category: curCat });
        catStart = i;
      }
      curCat = cat;
    }
    if (curSurf !== null) colored.push({ coordinates: coords.slice(surfStart), color: SURFACE_COLORS[curSurf], surface: curSurf });
    if (curCat !== null) {
      catColored.push({
        coordinates: coords.slice(catStart),
        color: WAY_CATEGORY_COLORS[curCat],
        surface: curSurf ?? "unknown",
        category: curCat,
      });
    }
  } else {
    colored.push({ coordinates: coords, color: SURFACE_COLORS.unknown, surface: "unknown" });
  }

  const mergedBands: SurfaceKmSpan[] = [];
  for (const sp of surfaceSpans) {
    const prev = mergedBands[mergedBands.length - 1];
    if (prev && prev.surface === sp.surface) prev.km_end = sp.km_end;
    else mergedBands.push({ ...sp });
  }

  const tot = Math.max(1e-6, surfKm.asphalt + surfKm.gravel + surfKm.single + surfKm.unknown);
  const tech: RouteTech = {
    segments,
    summary: {
      surface_pct: {
        asphalt: Math.round((surfKm.asphalt / tot) * 100),
        gravel: Math.round((surfKm.gravel / tot) * 100),
        single: Math.round((surfKm.single / tot) * 100),
        unknown: Math.round((surfKm.unknown / tot) * 100),
      },
      category_km: catKm,
      max_difficulty: maxDiff,
      max_steepness: null,
    },
    surface_bands: mergedBands,
    colored_segments: colored,
    category_segments: catColored.length ? catColored : undefined,
  };

  return {
    feature: {
      type: "Feature",
      properties: { engine: "brouter" },
      geometry: { type: "LineString", coordinates: coords },
    },
    length_km: totalKm,
    tech,
  };
}

/** Chiama BRouter (con timeout 8 s). Ritorna null su qualsiasi errore così la route API fa fallback su ORS. */
export async function fetchBrouterRouteLine(
  coordinates: [number, number][],
  activity: UserRouteActivity,
  loadedBike = true,
): Promise<{
  feature: GeoJSON.Feature<GeoJSON.LineString>;
  length_km: number;
  profile: BrouterProfile;
  tech: RouteTech;
} | null> {
  if (coordinates.length < 2) return null;
  const profile = brouterProfileForActivity(activity, loadedBike);
  const url = buildBrouterUrl(coordinates, profile);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/geo+json, application/json", "User-Agent": "hmr-companion/0.1" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as BrouterGeoJson;
    const parsed = parseBrouterGeoJson(data);
    if (!parsed) return null;
    return { ...parsed, profile };
  } catch {
    return null;
  }
}
