import type { PoiCategory } from "./db";

const UA =
  process.env.NOMINATIM_USER_AGENT ??
  "HMRCompanion/1.0 (local-dev; contact: local-dev)";

export type PlaceSearchKind = "all" | "peak" | "town" | "water" | "hut" | "restaurant";

export type GeocodePoi = {
  id: string;
  name: string | null;
  category: PoiCategory;
  sub_kind: string;
  lat: number;
  lng: number;
};

export type GeocodeResult = {
  lat: number;
  lng: number;
  display_name: string;
  type: string | null;
  category: string | null;
};

type NominatimRow = {
  lat: string;
  lon: string;
  display_name: string;
  type?: string;
  class?: string;
};

function buildNominatimUrl(q: string, kind: PlaceSearchKind, limit: number, near?: { lat: number; lng: number }): URL {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  const trimmed = q.trim();
  url.searchParams.set("format", "json");
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("addressdetails", "0");
  url.searchParams.set("accept-language", "it");
  if (near) {
    // Preferenza (non filtro) per la zona inquadrata: tra omonimi vince quello vicino.
    const d = 1.5;
    url.searchParams.set("viewbox", `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`);
    url.searchParams.set("bounded", "0");
  }

  switch (kind) {
    case "peak":
      url.searchParams.set("q", `${trimmed} peak`);
      break;
    case "town":
      url.searchParams.set("q", trimmed);
      url.searchParams.set("featuretype", "settlement");
      break;
    case "water":
      url.searchParams.set("q", `${trimmed} river lake`);
      break;
    case "hut":
      url.searchParams.set("q", `${trimmed} alpine hut refuge shelter`);
      break;
    case "restaurant":
      url.searchParams.set("q", `${trimmed} restaurant`);
      break;
    default:
      url.searchParams.set("q", trimmed);
  }
  return url;
}

export async function geocodeNominatim(
  q: string,
  opts?: { kind?: PlaceSearchKind; limit?: number; near?: { lat: number; lng: number } }
): Promise<GeocodeResult[]> {
  const kind = opts?.kind ?? "all";
  const limit = opts?.limit ?? 8;
  if (!q.trim()) return [];

  const url = buildNominatimUrl(q, kind, limit, opts?.near);
  const res = await fetch(url.toString(), {
    headers: { "User-Agent": UA, Accept: "application/json" },
    next: { revalidate: 3600 },
  });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const data = (await res.json()) as NominatimRow[];
  return data.map((r) => ({
    lat: parseFloat(r.lat),
    lng: parseFloat(r.lon),
    display_name: r.display_name,
    type: r.type ?? null,
    category: r.class ?? null,
  }));
}

function inferPoiCategory(place: GeocodeResult, kind: PlaceSearchKind): PoiCategory {
  const cls = (place.category ?? "").toLowerCase();
  const typ = (place.type ?? "").toLowerCase();

  if (kind === "restaurant" || typ.includes("restaurant") || typ === "cafe" || typ === "fast_food") {
    return "restaurant";
  }
  if (kind === "water" || typ.includes("river") || typ.includes("lake") || typ === "water") {
    return "water";
  }
  if (
    kind === "hut" ||
    typ.includes("alpine_hut") ||
    typ === "shelter" ||
    typ === "wilderness_hut"
  ) {
    return "hut";
  }
  if (kind === "peak" || typ === "peak" || typ === "volcano") {
    return "hut";
  }
  if (
    kind === "town" ||
    cls === "place" ||
    typ === "city" ||
    typ === "town" ||
    typ === "village" ||
    typ === "hamlet"
  ) {
    return "lodging";
  }
  if (typ === "camp_site") return "campsite";
  if (typ === "pharmacy") return "pharmacy";
  return "shop";
}

export function geocodeToPoi(place: GeocodeResult, kind: PlaceSearchKind): GeocodePoi {
  const id = `geocode:${place.lat.toFixed(5)}:${place.lng.toFixed(5)}`;
  const name = place.display_name.split(",")[0]?.trim() || place.display_name;
  return {
    id,
    name,
    category: inferPoiCategory(place, kind),
    sub_kind: place.type ?? kind,
    lat: place.lat,
    lng: place.lng,
  };
}

/** Cosa c'è in un punto qualunque della mappa. */
export type ReversePlace = {
  /** Nome dell'oggetto sotto il dito (via, edificio, vetta…), se ne ha uno. */
  name: string | null;
  /** Comune (o, se manca, la frazione) in cui cade il punto. */
  locality: string | null;
  /** Riga di contesto: comune, provincia, paese. */
  area: string | null;
  isRoad: boolean;
};

type NominatimReverse = {
  error?: string;
  name?: string;
  category?: string;
  address?: Record<string, string>;
};

export function reversePlaceFromNominatim(r: NominatimReverse): ReversePlace | null {
  if (r.error || !r.address) return null;
  const a = r.address;
  // Prima il comune: le micro-frazioni di OSM spesso non hanno né foto né notizie.
  const comune = a.village ?? a.town ?? a.city ?? a.municipality ?? null;
  const locality = comune ?? a.hamlet ?? a.suburb ?? a.county ?? null;
  const area = [...new Set([comune, a.county, a.state, a.country].filter((x): x is string => !!x))].slice(0, 3).join(", ");
  return {
    name: r.name?.trim() || null,
    locality,
    area: area || null,
    isRoad: r.category === "highway",
  };
}

export async function reverseNominatim(lat: number, lng: number): Promise<ReversePlace | null> {
  const url = new URL("https://nominatim.openstreetmap.org/reverse");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", lat.toFixed(5));
  url.searchParams.set("lon", lng.toFixed(5));
  url.searchParams.set("zoom", "17");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "it");
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  return reversePlaceFromNominatim((await res.json()) as NominatimReverse);
}
