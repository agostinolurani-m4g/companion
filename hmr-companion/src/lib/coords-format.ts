/**
 * Formati di coordinate per la scheda "Cosa c'è qui": decimali, gradi/primi/secondi,
 * UTM, LV95 svizzero (formule approssimate swisstopo, ~1 m) e hash URL della mappa.
 */

export type LngLat = { lng: number; lat: number };

export function formatDecimal(lat: number, lng: number, digits = 5): string {
  return `${lat.toFixed(digits)}, ${lng.toFixed(digits)}`;
}

/** Un valore in gradi/primi/secondi, es. `46°57'08.7"N`. */
export function toDMS(value: number, axis: "lat" | "lng"): string {
  const hemi = axis === "lat" ? (value >= 0 ? "N" : "S") : value >= 0 ? "E" : "W";
  const abs = Math.abs(value);
  let deg = Math.floor(abs);
  let min = Math.floor((abs - deg) * 60);
  let sec = Math.round(((abs - deg) * 60 - min) * 60 * 10) / 10;
  if (sec >= 60) {
    sec = 0;
    min += 1;
  }
  if (min >= 60) {
    min = 0;
    deg += 1;
  }
  return `${deg}°${String(min).padStart(2, "0")}'${sec.toFixed(1).padStart(4, "0")}"${hemi}`;
}

export function formatDMS(lat: number, lng: number): string {
  return `${toDMS(lat, "lat")} ${toDMS(lng, "lng")}`;
}

export type Utm = { zone: number; band: string; easting: number; northing: number };

const BANDS = "CDEFGHJKLMNPQRSTUVWX";

/** UTM (WGS84) con serie di Krüger; precisione sub-metrica. */
export function toUTM(lat: number, lng: number): Utm | null {
  if (!(lat >= -80 && lat <= 84) || !Number.isFinite(lng)) return null;
  let zone = Math.floor((lng + 180) / 6) + 1;
  if (zone > 60) zone = 60;
  if (zone < 1) zone = 1;
  // Eccezioni Norvegia / Svalbard.
  if (lat >= 56 && lat < 64 && lng >= 3 && lng < 12) zone = 32;
  if (lat >= 72 && lat < 84) {
    if (lng >= 0 && lng < 9) zone = 31;
    else if (lng >= 9 && lng < 21) zone = 33;
    else if (lng >= 21 && lng < 33) zone = 35;
    else if (lng >= 33 && lng < 42) zone = 37;
  }
  const lng0 = ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180);
  const a = 6378137;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const n = f / (2 - f);
  const A = (a / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const alpha = [
    n / 2 - (2 / 3) * n ** 2 + (5 / 16) * n ** 3,
    (13 / 48) * n ** 2 - (3 / 5) * n ** 3,
    (61 / 240) * n ** 3,
  ];
  const phi = (lat * Math.PI) / 180;
  const lam = (lng * Math.PI) / 180 - lng0;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - ((2 * Math.sqrt(n)) / (1 + n)) * Math.atanh(((2 * Math.sqrt(n)) / (1 + n)) * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(lam));
  const eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let E = eta;
  let N = xi;
  for (let j = 1; j <= 3; j++) {
    E += alpha[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    N += alpha[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  const easting = 500000 + k0 * A * E;
  let northing = k0 * A * N;
  if (lat < 0) northing += 10000000;
  const band = BANDS[Math.max(0, Math.min(BANDS.length - 1, Math.floor((lat + 80) / 8)))];
  return { zone, band, easting, northing };
}

export function formatUTM(lat: number, lng: number): string | null {
  const u = toUTM(lat, lng);
  if (!u) return null;
  return `${u.zone}${u.band} ${Math.round(u.easting)} ${Math.round(u.northing)}`;
}

export function inSwitzerland(lat: number, lng: number): boolean {
  return lat >= 45.78 && lat <= 47.86 && lng >= 5.9 && lng <= 10.55;
}

/** WGS84 → LV95 (CH1903+), formule approssimate swisstopo. */
export function toLV95(lat: number, lng: number): { e: number; n: number } {
  const p = (lat * 3600 - 169028.66) / 10000;
  const l = (lng * 3600 - 26782.5) / 10000;
  const e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p ** 2 - 44.54 * l ** 3;
  const n =
    1200147.07 + 308807.95 * p + 3745.25 * l ** 2 + 76.63 * p ** 2 - 194.56 * l ** 2 * p + 119.79 * p ** 3;
  return { e, n };
}

export function formatLV95(lat: number, lng: number): string | null {
  if (!inSwitzerland(lat, lng)) return null;
  const { e, n } = toLV95(lat, lng);
  return `E ${Math.round(e)} / N ${Math.round(n)}`;
}

/* ── Hash URL: #map=zoom/lat/lng[/bearing/pitch]&pin=lat,lng ── */

export type MapHash = {
  view?: { zoom: number; lat: number; lng: number; bearing?: number; pitch?: number };
  pin?: { lat: number; lng: number };
};

const validLat = (n: number) => Number.isFinite(n) && n >= -90 && n <= 90;
const validLng = (n: number) => Number.isFinite(n) && n >= -180 && n <= 180;

export function parseMapHash(hash: string): MapHash {
  const out: MapHash = {};
  const raw = hash.replace(/^#/, "");
  for (const part of raw.split("&")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq);
    const val = part.slice(eq + 1);
    if (key === "map") {
      const [z, la, ln, b, p] = val.split("/").map(Number);
      if (Number.isFinite(z) && z >= 0 && z <= 24 && validLat(la) && validLng(ln)) {
        out.view = { zoom: z, lat: la, lng: ln };
        if (Number.isFinite(b)) out.view.bearing = b;
        if (Number.isFinite(p)) out.view.pitch = p;
      }
    } else if (key === "pin") {
      const [la, ln] = val.split(",").map(Number);
      if (validLat(la) && validLng(ln)) out.pin = { lat: la, lng: ln };
    }
  }
  return out;
}

export function formatMapHash(h: MapHash): string {
  const parts: string[] = [];
  if (h.view) {
    const v = h.view;
    const base = [v.zoom.toFixed(2), v.lat.toFixed(5), v.lng.toFixed(5)];
    if ((v.bearing && Math.abs(v.bearing) > 0.5) || (v.pitch && v.pitch > 0.5)) {
      base.push(String(Math.round(v.bearing ?? 0)), String(Math.round(v.pitch ?? 0)));
    }
    parts.push(`map=${base.join("/")}`);
  }
  if (h.pin) parts.push(`pin=${h.pin.lat.toFixed(5)},${h.pin.lng.toFixed(5)}`);
  return parts.length ? `#${parts.join("&")}` : "";
}
