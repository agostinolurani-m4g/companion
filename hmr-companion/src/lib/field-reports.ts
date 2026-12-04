import type { UserRouteActivity } from "@/lib/sports";

export type FieldReportKind =
  | "avalanche"
  | "cornice"
  | "ice"
  | "snow_conditions"
  | "rockfall"
  | "road_closed"
  | "road_damaged"
  | "trail_decommissioned"
  | "trail_blocked"
  | "bridge_down"
  | "water"
  | "storm"
  | "ferrata_damage"
  | "livestock_dogs"
  | "steep"
  | "other";

export const FIELD_REPORT_KINDS: readonly FieldReportKind[] = [
  "avalanche",
  "cornice",
  "ice",
  "snow_conditions",
  "rockfall",
  "road_closed",
  "road_damaged",
  "trail_decommissioned",
  "trail_blocked",
  "bridge_down",
  "water",
  "storm",
  "ferrata_damage",
  "livestock_dogs",
  "steep",
  "other",
] as const;

/** SQLite CHECK list fragment */
export const FIELD_REPORT_KIND_CHECK_IN =
  "'avalanche','cornice','ice','snow_conditions','rockfall','road_closed','road_damaged','trail_decommissioned','trail_blocked','bridge_down','water','storm','ferrata_damage','livestock_dogs','steep','other'";

export type FieldReportDto = {
  id: string;
  author: string;
  lng: number;
  lat: number;
  kind: FieldReportKind;
  kind_label: string;
  description: string;
  route_id: string | null;
  status: string;
  confirmation_count: number;
  verified: boolean;
  severity: number;
  expires_at: number | null;
  photo_id: string | null;
  /** URL della foto allegata alla segnalazione, se presente. */
  photo_url: string | null;
  created_at: number;
  updated_at: number;
  viewer_confirmed?: boolean;
  /** Dettagli strutturati (schema per tipo, vedi REPORT_DETAIL_FIELDS). */
  details: ReportDetails | null;
  /** Ultima conferma ricevuta (ms), null se mai confermata. */
  last_confirmed_at?: number | null;
  /** Voti "non c'è più" ricevuti finora. */
  resolve_votes?: number;
  viewer_resolve_voted?: boolean;
  viewer_is_admin?: boolean;
};

export type ReportDetails = Record<string, string | number>;

export type FieldReportRowInput = {
  id: string;
  author: string;
  lng: number;
  lat: number;
  kind: FieldReportKind;
  description: string;
  route_id: string | null;
  status: string;
  confirmation_count: number;
  severity: number;
  expires_at: number | null;
  photo_id: string | null;
  created_at: number;
  updated_at: number;
  /** JSON serializzato in colonna `details` (può mancare nelle righe legacy). */
  details?: string | null;
};

export const REPORT_KIND_LABELS: Record<FieldReportKind, string> = {
  avalanche: "Valanga",
  cornice: "Cornice",
  ice: "Ghiaccio",
  snow_conditions: "Neve / manto",
  rockfall: "Caduta sassi",
  road_closed: "Strada chiusa",
  road_damaged: "Strada sconnessa",
  trail_decommissioned: "Sentiero dismesso",
  trail_blocked: "Sentiero bloccato",
  bridge_down: "Ponte caduto",
  water: "Acqua / guado",
  storm: "Temporale",
  ferrata_damage: "Ferrata danneggiata",
  livestock_dogs: "Cani da guardiania",
  steep: "Ripido",
  other: "Altro",
};

export const REPORT_KIND_COLORS: Record<FieldReportKind, string> = {
  avalanche: "#ef4444",
  cornice: "#dc2626",
  ice: "#38bdf8",
  snow_conditions: "#7dd3fc",
  rockfall: "#f97316",
  road_closed: "#f97316",
  road_damaged: "#ea580c",
  trail_decommissioned: "#64748b",
  trail_blocked: "#f43f5e",
  bridge_down: "#a855f7",
  water: "#3b82f6",
  storm: "#eab308",
  ferrata_damage: "#e879f9",
  livestock_dogs: "#84cc16",
  steep: "#eab308",
  other: "#94a3b8",
};

