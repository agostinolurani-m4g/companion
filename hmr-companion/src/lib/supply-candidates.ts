/**
 * Candidati di rifornimento vicino a un percorso (parte pura): configurazione per categoria,
 * mappatura riga -> SupplyCandidate, esclusioni, dedupe e bbox a pezzi per percorsi lunghi.
 */
import { kindLabel } from "./outdoor/kinds";
import type { AlongHit } from "./geo-along";
import type { SupplyCandidate, SupplyCategory } from "./supply-types";

export type SupplyRow = {
  id: string;
  kind: string;
  name: string | null;
  lat: number;
  lng: number;
  ele: number | null;
  tags_json: string;
};

export const SUPPLY_CATEGORIES: SupplyCategory[] = ["water", "food", "sleep", "bike", "bailout"];

/** Kind (con corridoio massimo in metri) per categoria. */
export const SUPPLY_KINDS: Record<SupplyCategory, Record<string, number>> = {
  water: { drinking_water: 1000, fountain: 1000, water_point: 1000, water_tap: 1000, spring: 1000 },
  food: {
    shop_supermarket: 1500,
    cafe: 1500,
    restaurant: 1500,
    fuel: 1500,
    alpine_hut: 1500,
    shop_convenience: 1500,
    shop_bakery: 1500,
    bar: 1500,
    fast_food: 1500,
  },
  sleep: {
    alpine_hut: 1000,
    wilderness_hut: 1000,
    shelter_basic: 1000,
    camp_site: 1000,
    hotel: 1000,
    refuges_info: 1000,
  },
  bike: { bicycle_repair: 3000, shop_outdoor: 3000 },
  bailout: { train_station: 10000, bus_stop: 1500, aerialway_station: 1000 },
};

/** Kind presenti solo su Overpass (non in outdoor_features). */
export const SYNTHETIC_KINDS = new Set(["shop_convenience", "shop_bakery", "bar", "fast_food"]);

export function categoryMaxCorridorM(category: SupplyCategory): number {
  return Math.max(...Object.values(SUPPLY_KINDS[category]));
}

export function categoryKinds(category: SupplyCategory): string[] {
  return Object.keys(SUPPLY_KINDS[category]);
}

/** Tutti i kind (senza duplicati) da chiedere al DB locale. */
export function allLocalKinds(): string[] {
  const s = new Set<string>();
  for (const c of SUPPLY_CATEGORIES) for (const k of categoryKinds(c)) if (!SYNTHETIC_KINDS.has(k)) s.add(k);
  return [...s];
}

/** Corridoio massimo (m) di un kind in una categoria, 0 se non ne fa parte. */
export function corridorFor(category: SupplyCategory, kind: string): number {
  return SUPPLY_KINDS[category][kind] ?? 0;
}

const SYNTH_LABELS: Record<string, string> = {
  shop_convenience: "Alimentari",
  shop_bakery: "Panificio",
  bar: "Bar",
  fast_food: "Fast food",
};

export function supplyKindLabel(kind: string): string {
  return SYNTH_LABELS[kind] ?? kindLabel(kind);
}

export function parseTags(json: string | null | undefined): Record<string, string> {
  if (!json) return {};
  try {
    const o = JSON.parse(json) as unknown;
    if (!o || typeof o !== "object" || Array.isArray(o)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
      else if (typeof v === "number" || typeof v === "boolean") out[k] = String(v);
    }
    return out;
  } catch {
    return {};
  }
}

/** La riga appartiene alla categoria? (bike/shop_outdoor richiede tag specifici). */
export function rowBelongsTo(category: SupplyCategory, kind: string, tags: Record<string, string>): boolean {
  if (!(kind in SUPPLY_KINDS[category])) return false;
  if (category === "bike" && kind === "shop_outdoor") {
    return tags.shop === "bicycle" || tags["service:bicycle:repair"] === "yes";
  }
  return true;
}

/** Esclude punti non utilizzabili (acqua non potabile, dismessi, privati). */
export function isUsableSupplyRow(row: Pick<SupplyRow, "kind" | "tags_json">): boolean {
  const t = parseTags(row.tags_json);
  if (t["disused:amenity"] || t["disused"] === "yes" || t["abandoned"] === "yes" || t["abandoned:amenity"]) return false;
  if (t.access === "private" || t.access === "no") return false;
  const dw = t.drinking_water;
  if (dw === "no" || dw === "not") return false;
  if (row.kind === "train_station" && (t.railway === "disused" || t.railway === "abandoned")) return false;
  return true;
}

const CHECK_DATE_RE = /^\d{4}-\d{2}(-\d{2})?$/;

function firstTag(t: Record<string, string>, keys: string[]): string | null {
  for (const k of keys) {
    const v = t[k]?.trim();
    if (v) return v;
  }
  return null;
}

