/**
 * Logica PURA di "Aiuto qui": configurazione gruppi/raggi, selezione dei più vicini e
 * costruzione degli HelpItem dai record outdoor. Nessun accesso a DB o rete.
 *
 * Scelta dei numeri (linea d'aria, dal punto richiesto):
 *  - Emergenza: ospedale 60 km (in montagna il più vicino può essere lontano), farmacia 25 km,
 *    defibrillatore 3 km (utile solo se raggiungibile in pochi minuti), soccorso alpino 30 km.
 *  - Riparo: rifugi/bivacchi/ripari 15 km (circa mezza giornata a piedi in quota).
 *  - Acqua: 5 km (un'ora di cammino o poco più in bici).
 *  - Cibo: 15 km (supermercato/ristorante/bar raggiungibili in bici).
 *  - Bici: officine 30 km (richiedono un trasferimento).
 *  - Come abbandonare: stazioni 40 km, fermate bus 5 km, impianti di risalita 10 km.
 * Voci per tipo: poche (2-4), per non sommergere la schermata in emergenza.
 */
import { bearingDeg, haversineM } from "./nav/geo";
import type { HelpGroup, HelpGroupId, HelpItem } from "./help-types";
import { OUTDOOR_KIND_META } from "./outdoor/kinds";
import { evaluateOpening } from "./opening-hours";

export type HelpKindConfig = {
  kind: string;
  radiusM: number;
  /** Massimo di voci per questo tipo. */
  max: number;
};

export type HelpGroupConfig = {
  id: HelpGroupId;
  label: string;
  kinds: HelpKindConfig[];
};

const km = (n: number) => n * 1000;

export const HELP_GROUPS: HelpGroupConfig[] = [
  {
    id: "emergency",
    label: "Emergenza",
    kinds: [
      { kind: "hospital", radiusM: km(60), max: 3 },
      { kind: "pharmacy", radiusM: km(25), max: 4 },
      { kind: "defibrillator", radiusM: km(3), max: 3 },
      { kind: "mountain_rescue", radiusM: km(30), max: 2 },
    ],
  },
  {
    id: "shelter",
    label: "Riparo",
    kinds: [
      { kind: "alpine_hut", radiusM: km(15), max: 3 },
      { kind: "wilderness_hut", radiusM: km(15), max: 3 },
      { kind: "refuges_info", radiusM: km(15), max: 2 },
      { kind: "shelter", radiusM: km(15), max: 2 },
      { kind: "shelter_basic", radiusM: km(15), max: 2 },
      { kind: "lean_to", radiusM: km(15), max: 2 },
    ],
  },
  {
    id: "water",
    label: "Acqua",
    kinds: [
      { kind: "drinking_water", radiusM: km(5), max: 3 },
      { kind: "spring", radiusM: km(5), max: 2 },
      { kind: "fountain", radiusM: km(5), max: 2 },
      { kind: "water_point", radiusM: km(5), max: 2 },
      { kind: "water_tap", radiusM: km(5), max: 2 },
    ],
  },
  {
    id: "food",
    label: "Cibo",
    kinds: [
      { kind: "shop_supermarket", radiusM: km(15), max: 3 },
      { kind: "restaurant", radiusM: km(15), max: 3 },
      { kind: "cafe", radiusM: km(15), max: 3 },
    ],
  },
  {
    id: "bike",
    label: "Bici",
    kinds: [{ kind: "bicycle_repair", radiusM: km(30), max: 3 }],
  },
  {
    id: "bailout",
    label: "Come abbandonare",
    kinds: [
      { kind: "train_station", radiusM: km(40), max: 3 },
      { kind: "bus_stop", radiusM: km(5), max: 3 },
      { kind: "aerialway_station", radiusM: km(10), max: 2 },
    ],
  },
];

/** Tipi per cui, se il DB locale è vuoto nel raggio, vale la pena interrogare Overpass. */
export const OVERPASS_FALLBACK_KINDS = ["hospital", "train_station", "pharmacy", "defibrillator"] as const;

export function groupRadiusM(g: HelpGroupConfig): number {
  return Math.max(...g.kinds.map((k) => k.radiusM));
}

