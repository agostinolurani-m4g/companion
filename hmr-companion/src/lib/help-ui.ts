/**
 * Logica pura della pagina "Aiuto qui" (/v2/aiuto): formattazioni, direzione,
 * ricarica per spostamento, età della cache, numero di emergenza.
 */
import { COUNTRY_NUMBERS, detectCountries } from "@/lib/emergency";
import type { HelpNearbyResponse, OpenState } from "@/lib/help-types";

export const HELP_CACHE_KEY = "hmr.v2.help.last";
/** Spostamento oltre il quale si ricarica da soli. */
export const HELP_RELOAD_M = 300;

export type HelpCache = { savedAt: number; data: HelpNearbyResponse };

function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "<10 m", "350 m", "1,2 km", "12 km". */
export function formatDistance(m: number): string {
  if (!Number.isFinite(m) || m < 0) return "";
  if (m < 10) return "<10 m";
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  const km = m / 1000;
  return km < 10 ? `${km.toFixed(1).replace(".", ",")} km` : `${Math.round(km)} km`;
}

const DIRS = ["nord", "nord-est", "est", "sud-est", "sud", "sud-ovest", "ovest", "nord-ovest"];

/** Etichetta di direzione da bearing in gradi: "a nord-est". */
export function bearingLabel(deg: number): string {
  if (!Number.isFinite(deg)) return "";
  const i = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return `a ${DIRS[i]}`;
}

/** Ricarica se non c'è un punto precedente o ci si è spostati più di HELP_RELOAD_M. */
export function shouldReload(prev: { lat: number; lng: number } | null, next: { lat: number; lng: number }, thresholdM = HELP_RELOAD_M): boolean {
  if (!prev) return true;
  return haversineM(prev, next) > thresholdM;
}

/** "adesso", "5 minuti fa", "2 ore fa", "3 giorni fa". */
export function cacheAgeText(savedAt: number, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - savedAt) / 60_000));
  if (min < 1) return "adesso";
  if (min < 60) return min === 1 ? "1 minuto fa" : `${min} minuti fa`;
  const h = Math.round(min / 60);
  if (h < 24) return h === 1 ? "1 ora fa" : `${h} ore fa`;
  const d = Math.round(h / 24);
  return d === 1 ? "1 giorno fa" : `${d} giorni fa`;
}

/** Numero principale da chiamare per un punto (112 se incerto). */
export function primaryEmergencyNumber(lat: number | null | undefined, lng: number | null | undefined): { number: string; label: string; country: string } {
  if (lat == null || lng == null) return { number: "112", label: "Emergenza", country: "Europa" };
  const { primary } = detectCountries(lat, lng);
  const c = COUNTRY_NUMBERS[primary ?? "EU"];
  // Per la Svizzera il 144 è il numero sanitario; il 112 resta valido ovunque ed è il default sicuro.
  const n = c.numbers.find((x) => x.number === "112") ?? c.numbers[0];
  return { number: n.number, label: n.label, country: c.name };
}

export function openPillClass(state: OpenState): string {
  if (state === "open") return "bg-[color:var(--hmr-safe)]/20 text-[color:var(--hmr-safe)]";
  if (state === "closed") return "bg-[color:var(--hmr-danger)]/15 text-[color:var(--hmr-danger)]";
  return "bg-[color:var(--hmr-elev)] text-[color:var(--hmr-muted)]";
}

/** Raggio in testo: "5 km", "2,5 km", "800 m". */
export function formatRadius(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  const km = m / 1000;
  return `${Number.isInteger(km) ? km : km.toFixed(1).replace(".", ",")} km`;
}

export function readHelpCache(raw: string | null): HelpCache | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as HelpCache;
    if (!c || !Number.isFinite(c.savedAt) || !c.data || !Array.isArray(c.data.groups) || !c.data.at) return null;
    return c;
  } catch {
    return null;
  }
}

export function directionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
}

/** Data ISO → "luglio 2023". */
export function formatAsOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("it-IT", { month: "long", year: "numeric" });
}