/** TTL in ms; null = no auto expiry (until resolved). */
export const REPORT_KIND_TTL_MS: Record<FieldReportKind, number | null> = {
  storm: 3 * 60 * 60 * 1000,
  avalanche: 72 * 60 * 60 * 1000,
  cornice: 48 * 60 * 60 * 1000,
  ice: 48 * 60 * 60 * 1000,
  snow_conditions: 48 * 60 * 60 * 1000,
  rockfall: 7 * 24 * 60 * 60 * 1000,
  road_closed: 30 * 24 * 60 * 60 * 1000,
  road_damaged: 14 * 24 * 60 * 60 * 1000,
  trail_decommissioned: null,
  trail_blocked: 14 * 24 * 60 * 60 * 1000,
  bridge_down: 30 * 24 * 60 * 60 * 1000,
  water: 7 * 24 * 60 * 60 * 1000,
  ferrata_damage: 30 * 24 * 60 * 60 * 1000,
  livestock_dogs: 7 * 24 * 60 * 60 * 1000,
  steep: 14 * 24 * 60 * 60 * 1000,
  other: 7 * 24 * 60 * 60 * 1000,
};

export const REPORT_KIND_SEVERITY: Record<FieldReportKind, number> = {
  avalanche: 3,
  storm: 3,
  rockfall: 3,
  bridge_down: 3,
  cornice: 2,
  ice: 2,
  trail_blocked: 2,
  ferrata_damage: 2,
  road_closed: 2,
  road_damaged: 2,
  trail_decommissioned: 2,
  snow_conditions: 1,
  water: 1,
  steep: 1,
  livestock_dogs: 1,
  other: 1,
};

/** Sport per cui la segnalazione è rilevante in mappa. */
export const REPORT_KIND_SPORTS: Record<FieldReportKind, UserRouteActivity[]> = {
  avalanche: ["ski", "snowshoe", "nordic", "hike", "trail_run"],
  cornice: ["ski", "snowshoe"],
  ice: ["ski", "snowshoe", "nordic", "hike", "trail_run", "ferrata"],
  snow_conditions: ["ski", "snowshoe", "nordic"],
  rockfall: ["hike", "trail_run", "ferrata", "mtb"],
  road_closed: ["road", "gravel", "mtb"],
  road_damaged: ["road", "gravel", "mtb"],
  trail_decommissioned: ["hike", "trail_run", "mtb", "ferrata"],
  trail_blocked: ["hike", "trail_run", "mtb", "ski", "snowshoe", "ferrata"],
  bridge_down: ["hike", "trail_run", "mtb", "road", "gravel"],
  water: ["hike", "trail_run", "mtb"],
  storm: ["hike", "trail_run", "ski", "snowshoe", "ferrata", "mtb", "road", "gravel"],
  ferrata_damage: ["ferrata"],
  livestock_dogs: ["hike", "trail_run", "mtb"],
  steep: ["hike", "trail_run", "mtb"],
  other: ["hike", "trail_run", "road", "gravel", "mtb", "ski", "snowshoe", "nordic", "ferrata"],
};

export function isFieldReportKind(raw: string): raw is FieldReportKind {
  return (FIELD_REPORT_KINDS as readonly string[]).includes(raw);
}

export function expiresAtForKind(kind: FieldReportKind, fromMs = Date.now()): number | null {
  const ttl = REPORT_KIND_TTL_MS[kind];
  if (ttl == null) return null;
  return fromMs + ttl;
}

export function renewExpiresAt(kind: FieldReportKind, fromMs = Date.now()): number | null {
  return expiresAtForKind(kind, fromMs);
}

