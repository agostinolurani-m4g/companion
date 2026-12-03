import type { MeteoAlarmWarningDto } from "@/lib/mountain-weather/types";

/**
 * Allerte MeteoAlarm per i paesi alpini extra-Italia (l'Italia è già in `conditions.ts`).
 * Feed: https://feeds.meteoalarm.org/api/v1/warnings/feeds-<paese> (JSON/CAP).
 */
export type MaCountryId = "AT" | "DE" | "FR" | "SI" | "CH";

type Bbox = [number, number, number, number]; // [w, s, e, n]

type AreaRule = { code: string; name: string; bbox: Bbox };

export type MaCountry = {
  id: MaCountryId;
  feed: string;
  label: string;
  /** Lingue preferite per il testo (prefisso BCP 47), in ordine; l'italiano ha sempre priorità se presente. */
  langs: string[];
  /** Riquadro nazionale grossolano: filtro rapido prima delle aree. */
  bbox: Bbox;
  /** Aree identificate da EMMA_ID/NUTS3 con riquadro approssimato. Se assente, si usa il poligono CAP. */
  areas: AreaRule[] | null;
  geocode: "EMMA_ID" | "NUTS3" | null;
};

export const MA_FEED_BASE = "https://feeds.meteoalarm.org/api/v1/warnings/feeds-";

export const MA_COUNTRIES: MaCountry[] = [
  {
    id: "AT",
    feed: "austria",
    label: "Austria (GeoSphere Austria)",
    langs: ["de", "en"],
    bbox: [9.5, 46.35, 15.1, 48.2],
    geocode: "EMMA_ID",
    // l'EMMA_ID austriaco è per distretto (ATnNN): qui si raggruppa per Land (prima cifra) con riquadri approssimati
    areas: [
      { code: "AT8", name: "Vorarlberg", bbox: [9.53, 46.84, 10.24, 47.6] },
      { code: "AT7", name: "Tirolo", bbox: [10.1, 46.65, 12.9, 47.58] },
      { code: "AT5", name: "Salisburghese", bbox: [12.0, 46.93, 13.8, 48.1] },
      { code: "AT2", name: "Carinzia", bbox: [12.5, 46.37, 15.1, 47.15] },
      { code: "AT6", name: "Stiria", bbox: [13.55, 46.6, 16.2, 47.85] },
      { code: "AT4", name: "Alta Austria", bbox: [12.7, 47.45, 14.9, 48.8] },
    ],
  },
  {
    id: "DE",
    feed: "germany",
    label: "Germania (DWD)",
    langs: ["de", "en"],
    bbox: [9.9, 47.25, 13.2, 48.1],
    geocode: "EMMA_ID",
    // Landkreis delle Alpi bavaresi, riquadri approssimati
    areas: [
      { code: "DE330", name: "Oberallgäu", bbox: [9.95, 47.27, 10.55, 47.75] },
      { code: "DE239", name: "Ostallgäu", bbox: [10.3, 47.4, 10.95, 47.95] },
      { code: "DE195", name: "Garmisch-Partenkirchen", bbox: [10.85, 47.35, 11.5, 47.75] },
      { code: "DE371", name: "Bad Tölz-Wolfratshausen", bbox: [11.3, 47.5, 11.85, 47.95] },
      { code: "DE293", name: "Miesbach", bbox: [11.6, 47.5, 12.0, 47.85] },
      { code: "DE029", name: "Rosenheim", bbox: [11.95, 47.5, 12.35, 47.95] },
      { code: "DE288", name: "Traunstein", bbox: [12.3, 47.6, 12.8, 48.1] },
      { code: "DE183", name: "Berchtesgadener Land", bbox: [12.7, 47.45, 13.15, 47.8] },
    ],
  },
  {
    id: "FR",
    feed: "france",
    label: "Francia (Météo-France)",
    langs: ["fr", "en"],
    bbox: [4.75, 43.5, 7.75, 46.45],
    geocode: "NUTS3",
    areas: [
      { code: "FR718", name: "Haute-Savoie", bbox: [5.8, 45.7, 7.05, 46.42] },
      { code: "FR717", name: "Savoie", bbox: [5.6, 45.05, 7.18, 45.95] },
      { code: "FR714", name: "Isère", bbox: [4.75, 44.7, 6.35, 45.6] },
      { code: "FR822", name: "Hautes-Alpes", bbox: [5.45, 44.2, 7.1, 45.15] },
      { code: "FR821", name: "Alpes-de-Haute-Provence", bbox: [5.5, 43.65, 6.95, 44.62] },
      { code: "FR823", name: "Alpes-Maritimes", bbox: [6.6, 43.5, 7.72, 44.37] },
    ],
  },
  {
    id: "SI",
    feed: "slovenia",
    label: "Slovenia (ARSO)",
    langs: ["sl", "en"],
    bbox: [13.3, 45.4, 16.6, 46.9],
    geocode: null,
    areas: null,
  },
  {
    id: "CH",
    feed: "switzerland",
    label: "Svizzera (MeteoSvizzera)",
    langs: ["de", "fr", "en"],
    bbox: [5.9, 45.8, 10.6, 47.9],
    geocode: null,
    areas: null,
  },
];

