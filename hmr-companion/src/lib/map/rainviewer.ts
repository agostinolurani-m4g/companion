/**
 * Radar precipitazioni RainViewer (API pubblica gratuita).
 *
 * Limiti dell'API gratuita verificati sul servizio:
 * - solo fotogrammi passati (ultime ~2 ore, uno ogni 10 min), nessun nowcast;
 * - immagini fino allo zoom 7: oltre arriva un riquadro "Zoom Level Not Supported",
 *   quindi la sorgente va dichiarata con maxzoom 7 e MapLibre ingrandisce da sé.
 */

export const RADAR_API_URL = "https://api.rainviewer.com/public/weather-maps.json";
/** Zoom massimo servito dall'API gratuita. */
export const RADAR_MAX_ZOOM = 7;
/** Ogni quanto ricaricare l'elenco dei fotogrammi (ms). */
export const RADAR_REFRESH_MS = 5 * 60_000;
/** Oltre quest'età l'ultimo fotogramma è considerato vecchio (min). */
export const RADAR_STALE_MIN = 30;

export type RadarFrame = {
  /** Istante della scansione, secondi epoch UTC. */
  time: number;
  path: string;
};

export type RadarFrames = {
  host: string;
  frames: RadarFrame[];
};

type WeatherMapsJson = {
  host?: unknown;
  radar?: { past?: unknown; nowcast?: unknown };
};

function isFrame(v: unknown): v is RadarFrame {
  const f = v as RadarFrame | null;
  return !!f && typeof f.time === "number" && Number.isFinite(f.time) && typeof f.path === "string" && f.path.startsWith("/");
}

/** Fotogrammi in ordine di tempo (passati + eventuale nowcast), senza duplicati. */
export function parseRadarFrames(json: unknown): RadarFrames | null {
  const j = json as WeatherMapsJson | null;
  if (!j || typeof j !== "object") return null;
  const host = typeof j.host === "string" && /^https:\/\//.test(j.host) ? j.host.replace(/\/$/, "") : "https://tilecache.rainviewer.com";
  const all = [
    ...(Array.isArray(j.radar?.past) ? j.radar.past : []),
    ...(Array.isArray(j.radar?.nowcast) ? j.radar.nowcast : []),
  ].filter(isFrame);
  if (!all.length) return null;
  const seen = new Set<number>();
  const frames = all
    .sort((a, b) => a.time - b.time)
    .filter((f) => (seen.has(f.time) ? false : (seen.add(f.time), true)));
  return { host, frames };
}

let cached: { value: RadarFrames; at: number } | null = null;

/** Elenco fotogrammi; tenuto in memoria poco meno dell'intervallo di aggiornamento. */
export async function fetchRadarFrames(force = false): Promise<RadarFrames | null> {
  const now = Date.now();
  if (!force && cached && now - cached.at < RADAR_REFRESH_MS - 30_000) return cached.value;
  try {
    const res = await fetch(RADAR_API_URL, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) return null;
    const value = parseRadarFrames(await res.json());
    if (!value) return null;
    cached = { value, at: now };
    return value;
  } catch {
    return null;
  }
}

/** Template tile: 256 px, schema colori 2 (Universal Blue), smussato, neve distinta. */
export function radarTilesUrl(host: string, path: string): string {
  return `${host}${path}/256/{z}/{x}/{y}/2/1_1.png`;
}

/** Età del fotogramma in minuti interi (mai negativa). */
export function radarAgeMin(frameTimeSec: number, nowMs: number): number {
  return Math.max(0, Math.round((nowMs - frameTimeSec * 1000) / 60_000));
}

export function radarAgeText(frameTimeSec: number, nowMs: number): string {
  const m = radarAgeMin(frameTimeSec, nowMs);
  if (m < 1) return "adesso";
  if (m < 60) return `${m} min fa`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min fa` : `${h} h fa`;
}

/** Ora locale HH:MM della scansione. */
export function radarClock(frameTimeSec: number): string {
  return new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(frameTimeSec * 1000));
}

export function isRadarStale(frames: RadarFrames | null, nowMs: number): boolean {
  const last = frames?.frames.at(-1);
  return !last || radarAgeMin(last.time, nowMs) > RADAR_STALE_MIN;
}

/** Legenda dello schema "Universal Blue" (tabella colori ufficiale RainViewer). */
export const RADAR_RAIN_LEGEND: readonly { label: string; color: string }[] = [
  { label: "debole", color: "#c2b482" },
  { label: "leggera", color: "#88ddee" },
  { label: "moderata", color: "#009ad5" },
  { label: "intensa", color: "#004a70" },
  { label: "forte", color: "#ffb700" },
  { label: "temporale", color: "#ff4400" },
  { label: "grandine", color: "#a80000" },
];

export const RADAR_SNOW_LEGEND: readonly { label: string; color: string }[] = [
  { label: "neve debole", color: "#c6ffff" },
  { label: "neve", color: "#85c5ff" },
  { label: "neve forte", color: "#3878ff" },
];