export function isReportExpired(row: { expires_at: number | null; status: string }): boolean {
  if (row.status !== "active") return false;
  if (row.expires_at == null) return false;
  return row.expires_at < Date.now();
}

export function reportRelevantForSport(kind: FieldReportKind, sport: UserRouteActivity): boolean {
  return REPORT_KIND_SPORTS[kind].includes(sport);
}

export function serializeFieldReport(
  row: FieldReportRowInput,
  extras?: {
    viewer_confirmed?: boolean;
    photo_url?: string | null;
    last_confirmed_at?: number | null;
    resolve_votes?: number;
    viewer_resolve_voted?: boolean;
    viewer_is_admin?: boolean;
  },
): FieldReportDto {
  return {
    id: row.id,
    author: row.author,
    lng: row.lng,
    lat: row.lat,
    kind: row.kind,
    kind_label: REPORT_KIND_LABELS[row.kind],
    description: row.description,
    route_id: row.route_id,
    status: row.status,
    confirmation_count: row.confirmation_count,
    verified: row.status === "active" && row.confirmation_count >= 2,
    severity: row.severity,
    expires_at: row.expires_at,
    photo_id: row.photo_id,
    photo_url: extras?.photo_url ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    viewer_confirmed: extras?.viewer_confirmed,
    details: parseStoredDetails(row.kind, row.details),
    last_confirmed_at: extras?.last_confirmed_at ?? null,
    resolve_votes: extras?.resolve_votes ?? 0,
    viewer_resolve_voted: extras?.viewer_resolve_voted,
    viewer_is_admin: extras?.viewer_is_admin,
  };
}

export function fieldReportsToGeoJson(
  reports: FieldReportDto[],
): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: reports.map((r) => ({
      type: "Feature" as const,
      properties: {
        reportId: r.id,
        kind: r.kind,
        kindLabel: r.kind_label,
        color: REPORT_KIND_COLORS[r.kind],
        verified: r.verified,
        severity: r.severity,
        confirmationCount: r.confirmation_count,
        author: r.author,
        description: r.description,
        photoUrl: r.photo_url,
      },
      geometry: { type: "Point" as const, coordinates: [r.lng, r.lat] },
    })),
  };
}

/* ---------------- Icone, ordinamento tipi ---------------- */

export const REPORT_KIND_EMOJI: Record<FieldReportKind, string> = {
  avalanche: "🏔️",
  cornice: "🌬️",
  ice: "🧊",
  snow_conditions: "❄️",
  rockfall: "🪨",
  road_closed: "⛔",
  road_damaged: "🕳️",
  trail_decommissioned: "🚫",
  trail_blocked: "🌲",
  bridge_down: "🌉",
  water: "🌊",
  storm: "⛈️",
  ferrata_damage: "🔗",
  livestock_dogs: "🐕",
  steep: "📐",
  other: "📍",
};

/**
 * Tipi ordinati per lo sport di contesto: prima quelli rilevanti per lo sport
 * (per gravità decrescente, poi ordine canonico), poi gli altri; "other" sempre ultimo.
 */
export function sortKindsForSport(sport?: UserRouteActivity | null): FieldReportKind[] {
  const base = [...FIELD_REPORT_KINDS];
  const idx = (k: FieldReportKind) => base.indexOf(k);
  const rel = (k: FieldReportKind) => (sport ? REPORT_KIND_SPORTS[k].includes(sport) : false);
  return base.sort((a, b) => {
    if (a === "other") return 1;
    if (b === "other") return -1;
    const ra = rel(a);
    const rb = rel(b);
    if (ra !== rb) return ra ? -1 : 1;
    if (ra && rb && REPORT_KIND_SEVERITY[a] !== REPORT_KIND_SEVERITY[b]) {
      return REPORT_KIND_SEVERITY[b] - REPORT_KIND_SEVERITY[a];
    }
    return idx(a) - idx(b);
  });
}