const AWARENESS_TYPE_IT: Record<string, string> = {
  "1": "Vento",
  "2": "Neve/ghiaccio",
  "3": "Temporali",
  "4": "Nebbia",
  "5": "Temperature elevate",
  "6": "Temperature basse",
  "7": "Eventi costieri",
  "8": "Incendi boschivi",
  "9": "Valanghe",
  "10": "Pioggia",
  "12": "Alluvioni",
  "13": "Pioggia/alluvione",
};
const COLOR_IT = { yellow: "gialla", orange: "arancione", red: "rossa" } as const;

/** Allerta grezza e compatta, adatta alla cache SQLite (solo aree rilevanti). */
export type MaRawWarning = {
  id: string;
  level: 2 | 3 | 4;
  type_code: string;
  type_label: string;
  language: string;
  text: string | null;
  onset: string | null;
  expires: string | null;
  sent: string | null;
  web: string | null;
  sender: string | null;
  /** Aree: codice (EMMA/NUTS3) o poligoni "lat,lng lat,lng …". */
  areas: { code: string | null; name: string; polygons: string[] }[];
};

type Info = {
  language?: string;
  area?: { areaDesc?: string; polygon?: string[]; geocode?: { value?: string; valueName?: string }[] }[];
  headline?: string;
  description?: string;
  onset?: string;
  expires?: string;
  senderName?: string;
  parameter?: { value?: string; valueName?: string }[];
  web?: string;
};
type Raw = { alert?: { identifier?: string; msgType?: string; status?: string; sent?: string; references?: string; info?: Info[] } };

function pickInfo(infos: Info[], langs: string[]): Info | undefined {
  const order = ["it", ...langs];
  for (const l of order) {
    const hit = infos.find((i) => i.language?.toLowerCase().startsWith(l));
    if (hit) return hit;
  }
  return infos[0];
}

/**
 * Filtra il feed MeteoAlarm di un paese: tiene le allerte attive di livello ≥ giallo, non annullate
 * né sostituite, limitate alle aree d'interesse (codici configurati) o, per i paesi a poligoni, a tutte.
 */