function normalizeWebsite(raw: string | null): string | null {
  if (!raw) return null;
  const first = raw.split(";")[0].trim();
  if (!first) return null;
  return /^https?:\/\//i.test(first) ? first : `https://${first}`;
}

function isSeasonal(t: Record<string, string>): boolean {
  const s = t.seasonal?.trim().toLowerCase();
  if (!s) return false;
  return s === "yes" || s.includes("summer") || s.includes("winter");
}

function waterCaveatFor(kind: string, t: Record<string, string>): string | null {
  if (t["drinking_water:legal"] === "no") return "Non potabile per legge: trattala";
  if (kind === "spring") return "Sorgente: portata e potabilità da verificare";
  if ((kind === "fountain" || kind === "water_tap") && t.drinking_water !== "yes") return "Potabilità non indicata";
  return null;
}

export function rowToCandidate(
  row: SupplyRow,
  category: SupplyCategory,
  hit: { distM: number; alongKm: number },
  source: "local" | "overpass",
): SupplyCandidate {
  const t = parseTags(row.tags_json);
  const checkRaw = firstTag(t, ["check_date:opening_hours", "check_date", "survey:date"]);
  const name = row.name?.trim() || t.name?.trim() || null;
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: supplyKindLabel(row.kind),
    category,
    name,
    lat: row.lat,
    lng: row.lng,
    alongKm: hit.alongKm,
    offRouteM: Math.round(hit.distM),
    ele: row.ele != null && Number.isFinite(row.ele) ? row.ele : null,
    openingHours: t.opening_hours?.trim() || null,
    checkDate: checkRaw && CHECK_DATE_RE.test(checkRaw) ? checkRaw : null,
    seasonal: isSeasonal(t),
    phone: firstTag(t, ["phone", "contact:phone", "contact:mobile"]),
    website: normalizeWebsite(firstTag(t, ["website", "contact:website"])),
    waterCaveat: category === "water" ? waterCaveatFor(row.kind, t) : null,
    hasShop: row.kind === "fuel" ? !!t.shop && t.shop !== "no" : false,
    source,
  };
}