export function allHelpKinds(): string[] {
  return HELP_GROUPS.flatMap((g) => g.kinds.map((k) => k.kind));
}

/** Bbox [south, west, north, east] che contiene il cerchio di raggio `radiusM`. */
export function bboxForRadius(lat: number, lng: number, radiusM: number): [number, number, number, number] {
  const dLat = radiusM / 111_320;
  const cos = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const dLng = radiusM / (111_320 * cos);
  return [lat - dLat, lng - dLng, lat + dLat, lng + dLng];
}

export function distanceBearing(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): { distanceM: number; bearingDeg: number } {
  const a: [number, number] = [from.lng, from.lat];
  const b: [number, number] = [to.lng, to.lat];
  const brg = bearingDeg(a, b);
  return { distanceM: haversineM(a, b), bearingDeg: ((brg % 360) + 360) % 360 };
}

/** Record minimo necessario (compatibile con OutdoorFeatureRow). */
export type HelpSourceRow = {
  id: string;
  kind: string;
  name?: string | null;
  lat: number;
  lng: number;
  ele?: number | null;
  tags_json?: string | null;
};

function parseTags(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (v && typeof v === "object") {
      const out: Record<string, string> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) if (val != null) out[k] = String(val);
      return out;
    }
  } catch {
    /* tag illeggibili: ignora */
  }
  return {};
}

function firstTag(tags: Record<string, string>, keys: string[]): string | null {
  for (const k of keys) {
    const v = tags[k]?.trim();
    if (v) return v;
  }
  return null;
}

function normalizeWebsite(raw: string | null): string | null {
  if (!raw) return null;
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

const isYes = (v: string | undefined) => v === "yes" || v === "true";
const isNo = (v: string | undefined) => v === "no" || v === "false";

/** Ospedale con pronto soccorso (OSM: emergency=yes oppure l'ingresso del PS mappato sul nodo). */
function hasEmergencyWard(tags: Record<string, string>): boolean {
  return isYes(tags.emergency) || tags.emergency === "emergency_ward_entrance";
}

const GUARDIA_MEDICA_RE = /guardia medica|continuit[aà] assistenziale/i;

/** Strutture etichettate amenity=hospital in OSM ma che non servono in emergenza. */
const NOT_A_HOSPITAL = new Set(["dentist", "psychotherapist", "physiotherapist", "optometrist", "alternative", "podiatrist"]);

/** Scarta record che non aiutano davvero (es. studio dentistico classificato come ospedale). */
export function isUsefulHelpRow(row: HelpSourceRow): boolean {
  if (row.kind !== "hospital") return true;
  const tags = parseTags(row.tags_json);
  return !NOT_A_HOSPITAL.has(tags.healthcare ?? "");
}

function normName(n: string | null): string {
  return (n ?? "").toLowerCase().replace(/[^a-z0-9àèéìòù]+/g, " ").trim();
}

/** Stesso posto mappato più volte (es. una stazione con tre nodi): stesso tipo, stesso nome, vicinissimi. */
export function isNearDuplicate(a: HelpItem, b: HelpItem): boolean {
  if (a.kind !== b.kind) return false;
  const d = distanceBearing(a, b).distanceM;
  const na = normName(a.name);
  if (na && na === normName(b.name)) return d < 250;
  return !na && !b.name && d < 40;
}

export function helpNotes(kind: string, tags: Record<string, string>): string[] {
  const notes: string[] = [];
  const oh = tags.opening_hours?.trim();
  switch (kind) {
    case "hospital":
      if (hasEmergencyWard(tags)) notes.push("Pronto soccorso");
      else if (isNo(tags.emergency)) notes.push("Senza pronto soccorso");
      if (GUARDIA_MEDICA_RE.test(tags.name ?? "")) notes.push("Guardia medica");
      break;
    case "defibrillator":
      if (oh === "24/7" || tags.access === "yes") notes.push("Accesso 24 ore");
      if (tags.access === "private" || tags.access === "customers") notes.push("Accesso limitato");
      if (isYes(tags.indoor)) notes.push("All'interno di un edificio");
      if (tags["defibrillator:location"]) notes.push(tags["defibrillator:location"]!);
      break;
    case "alpine_hut":
    case "wilderness_hut":
    case "refuges_info": {
      const staffed = firstTag(tags, ["staffed", "guarded"]);
      if (isYes(staffed ?? undefined)) notes.push("Custodito");
      else if (isNo(staffed ?? undefined) || kind === "wilderness_hut") notes.push("Non custodito");
      const beds = tags.beds ?? tags.capacity;
      if (beds && /^\d+$/.test(beds)) notes.push(`${beds} posti`);
      if (isYes(tags.seasonal) || tags.seasonal === "summer" || tags.seasonal === "winter") notes.push("Stagionale");
      break;
    }
    case "drinking_water":
    case "spring":
    case "fountain":
    case "water_point":
    case "water_tap":
      if (isNo(tags.drinking_water)) notes.push("Non potabile");
      if (isYes(tags.seasonal)) notes.push("Stagionale");
      break;
    case "bicycle_repair":
      if (isYes(tags["service:bicycle:pump"]) || isYes(tags["service:bicycle:repair"])) notes.push("Riparazioni");
      if (isYes(tags["service:bicycle:rental"])) notes.push("Noleggio");
      break;
    case "train_station":
      if (isYes(tags.bicycle) || tags.bicycle === "designated") notes.push("Bici ammesse");
      break;
    default:
      break;
  }
  return notes;
}

export function buildHelpItem(row: HelpSourceRow, from: { lat: number; lng: number }, now: Date): HelpItem {
  const tags = parseTags(row.tags_json);
  const { distanceM, bearingDeg: brg } = distanceBearing(from, row);
  const openingHours = firstTag(tags, ["opening_hours"]);
  const name = row.name?.trim() || firstTag(tags, ["name", "official_name", "operator"]);
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: OUTDOOR_KIND_META[row.kind]?.label ?? row.kind,
    name: name || null,
    lat: row.lat,
    lng: row.lng,
    distanceM: Math.round(distanceM),
    bearingDeg: Math.round(brg),
    ele: row.ele != null && Number.isFinite(row.ele) ? Math.round(row.ele) : null,
    phone: firstTag(tags, ["phone", "contact:phone", "contact:mobile", "mobile"]),
    website: normalizeWebsite(firstTag(tags, ["website", "contact:website", "url"])),
    openingHours,
    open: evaluateOpening(openingHours, now),
    notes: helpNotes(row.kind, tags),
  };
}