export function parseMeteoAlarmCountry(json: unknown, country: MaCountry, now: number): MaRawWarning[] {
  const warnings = ((json ?? {}) as { warnings?: Raw[] }).warnings ?? [];
  const superseded = new Set<string>();
  for (const w of warnings) {
    for (const ref of (w.alert?.references ?? "").split(/\s+/)) {
      const id = ref.split(",")[1];
      if (id) superseded.add(id);
    }
  }
  const wanted = country.areas ? new Set(country.areas.map((a) => a.code)) : null;
  // il codice austriaco è a livello di Land: confronto sul prefisso
  const matchesCode = (code: string) =>
    !!wanted && [...wanted].some((w) => (country.id === "AT" ? code.startsWith(w) : code === w));

  const out: MaRawWarning[] = [];
  for (const w of warnings) {
    const a = w.alert;
    if (!a?.identifier || a.status !== "Actual" || a.msgType === "Cancel" || superseded.has(a.identifier)) continue;
    const info = pickInfo(a.info ?? [], country.langs);
    if (!info) continue;
    const expires = info.expires ? Date.parse(info.expires) : NaN;
    if (!Number.isFinite(expires) || expires <= now) continue;
    const param = (n: string) => info.parameter?.find((p) => p.valueName === n)?.value ?? "";
    const lvl = Number(param("awareness_level").split(";")[0]);
    if (!(lvl >= 2 && lvl <= 4)) continue;
    const typeCode = param("awareness_type").split(";")[0].trim();
    const typeLabel = AWARENESS_TYPE_IT[typeCode] ?? (param("awareness_type").split(";")[1]?.trim() || "Meteo");

    const areas: MaRawWarning["areas"] = [];
    for (const ar of info.area ?? []) {
      if (country.geocode) {
        const g = ar.geocode?.find((x) => x.valueName === country.geocode);
        if (g?.value && matchesCode(g.value)) areas.push({ code: g.value, name: ar.areaDesc ?? g.value, polygons: [] });
      } else if (ar.polygon?.length) {
        areas.push({ code: null, name: ar.areaDesc ?? "", polygons: ar.polygon });
      }
    }
    if (!areas.length) continue;
    const text = [info.headline, info.description]
      .map((s) => (s ?? "").replace(/\(DISCLAIMER[\s\S]*$/i, "").replace(/\s+/g, " ").trim())
      .filter((s, i, arr) => s && arr.indexOf(s) === i)
      .join(" — ");
    out.push({
      id: a.identifier,
      level: lvl as 2 | 3 | 4,
      type_code: typeCode,
      type_label: typeLabel,
      language: info.language ?? country.langs[0],
      text: text || null,
      onset: info.onset ?? null,
      expires: info.expires ?? null,
      sent: a.sent ?? null,
      web: info.web ?? null,
      sender: info.senderName ?? null,
      areas,
    });
  }
  return out;
}

/** Punto in poligono CAP ("lat,lng lat,lng …"). */
export function pointInCapPolygon(lat: number, lng: number, polygon: string): boolean {
  const pts = polygon
    .trim()
    .split(/\s+/)
    .map((p) => p.split(",").map(Number))
    .filter((p) => p.length === 2 && p.every(Number.isFinite));
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i];
    const [yj, xj] = pts[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function inBbox(lat: number, lng: number, [w, s, e, n]: Bbox): boolean {
  return lng >= w && lng <= e && lat >= s && lat <= n;
}

/** Paese MeteoAlarm (extra-Italia) il cui riquadro contiene il punto, se la zona è coperta. */
export function maCountriesForPoint(lat: number, lng: number): MaCountry[] {
  return MA_COUNTRIES.filter((c) => {
    if (!inBbox(lat, lng, c.bbox)) return false;
    return c.areas ? c.areas.some((a) => inBbox(lat, lng, a.bbox)) : true;
  });
}

const COLORS = ["yellow", "orange", "red"] as const;

/** Allerte che riguardano il punto, accorpate per (tipo, livello, validità) con l'elenco delle aree. */
export function warningsForPoint(
  raw: MaRawWarning[],
  country: MaCountry,
  lat: number,
  lng: number,
  now: number,
): MeteoAlarmWarningDto[] {
  const wantedCodes = new Set<string>();
  const nameByCode = new Map<string, string>();
  for (const a of country.areas ?? []) {
    if (inBbox(lat, lng, a.bbox)) {
      wantedCodes.add(a.code);
      nameByCode.set(a.code, a.name);
    }
  }
  const groups = new Map<string, MeteoAlarmWarningDto>();
  for (const w of raw) {
    if (w.expires && Date.parse(w.expires) <= now) continue;
    const hit = w.areas.filter((a) =>
      a.code
        ? [...wantedCodes].some((c) => (country.id === "AT" ? a.code!.startsWith(c) : a.code === c))
        : a.polygons.some((p) => pointInCapPolygon(lat, lng, p)),
    );
    if (!hit.length) continue;
    const names = [...new Set(hit.map((a) => a.name).filter(Boolean))];
    const key = `${w.type_code}|${w.level}|${w.onset}|${w.expires}|${w.language}`;
    const color = COLORS[w.level - 2];
    const prev = groups.get(key);
    if (prev) {
      const merged = [...new Set([...prev.area_name.split(" · "), ...names])];
      prev.area_name = merged.join(" · ");
      continue;
    }
    groups.set(key, {
      level: w.level,
      color,
      title: `Allerta ${COLOR_IT[color]} · ${w.type_label}`,
      text: w.text,
      language: w.language,
      area_name: names.join(" · ") || country.label,
      onset: w.onset,
      expires: w.expires,
      sent: w.sent,
      web: w.web,
      sender: w.sender ?? country.label,
    });
  }
  return [...groups.values()]
    .map((g) => {
      // elenchi lunghi di distretti: tronca
      const parts = g.area_name.split(" · ");
      return parts.length > 4 ? { ...g, area_name: `${parts.slice(0, 4).join(" · ")} e altre ${parts.length - 4}` } : g;
    })
    .sort((x, y) => y.level - x.level || (x.onset ?? "").localeCompare(y.onset ?? ""));
}