/* ---------------- Dettagli strutturati ---------------- */

export type ReportDetailField =
  | { key: string; label: string; type: "enum"; options: { value: string; label: string }[] }
  | { key: string; label: string; type: "number"; min: number; max: number; unit?: string };

const ASPECTS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"].map((v) => ({ value: v, label: v }));

export const REPORT_DETAIL_FIELDS: Partial<Record<FieldReportKind, ReportDetailField[]>> = {
  avalanche: [
    {
      key: "size",
      label: "Dimensione",
      type: "enum",
      options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `D${n}` })),
    },
    { key: "aspect", label: "Esposizione", type: "enum", options: ASPECTS },
    { key: "elevation_m", label: "Quota", type: "number", min: 0, max: 5000, unit: "m" },
    {
      key: "trigger",
      label: "Distacco",
      type: "enum",
      options: [
        { value: "natural", label: "Spontaneo" },
        { value: "human", label: "Provocato" },
        { value: "unknown", label: "Non so" },
      ],
    },
  ],
  cornice: [
    { key: "aspect", label: "Esposizione", type: "enum", options: ASPECTS },
    {
      key: "size",
      label: "Dimensione",
      type: "enum",
      options: [
        { value: "small", label: "Piccola" },
        { value: "medium", label: "Media" },
        { value: "large", label: "Grande" },
      ],
    },
  ],
  snow_conditions: [
    {
      key: "snow_type",
      label: "Tipo di neve",
      type: "enum",
      options: [
        { value: "powder", label: "Polverosa" },
        { value: "wind_slab", label: "Lastrone da vento" },
        { value: "crust", label: "Crosta" },
        { value: "wet", label: "Bagnata" },
        { value: "hard", label: "Dura / ghiacciata" },
      ],
    },
    { key: "depth_cm", label: "Spessore", type: "number", min: 0, max: 500, unit: "cm" },
  ],
  ice: [
    {
      key: "where",
      label: "Dove",
      type: "enum",
      options: [
        { value: "trail", label: "Sentiero" },
        { value: "road", label: "Strada" },
        { value: "couloir", label: "Canale" },
        { value: "ferrata", label: "Ferrata" },
        { value: "other", label: "Altro" },
      ],
    },
  ],
  rockfall: [
    {
      key: "frequency",
      label: "Frequenza",
      type: "enum",
      options: [
        { value: "isolated", label: "Sassi isolati" },
        { value: "frequent", label: "Frequente" },
      ],
    },
  ],
  water: [
    {
      key: "level",
      label: "Passaggio",
      type: "enum",
      options: [
        { value: "passable", label: "Guadabile" },
        { value: "difficult", label: "Difficile" },
        { value: "impassable", label: "Impraticabile" },
      ],
    },
  ],
};

export type ValidateDetailsResult =
  | { ok: true; details: ReportDetails | null }
  | { ok: false; error: string };

/** Valida i dettagli secondo lo schema del tipo. Chiavi sconosciute = errore. Vuoto/null = nessun dettaglio. */
export function validateReportDetails(kind: FieldReportKind, raw: unknown): ValidateDetailsResult {
  if (raw == null) return { ok: true, details: null };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Dettagli non validi" };
  }
  const fields = REPORT_DETAIL_FIELDS[kind] ?? [];
  const out: ReportDetails = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === "" || value == null) continue;
    const f = fields.find((x) => x.key === key);
    if (!f) return { ok: false, error: `Dettaglio "${key}" non previsto per ${REPORT_KIND_LABELS[kind]}` };
    if (f.type === "enum") {
      const v = String(value);
      if (!f.options.some((o) => o.value === v)) {
        return { ok: false, error: `Valore non valido per "${f.label}"` };
      }
      out[key] = v;
    } else {
      const n = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(n) || n < f.min || n > f.max) {
        return { ok: false, error: `"${f.label}" deve essere tra ${f.min} e ${f.max}${f.unit ? ` ${f.unit}` : ""}` };
      }
      out[key] = Math.round(n);
    }
  }
  return { ok: true, details: Object.keys(out).length ? out : null };
}

