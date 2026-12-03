/**
 * Uscite camptocamp: tipi ed etichette sicuri per il client (niente SQLite qui).
 * Licenza CC-BY-NC-ND 3.0: i testi si mostrano così come sono (lingua originale), con autore e link.
 */

export type C2cOutingRating = "excellent" | "good" | "average" | "poor" | "awful";

export type C2cOutingDto = {
  id: number;
  date: string;
  date_end: string | null;
  title: string;
  lang: string | null;
  author: string | null;
  condition_rating: string | null;
  snow_quality: string | null;
  snow_quantity: string | null;
  avalanche_signs: string[];
  /** Quota della neve in salita / in discesa (m). */
  snow_up_m: number | null;
  snow_down_m: number | null;
  elevation_max_m: number | null;
  height_diff_up_m: number | null;
  ski_rating: string | null;
  access_condition: string | null;
  lift_status: string | null;
  frequentation: string | null;
  partial_trip: boolean;
  /** Testi originali (non tradotti né riassunti: licenza ND). */
  conditions: string | null;
  weather: string | null;
  avalanches: string | null;
  has_track: boolean;
  img_count: number;
  url: string;
  license: string;
  license_url: string | null;
};

export type RouteOutingsPayload = {
  /** Id camptocamp dell'itinerario. */
  c2c_route_id: number;
  total: number;
  outings: C2cOutingDto[];
  fetched_at: number;
};

export const RATING_LABEL: Record<string, string> = {
  excellent: "ottime",
  good: "buone",
  average: "medie",
  poor: "scarse",
  awful: "pessime",
};

export const SNOW_QUALITY_LABEL: Record<string, string> = {
  excellent: "neve ottima",
  good: "neve buona",
  average: "neve media",
  poor: "neve scarsa",
  awful: "neve pessima",
};

export const SNOW_QUANTITY_LABEL: Record<string, string> = {
  excellent: "innevamento ottimo",
  good: "innevamento buono",
  average: "innevamento medio",
  poor: "innevamento scarso",
  awful: "innevamento pessimo",
};

export const AVALANCHE_SIGN_LABEL: Record<string, string> = {
  no: "nessun segnale di pericolo",
  danger_sign: "segnali di pericolo (woom, crepe)",
  recent_avalanche: "valanghe recenti",
  natural_avalanche: "valanghe spontanee",
  accidental_avalanche: "distacco provocato",
};

export const ACCESS_CONDITION_LABEL: Record<string, string> = {
  cleared: "strada pulita",
  snowy: "strada innevata",
  closed_snow: "strada chiusa (neve)",
  closed_cleared: "strada chiusa",
};

export const FREQUENTATION_LABEL: Record<string, string> = {
  quiet: "nessuno",
  some: "poca gente",
  crowded: "affollato",
  overcrowded: "molto affollato",
};

/** Segnali che meritano evidenza (tutto tranne "no"). */
export function hasAvalancheWarning(signs: string[]): boolean {
  return signs.some((s) => s !== "no");
}

/** Colore semantico della valutazione: "ok" | "mid" | "bad" | null. */
export function ratingTone(r: string | null): "ok" | "mid" | "bad" | null {
  if (!r) return null;
  if (r === "excellent" || r === "good") return "ok";
  if (r === "average") return "mid";
  return "bad";
}

/** Id camptocamp dall'URL sorgente di un itinerario (`…/routes/12345[/…]`). */
export function c2cRouteIdFromUrl(url: string | null | undefined): number | null {
  const m = url?.match(/camptocamp\.org\/routes\/(\d+)/);
  return m ? Number(m[1]) : null;
}
