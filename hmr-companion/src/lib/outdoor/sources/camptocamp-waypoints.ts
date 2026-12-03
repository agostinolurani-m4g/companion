/**
 * Waypoint camptocamp (documenti collaborativi, licenza per documento — oggi CC-BY-SA 3.0/4.0):
 * rifugi, gîtes, bivacchi, vette, passi, punti di accesso (parcheggi / «dove si parte»).
 * Qui solo parsing puro dal JSON dell'API al formato interno e regole di classificazione/matching.
 */
import {
  c2cPointWgs84,
  pickLocaleTitle,
  type C2cWaypointDetail,
  type C2cWaypointSummary,
} from "@/lib/camptocamp";

export const C2C_WAYPOINT_SOURCE = "camptocamp-wp";
export const C2C_WAYPOINT_ATTRIBUTION = "Dati camptocamp.org, contributori, licenza CC BY-SA";

/** Tipi importati di default. */
export const C2C_DEFAULT_WAYPOINT_TYPES = ["hut", "gite", "shelter", "access", "pass", "summit"] as const;

/** Tipi per cui si scarica il dettaglio (contatti, capienza e soprattutto itinerari collegati). */
export const C2C_DETAIL_WAYPOINT_TYPES = new Set(["hut", "gite", "shelter", "access"]);

export type C2cWaypoint = {
  id: number;
  type: string;
  name: string;
  lat: number;
  lng: number;
  ele: number | null;
  hutCategory: string | null;
  publicTransport: string | null;
  capacity: number | null;
  capacityStaffed: number | null;
  phone: string | null;
  website: string | null;
  custodianship: string | null;
  /** Testo (prima lingua disponibile) — solo dal dettaglio. */
  summary: string | null;
  access: string | null;
  license: string;
  attributionUrl: string;
  /** Id degli itinerari collegati (solo dal dettaglio). */
  routeIds: number[];
  /** true se il record viene dal dettaglio (campi contatto/itinerari affidabili). */
  detailed: boolean;
};

function s(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function n(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Converte un waypoint (lista o dettaglio) nel formato interno; null se mancano id o coordinate. */
export function parseC2cWaypoint(raw: C2cWaypointSummary | C2cWaypointDetail): C2cWaypoint | null {
  if (!raw || typeof raw.document_id !== "number") return null;
  const pt = c2cPointWgs84(raw.geometry?.geom);
  if (!pt) return null;
  const detail = raw as C2cWaypointDetail;
  const locales = raw.locales ?? [];
  const name = locales.length ? pickLocaleTitle(locales).trim() : "";
  const pick = (field: "summary" | "access"): string | null => {
    for (const lang of ["it", "en", "fr"]) {
      const v = s((locales as Record<string, unknown>[]).find((l) => l.lang === lang)?.[field]);
      if (v) return v;
    }
    return s((locales as Record<string, unknown>[]).map((l) => l[field]).find((v) => s(v)));
  };
  const id = raw.document_id;
  const routes = detail.associations?.all_routes?.documents ?? [];
  return {
    id,
    type: raw.waypoint_type ?? "misc",
    name,
    lat: pt[1],
    lng: pt[0],
    ele: n(raw.elevation),
    hutCategory: s(raw.hut_category),
    publicTransport: s(raw.public_transportation_rating),
    capacity: n(detail.capacity),
    capacityStaffed: n(detail.capacity_staffed),
    phone: s(detail.phone) ?? s(detail.phone_custodian),
    website: s(detail.url),
    custodianship: s(detail.custodianship),
    summary: pick("summary"),
    access: pick("access"),
    license: s(raw.license?.id)?.replace(/^CC-BY-SA-/, "CC BY-SA ") ?? "CC BY-SA",
    attributionUrl: s(raw.license?.attribution_url) ?? `https://www.camptocamp.org/waypoints/${id}`,
    routeIds: routes.map((r) => r.document_id).filter((x) => Number.isInteger(x)),
    detailed: detail.associations != null,
  };
}

export function c2cWaypointUrl(id: number): string {
  return `https://www.camptocamp.org/waypoints/${id}`;
}

/** Gruppo e tipo (taxonomy dell'app) per i punti creati ex novo; null = tipo non importato come feature. */
export function c2cWaypointKind(
  type: string,
  hutCategory?: string | null,
): { grp: string; kind: string } | null {
  switch (type) {
    case "hut":
      return { grp: "shelter", kind: hutCategory && /non|unstaffed|open|free/i.test(hutCategory) ? "wilderness_hut" : "alpine_hut" };
    case "gite":
      return { grp: "shelter", kind: "alpine_hut" };
    case "shelter":
      return { grp: "shelter", kind: "wilderness_hut" };
    case "summit":
      return { grp: "terrain", kind: "peak" };
    case "pass":
      return { grp: "terrain", kind: "mountain_pass" };
    case "access":
      return { grp: "transport", kind: "parking" };
    default:
      return null;
  }
}

/** Tipi OSM (kind) con cui un waypoint può essere fuso. */
export function c2cWaypointMatchKinds(type: string): string[] {
  switch (type) {
    case "hut":
    case "gite":
      return ["alpine_hut", "wilderness_hut", "alpine_farm", "chalet", "shelter"];
    case "shelter":
      return ["wilderness_hut", "alpine_hut", "shelter", "shelter_basic", "lean_to"];
    case "summit":
      return ["peak"];
    case "pass":
      return ["saddle", "mountain_pass"];
    case "access":
      return ["parking", "trailhead"];
    default:
      return [];
  }
}

/** Distanze massime (m): con nome simile / anche senza nome corrispondente. */
export function c2cMatchRadii(type: string): { named: number; unnamed: number } {
  switch (type) {
    case "hut":
    case "gite":
      return { named: 400, unnamed: 60 };
    case "shelter":
      return { named: 300, unnamed: 50 };
    case "summit":
      return { named: 400, unnamed: 40 };
    case "pass":
      return { named: 500, unnamed: 50 };
    case "access":
      return { named: 300, unnamed: 60 };
    default:
      return { named: 100, unnamed: 30 };
  }
}

const STOP = new Set([
  "rifugio", "refuge", "refugio", "bivacco", "bivouac", "hutte", "hut", "capanna", "cabane", "gite", "gîte",
  "col", "colle", "passo", "pass", "pic", "punta", "monte", "mont", "cima", "parking", "parcheggio", "parcheggi",
  "di", "del", "della", "dei", "de", "du", "des", "la", "le", "il", "lo", "al", "alla", "d", "l", "dell", "dello",
  "the", "of", "da", "von", "am", "im",
]);

function tokens(name: string): string[] {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t.length > 1 && !STOP.has(t));
}

/** Somiglianza 0..1 dei nomi (token significativi in comune / token del più corto). 0 se uno è vuoto. */
export function nameSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const setB = new Set(tb);
  const common = ta.filter((t) => setB.has(t)).length;
  return common / Math.min(ta.length, tb.length);
}

/** Tag OSM-like di un waypoint (per la feature creata e per l'esposizione in UI). */
export function c2cWaypointTags(w: C2cWaypoint): Record<string, string> {
  const tags: Record<string, string> = { "ref:camptocamp": String(w.id), "source": "camptocamp" };
  if (w.name) tags.name = w.name;
  if (w.ele != null) tags.ele = String(w.ele);
  const cap = w.capacity ?? w.capacityStaffed;
  if (cap != null && cap > 0) tags.capacity = String(cap);
  if (w.phone) tags.phone = w.phone;
  if (w.website) tags.website = w.website;
  if (w.custodianship) tags["c2c:custodianship"] = w.custodianship;
  return tags;
}
