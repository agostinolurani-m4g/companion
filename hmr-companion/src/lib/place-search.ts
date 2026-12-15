/** Logica pura della ricerca luoghi (senza React): coordinate, etichette, doppioni, recenti. */

export type LatLng = { lat: number; lng: number };

export type SearchPlace = LatLng & {
  display_name: string;
  /** "outdoor" = archivio locale, "coordinates" = coordinate digitate, altrimenti tipo OSM. */
  type: string | null;
  category: string | null;
};

const RECENT_KEY = "hmr.v2.search.recent";
const RECENT_MAX = 6;

/**
 * Coordinate digitate o incollate: "46.32, 9.40", "46.32 9.40", "46,32; 9,40", "N46.32 E9.40".
 * Ordine lat, lng; se il primo numero non può essere una latitudine si scambiano.
 */
export function parseCoordinates(input: string): LatLng | null {
  const s = input.trim();
  if (!/^[\d\s.,;°NSEOWnseow+-]+$/.test(s)) return null;
  const m = /^([NSns])?\s*([+-]?\d{1,3}(?:[.,]\d+)?)\s*°?\s*([NSns])?\s*[,;\s]\s*([EOWeow])?\s*([+-]?\d{1,3}(?:[.,]\d+)?)\s*°?\s*([EOWeow])?$/.exec(s);
  if (!m) return null;
  let a = parseFloat(m[2].replace(",", "."));
  let b = parseFloat(m[5].replace(",", "."));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (/s/i.test(m[1] ?? m[3] ?? "")) a = -Math.abs(a);
  if (/[ow]/i.test(m[4] ?? m[6] ?? "")) b = -Math.abs(b);
  if (Math.abs(a) > 90 && Math.abs(b) <= 90) [a, b] = [b, a];
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: a, lng: b };
}

export function distanceKm(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m`;
  if (km < 10) return `${km.toFixed(1).replace(".", ",")} km`;
  return `${Math.round(km)} km`;
}

const TYPE_IT: Record<string, string> = {
  peak: "Vetta",
  volcano: "Vetta",
  saddle: "Passo",
  mountain_pass: "Passo",
  alpine_hut: "Rifugio",
  wilderness_hut: "Bivacco",
  shelter: "Riparo",
  city: "Città",
  town: "Città",
  village: "Paese",
  hamlet: "Frazione",
  isolated_dwelling: "Località",
  locality: "Località",
  suburb: "Quartiere",
  water: "Lago",
  lake: "Lago",
  reservoir: "Lago",
  river: "Fiume",
  stream: "Torrente",
  waterfall: "Cascata",
  glacier: "Ghiacciaio",
  valley: "Valle",
  ridge: "Cresta",
  station: "Stazione",
  camp_site: "Campeggio",
  parking: "Parcheggio",
  viewpoint: "Punto panoramico",
  coordinates: "Punto sulla mappa",
};

/** Nome breve: prima parte del nome completo. */
export function placeTitle(p: SearchPlace): string {
  if (p.type === "outdoor") return p.display_name.split("·")[0]?.trim() || p.display_name;
  if (p.type === "coordinates") return p.display_name;
  return p.display_name.split(",")[0]?.trim() || p.display_name;
}

/** Riga secondaria: tipo in italiano e zona (comune, provincia, stato). */
export function placeDetail(p: SearchPlace): string {
  if (p.type === "outdoor") return p.display_name.split("·").slice(1).join("·").trim();
  const kind = p.type ? TYPE_IT[p.type] : undefined;
  if (p.type === "coordinates") return kind ?? "";
  const parts = p.display_name.split(",").map((s) => s.trim()).filter(Boolean);
  // Dal nome completo si tolgono il titolo e i CAP; restano al massimo tre livelli (i più utili).
  const rest = parts.slice(1).filter((s) => !/^\d{4,6}$/.test(s));
  const area = rest.length > 3 ? [rest[0], rest[rest.length - 3], rest[rest.length - 1]] : rest;
  return [kind, [...new Set(area)].join(", ")].filter(Boolean).join(" · ");
}

function normName(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Stesso posto da due fonti (archivio locale + geocoder): resta il primo. */
export function dedupePlaces<T extends SearchPlace>(list: T[]): T[] {
  const out: T[] = [];
  for (const p of list) {
    const name = normName(placeTitle(p));
    const dup = out.some((o) => {
      const d = distanceKm(o, p);
      if (d < 0.03) return true;
      if (d > 0.6) return false;
      const other = normName(placeTitle(o));
      return other === name || other.includes(name) || name.includes(other);
    });
    if (!dup) out.push(p);
  }
  return out;
}

function isPlace(v: unknown): v is SearchPlace {
  const p = v as SearchPlace | null;
  return !!p && typeof p.lat === "number" && typeof p.lng === "number" && typeof p.display_name === "string";
}

export function loadRecentPlaces(): SearchPlace[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isPlace).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function saveRecentPlace(p: SearchPlace): void {
  try {
    const rest = loadRecentPlaces().filter((o) => distanceKm(o, p) > 0.03);
    const entry: SearchPlace = { lat: p.lat, lng: p.lng, display_name: p.display_name, type: p.type, category: p.category };
    localStorage.setItem(RECENT_KEY, JSON.stringify([entry, ...rest].slice(0, RECENT_MAX)));
  } catch {
    /* archivio locale non disponibile: le ricerche recenti sono un extra */
  }
}

/** Zoom adatto al tipo di luogo scelto. */
export function zoomForPlace(p: SearchPlace): number {
  switch (p.type) {
    case "city":
      return 11;
    case "town":
    case "valley":
    case "water":
    case "lake":
    case "glacier":
      return 12;
    case "village":
    case "hamlet":
    case "suburb":
      return 13.5;
    default:
      return 14;
  }
}