/**
 * Costruisce un gruppo dai record candidati: per ogni tipo tiene i `max` più vicini entro il raggio
 * del tipo, poi ordina tutto per distanza.
 */
export function buildHelpGroup(
  cfg: HelpGroupConfig,
  rows: HelpSourceRow[],
  from: { lat: number; lng: number },
  now: Date,
): HelpGroup {
  const items: HelpItem[] = [];
  const seen = new Set<string>();
  for (const kc of cfg.kinds) {
    const own = rows
      .filter((r) => r.kind === kc.kind && isUsefulHelpRow(r))
      .map((r) => buildHelpItem(r, from, now))
      .filter((it) => it.distanceM <= kc.radiusM)
      .sort((a, b) => a.distanceM - b.distanceM);
    const taken: HelpItem[] = [];
    for (const it of own) {
      if (taken.length >= kc.max) break;
      if (seen.has(it.id) || taken.some((t) => isNearDuplicate(t, it))) continue;
      seen.add(it.id);
      taken.push(it);
    }
    // In emergenza conta il pronto soccorso: se i più vicini non ce l'hanno, aggiungi il primo che ce l'ha.
    if (kc.kind === "hospital" && !taken.some((t) => t.notes.includes("Pronto soccorso"))) {
      const er = own.find((it) => it.notes.includes("Pronto soccorso") && !seen.has(it.id));
      if (er) {
        seen.add(er.id);
        taken.push(er);
      }
    }
    items.push(...taken);
  }
  items.sort((a, b) => a.distanceM - b.distanceM);
  return { id: cfg.id, label: cfg.label, radiusM: groupRadiusM(cfg), items };
}

export function buildHelpGroups(
  rows: HelpSourceRow[],
  from: { lat: number; lng: number },
  now: Date,
): HelpGroup[] {
  return HELP_GROUPS.map((g) => buildHelpGroup(g, rows, from, now));
}