/** Legge la colonna JSON tollerando dati corrotti. */
export function parseStoredDetails(kind: FieldReportKind, json: string | null | undefined): ReportDetails | null {
  if (!json) return null;
  try {
    const r = validateReportDetails(kind, JSON.parse(json));
    return r.ok ? r.details : null;
  } catch {
    return null;
  }
}

/** Coppie etichetta/valore leggibili per la scheda. */
export function formatReportDetails(
  kind: FieldReportKind,
  details: ReportDetails | null | undefined,
): { label: string; value: string }[] {
  if (!details) return [];
  const rows: { label: string; value: string }[] = [];
  for (const f of REPORT_DETAIL_FIELDS[kind] ?? []) {
    const v = details[f.key];
    if (v == null) continue;
    if (f.type === "enum") {
      rows.push({ label: f.label, value: f.options.find((o) => o.value === String(v))?.label ?? String(v) });
    } else {
      rows.push({ label: f.label, value: `${v}${f.unit ? ` ${f.unit}` : ""}` });
    }
  }
  return rows;
}

/* ---------------- Validazione input (condivisa client/server) ---------------- */

export const REPORT_DESCRIPTION_MAX = 500;
export const REPORT_RATE_LIMIT_PER_HOUR = 10;
export const REPORT_DUPLICATE_RADIUS_M = 150;

export function validateReportCoords(lng: unknown, lat: unknown): string | null {
  if (typeof lng !== "number" || typeof lat !== "number" || !Number.isFinite(lng) || !Number.isFinite(lat)) {
    return "Posizione mancante: servono lng e lat";
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return "Posizione fuori dai limiti validi";
  return null;
}

export function validateReportDescription(description: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (description == null) return { ok: true, value: "" };
  if (typeof description !== "string") return { ok: false, error: "Descrizione non valida" };
  const v = description.trim();
  if (v.length > REPORT_DESCRIPTION_MAX) {
    return { ok: false, error: `Descrizione troppo lunga (max ${REPORT_DESCRIPTION_MAX} caratteri)` };
  }
  return { ok: true, value: v };
}

/* ---------------- Stato leggibile ---------------- */

export function formatDurationShort(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} giorni`;
}

export type ReportStatusInfo = {
  key: "active" | "verified" | "resolved" | "expired";
  label: string;
  /** "scade tra …" per le attive con scadenza. */
  expiresLabel: string | null;
  /** "ultima conferma 2 h fa" */
  lastConfirmLabel: string | null;
};

export function reportStatusInfo(
  r: Pick<FieldReportDto, "status" | "verified" | "confirmation_count"> & {
    expires_at?: number | null;
    last_confirmed_at?: number | null;
  },
  now = Date.now(),
): ReportStatusInfo {
  const lastConfirmLabel =
    r.last_confirmed_at != null && r.confirmation_count > 0
      ? `ultima conferma ${formatDurationShort(Math.max(0, now - r.last_confirmed_at))} fa`
      : null;
  if (r.status !== "active") {
    return { key: "resolved", label: "Risolta", expiresLabel: null, lastConfirmLabel };
  }
  if (r.expires_at != null && r.expires_at <= now) {
    return { key: "expired", label: "Scaduta", expiresLabel: null, lastConfirmLabel };
  }
  const expiresLabel = r.expires_at != null ? `scade tra ${formatDurationShort(r.expires_at - now)}` : null;
  if (r.verified) return { key: "verified", label: "Verificata", expiresLabel, lastConfirmLabel };
  return { key: "active", label: "Attiva", expiresLabel, lastConfirmLabel };
}

/** Distanza in metri (haversine) tra due punti. */
export function distanceMeters(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