function normName(n: string | null): string {
  return (n ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const k = Math.cos((aLat * Math.PI) / 180);
  return Math.hypot((aLng - bLng) * k, aLat - bLat) * 111_320;
}

/** Famiglia di kind per confronto locale/Overpass (bar~cafe, negozi alimentari insieme). */
export function kindFamily(kind: string): string {
  switch (kind) {
    case "cafe":
    case "bar":
      return "cafe";
    case "shop_convenience":
    case "shop_supermarket":
    case "shop_bakery":
      return "shop";
    default:
      return kind;
  }
}

function isDuplicate(a: SupplyCandidate, b: SupplyCandidate, family: boolean): boolean {
  if (a.category !== b.category) return false;
  const na = normName(a.name);
  const nb = normName(b.name);
  const d = distanceM(a.lat, a.lng, b.lat, b.lng);
  const sameKind = family ? kindFamily(a.kind) === kindFamily(b.kind) : a.kind === b.kind;
  if (!sameKind) {
    // Stesso posto mappato due volte con tag diversi (es. rifugio + ristorante "Morteratsch"):
    // stesso nome a pochi metri. Non per le vie d'uscita, dove treno e bus restano distinti.
    return a.category !== "bailout" && !!na && na === nb && d <= SAME_PLACE_M;
  }
  if (na && nb) return na === nb && d <= 150;
  if (!na && !nb) return d <= 30;
  return false;
}

/** Stesso nome, kind diversi: entro questa distanza è lo stesso posto. */
const SAME_PLACE_M = 60;

/** Completa i dati mancanti del candidato tenuto con quelli del doppione scartato. */
function fillMissing(keep: SupplyCandidate, drop: SupplyCandidate): SupplyCandidate {
  return {
    ...keep,
    openingHours: keep.openingHours ?? drop.openingHours,
    checkDate: keep.checkDate ?? drop.checkDate,
    phone: keep.phone ?? drop.phone,
    website: keep.website ?? drop.website,
  };
}

/** Elimina quasi-duplicati tenendo il più vicino al percorso. */
export function dedupeCandidates(list: SupplyCandidate[]): SupplyCandidate[] {
  const sorted = [...list].sort((a, b) => a.offRouteM - b.offRouteM);
  const kept: SupplyCandidate[] = [];
  for (const c of sorted) {
    const i = kept.findIndex((k) => isDuplicate(k, c, false));
    if (i < 0) kept.push(c);
    else kept[i] = fillMissing(kept[i], c);
  }
  return sortCandidates(kept);
}

/** Aggiunge i candidati Overpass che non duplicano un locale (stessa famiglia di kind). */
export function mergeOverpass(local: SupplyCandidate[], extra: SupplyCandidate[]): SupplyCandidate[] {
  const out = [...local];
  for (const c of dedupeCandidates(extra)) {
    if (!local.some((l) => isDuplicate(l, c, true))) out.push(c);
  }
  return sortCandidates(out);
}

export function sortCandidates(list: SupplyCandidate[]): SupplyCandidate[] {
  return [...list].sort((a, b) => a.alongKm - b.alongKm || a.offRouteM - b.offRouteM);
}

/** Pre-proietta e mappa le righe di una categoria sul percorso. */
export function hitsToCandidates(
  category: SupplyCategory,
  hits: AlongHit<SupplyRow>[],
  source: "local" | "overpass",
): SupplyCandidate[] {
  const out: SupplyCandidate[] = [];
  for (const h of hits) {
    const r = h.item;
    const t = parseTags(r.tags_json);
    if (!rowBelongsTo(category, r.kind, t)) continue;
    if (h.distM > corridorFor(category, r.kind)) continue;
    if (!isUsableSupplyRow(r)) continue;
    out.push(rowToCandidate(r, category, h, source));
  }
  return out;
}

/**
 * Bbox [south, west, north, east] a pezzi di ~`chunkKm` lungo il percorso, allargati di `padM`.
 * Così un percorso di 400 km non fa una sola query gigante.
 */
export function chunkBboxes(
  route: [number, number][],
  padM: number,
  chunkKm = 10,
): [number, number, number, number][] {
  if (route.length < 2) return [];
  const k = Math.cos((route[0][1] * Math.PI) / 180);
  const chunks: [number, number][][] = [];
  let cur: [number, number][] = [route[0]];
  let acc = 0;
  for (let i = 1; i < route.length; i++) {
    const seg = (Math.hypot((route[i][0] - route[i - 1][0]) * k, route[i][1] - route[i - 1][1]) * 111_320) / 1000;
    cur.push(route[i]);
    acc += seg;
    if (acc >= chunkKm && i < route.length - 1) {
      chunks.push(cur);
      cur = [route[i]];
      acc = 0;
    }
  }
  if (cur.length > 1 || chunks.length === 0) chunks.push(cur);
  return chunks.map((c) => {
    let s = Infinity;
    let w = Infinity;
    let n = -Infinity;
    let e = -Infinity;
    for (const [lng, lat] of c) {
      s = Math.min(s, lat);
      n = Math.max(n, lat);
      w = Math.min(w, lng);
      e = Math.max(e, lng);
    }
    const dLat = padM / 111_320;
    const dLng = padM / (111_320 * Math.max(0.05, Math.cos((((s + n) / 2) * Math.PI) / 180)));
    return [s - dLat, w - dLng, n + dLat, e + dLng] as [number, number, number, number];
  });
}

/** Mappa tag OSM (Overpass) -> kind sintetico/locale e categoria, o null se non pertinente. */
export function overpassKind(tags: Record<string, string>): { kind: string; category: SupplyCategory } | null {
  const shop = tags.shop;
  const amenity = tags.amenity;
  if (amenity === "drinking_water") return { kind: "drinking_water", category: "water" };
  if (amenity === "fuel") return { kind: "fuel", category: "food" };
  if (amenity === "cafe") return { kind: "cafe", category: "food" };
  if (amenity === "restaurant") return { kind: "restaurant", category: "food" };
  if (amenity === "bar") return { kind: "bar", category: "food" };
  if (amenity === "fast_food") return { kind: "fast_food", category: "food" };
  if (shop === "supermarket") return { kind: "shop_supermarket", category: "food" };
  if (shop === "bakery") return { kind: "shop_bakery", category: "food" };
  if (shop === "convenience" || shop === "greengrocer" || shop === "deli" || shop === "general") {
    return { kind: "shop_convenience", category: "food" };
  }
  // Copertura fuori dal DB locale (es. Svizzera, Francia): acqua, rifugi, bici, stazioni.
  if (amenity === "water_point") return { kind: "water_point", category: "water" };
  if (amenity === "fountain" && (tags.drinking_water === "yes" || tags.drinking_water === "treated")) {
    return { kind: "fountain", category: "water" };
  }
  if (tags.natural === "spring" && tags.drinking_water !== "no") return { kind: "spring", category: "water" };
  if (tags.tourism === "alpine_hut") return { kind: "alpine_hut", category: "sleep" };
  if (tags.tourism === "wilderness_hut") return { kind: "wilderness_hut", category: "sleep" };
  if (tags.tourism === "camp_site") return { kind: "camp_site", category: "sleep" };
  if (shop === "bicycle" || amenity === "bicycle_repair_station") return { kind: "bicycle_repair", category: "bike" };
  if ((tags.railway === "station" || tags.railway === "halt") && tags.station !== "subway" && tags.usage !== "tourism") {
    return { kind: "train_station", category: "bailout" };
  }
  if (tags.aerialway === "station") return { kind: "aerialway_station", category: "bailout" };
  return null;
}
