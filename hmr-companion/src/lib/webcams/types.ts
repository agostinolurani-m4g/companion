/** Webcam vicine (client-safe: nessun import di SQLite). */

export type WebcamProviderId = "windy" | "odh";

export type WebcamProviderInfo = {
  id: WebcamProviderId;
  /** Testo di attribuzione richiesto dal fornitore. */
  attribution: string;
  /** Link da mostrare insieme all'attribuzione. */
  url: string;
  /** Link opzionale secondario (Windy richiede "add a webcam"). */
  extraLabel?: string;
  extraUrl?: string;
};

export const WEBCAM_PROVIDERS: Record<WebcamProviderId, WebcamProviderInfo> = {
  windy: {
    id: "windy",
    attribution: "Webcams provided by windy.com",
    url: "https://www.windy.com/webcams",
    extraLabel: "Aggiungi una webcam",
    extraUrl: "https://www.windy.com/webcams/add",
  },
  odh: {
    id: "odh",
    attribution: "Webcam: Feratel via Open Data Hub Alto Adige (CC0)",
    url: "https://opendatahub.com/",
  },
};

export type WebcamDto = {
  id: string;
  provider: WebcamProviderId;
  title: string;
  lat: number;
  lng: number;
  elevation_m: number | null;
  distance_km: number;
  /** Immagine di anteprima (Windy: URL con token a scadenza breve). */
  preview_url: string;
  /** Pagina del fornitore / player: l'immagine deve linkare qui. */
  page_url: string;
  attribution: string;
  /** ISO 8601 dell'ultimo aggiornamento noto; null se il fornitore non lo pubblica. */
  updated_at: string | null;
};

export type WebcamsPayload = {
  /** false se nessun fornitore e' utilizzabile. */
  configured: boolean;
  webcams: WebcamDto[];
  providers: WebcamProviderInfo[];
};

/** Distanza in km (haversine), arrotondata a 0,1. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)) * 10) / 10;
}

/** "aggiornata 12 min fa" a partire da un ISO; stringa vuota se non valido. */
export function fmtWebcamAge(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const min = Math.max(0, Math.round((now - t) / 60000));
  if (min < 1) return "aggiornata ora";
  if (min < 60) return `aggiornata ${min} min fa`;
  const h = Math.round(min / 60);
  if (h < 48) return `aggiornata ${h} h fa`;
  return `aggiornata ${Math.round(h / 24)} g fa`;
}
