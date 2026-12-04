/**
 * Funzioni pure per la pagina SOS: formati di coordinate, messaggio di emergenza,
 * link SMS/WhatsApp, paese approssimato e numeri utili. Nessuna dipendenza da DB o browser:
 * si importa sia lato client sia lato server.
 */

export type SosFix = {
  lat: number;
  lng: number;
  /** Quota in metri (può mancare). */
  alt?: number | null;
  /** Precisione orizzontale ± in metri. */
  acc?: number | null;
  /** Istante del fix (ms epoch). */
  ts: number;
};

/** Oltre questa precisione (m) il fix è da considerare poco affidabile. */
export const POOR_ACCURACY_M = 50;

// ---------------------------------------------------------------- coordinate

/** Gradi decimali con 5 cifre (circa 1 m). */
export function toDecimal(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/** Singolo valore in gradi/primi/secondi, es. `45°30′12.3″N`. */
export function toDMS(v: number, axis: "lat" | "lng"): string {
  const hemi = axis === "lat" ? (v >= 0 ? "N" : "S") : v >= 0 ? "E" : "W";
  const a = Math.abs(v);
  let d = Math.floor(a);
  let m = Math.floor((a - d) * 60);
  let s = Math.round(((a - d) * 60 - m) * 60 * 10) / 10;
  if (s >= 60) {
    s = 0;
    m += 1;
  }
  if (m >= 60) {
    m = 0;
    d += 1;
  }
  return `${d}°${m}′${s.toFixed(1)}″${hemi}`;
}

export function toDMSPair(lat: number, lng: number): string {
  return `${toDMS(lat, "lat")} ${toDMS(lng, "lng")}`;
}

export type UTM = { zone: number; band: string; easting: number; northing: number; text: string };

const UTM_BANDS = "CDEFGHJKLMNPQRSTUVWX";

/** UTM WGS84 (formule di Snyder). Valido tra 80°S e 84°N; fuori range restituisce null. */
export function toUTM(lat: number, lng: number): UTM | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -80 || lat > 84) return null;
  const lon = ((((lng + 180) % 360) + 360) % 360) - 180;
  let zone = Math.floor((lon + 180) / 6) + 1;
  // Eccezioni di Norvegia e Svalbard.
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32;
  if (lat >= 72 && lat < 84) {
    if (lon >= 0 && lon < 9) zone = 31;
    else if (lon >= 9 && lon < 21) zone = 33;
    else if (lon >= 21 && lon < 33) zone = 35;
    else if (lon >= 33 && lon < 42) zone = 37;
  }
  const band = UTM_BANDS[Math.min(19, Math.max(0, Math.floor((lat + 80) / 8)))];
  const lon0 = (zone - 1) * 6 - 180 + 3;

  const a = 6378137;
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;
  const phi = (lat * Math.PI) / 180;
  const sin = Math.sin(phi);
  const cos = Math.cos(phi);
  const tan = Math.tan(phi);
  const N = a / Math.sqrt(1 - e2 * sin * sin);
  const T = tan * tan;
  const C = ep2 * cos * cos;
  const A = ((lon - lon0) * Math.PI * cos) / 180;
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const M =
    a *
    ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
      ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
      ((35 * e6) / 3072) * Math.sin(6 * phi));
  const easting =
    k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
  let northing =
    k0 *
    (M +
      N * tan * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
  if (lat < 0) northing += 10_000_000;
  const e = Math.round(easting);
  const n = Math.round(northing);
  return { zone, band, easting: e, northing: n, text: `${zone}${band} E ${e} N ${n}` };
}

// ------------------------------------------------------------------- tempo

/** "aggiornata 12 s fa", "aggiornata 3 min fa", ... */
export function formatFixAge(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return "aggiornata adesso";
  if (s < 60) return `aggiornata ${s} s fa`;
  const m = Math.round(s / 60);
  if (m < 60) return `aggiornata ${m} min fa`;
  const h = Math.floor(m / 60);
  if (h < 24) return `aggiornata ${h} h ${m % 60} min fa`;
  return `aggiornata ${Math.floor(h / 24)} giorni fa`;
}

export function isPoorAccuracy(acc: number | null | undefined): boolean {
  return acc != null && Number.isFinite(acc) && acc > POOR_ACCURACY_M;
}

function hhmm(ts: number): string {
  return new Date(ts).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

// -------------------------------------------------------------- messaggio

export function osmLink(lat: number, lng: number): string {
  const la = lat.toFixed(5);
  const lo = lng.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=16/${la}/${lo}`;
}

/** Messaggio di richiesta di aiuto ai contatti (breve: va bene anche per un SMS). */
export function buildSosMessage(fix: SosFix, note?: string): string {
  const lines = [
    "SOS – ho bisogno di aiuto",
    `Posizione: ${toDecimal(fix.lat, fix.lng)}`,
    toDMSPair(fix.lat, fix.lng),
  ];
  const meta: string[] = [];
  if (fix.alt != null && Number.isFinite(fix.alt)) meta.push(`quota ${Math.round(fix.alt)} m`);
  if (fix.acc != null && Number.isFinite(fix.acc)) meta.push(`precisione ±${Math.round(fix.acc)} m`);
  meta.push(`ore ${hhmm(fix.ts)}`);
  lines.push(meta.join(" · "));
  const clean = note?.trim().slice(0, 200);
  if (clean) lines.push(clean);
  lines.push(osmLink(fix.lat, fix.lng));
  return lines.join("\n");
}

/** Testo per chi chiama il 112: da leggere a voce. */
export function buildSpokenPosition(fix: SosFix): string {
  const utm = toUTM(fix.lat, fix.lng);
  return [
    `Latitudine ${fix.lat.toFixed(5)}, longitudine ${fix.lng.toFixed(5)}`,
    fix.alt != null ? `quota ${Math.round(fix.alt)} metri` : null,
    utm ? `UTM ${utm.text}` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

// ------------------------------------------------------------- SMS / WhatsApp

export function isIosUserAgent(ua: string): boolean {
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua));
}

/** Rimuove spazi e simboli lasciando cifre e un eventuale + iniziale. */
function dialable(n: string): string {
  const t = n.trim().replace(/[^\d+]/g, "");
  return t.startsWith("+") ? `+${t.slice(1).replace(/\+/g, "")}` : t.replace(/\+/g, "");
}

/** URI `sms:` per uno o più numeri. iOS usa `&body=`, Android `?body=`. */
export function smsUri(numbers: string[], body: string, platform: "ios" | "android"): string {
  const list = numbers.map(dialable).filter(Boolean).join(",");
  return `sms:${list}${platform === "ios" ? "&" : "?"}body=${encodeURIComponent(body)}`;
}

/** Link wa.me: senza prefisso internazionale si assume `defaultCc` (Italia). */
export function waLink(phone: string, text: string, defaultCc = "39"): string | null {
  let d = dialable(phone);
  if (!d) return null;
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else d = `${defaultCc}${d}`;
  if (!/^\d{7,15}$/.test(d)) return null;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

// ------------------------------------------------------------ paese / numeri

export type CountryCode = "IT" | "CH" | "AT" | "FR" | "DE" | "SI";
type Poly = [number, number][]; // [lng, lat]

/**
 * Poligoni grossolani (qualche km di errore): servono solo a scegliere i numeri utili.
 * Vicino ai confini si mostrano tutti i paesi nel raggio di BORDER_KM.
 */
const COUNTRY_POLYS: Record<CountryCode, Poly[]> = {
  CH: [
    [[5.96, 46.13], [6.78, 46.42], [7.04, 45.92], [7.86, 45.92], [8.45, 46.27], [8.45, 46.0], [9.0, 45.82], [9.2, 45.83], [9.3, 46.5], [10.1, 46.25], [10.47, 46.55], [10.45, 46.87], [9.53, 47.05], [9.6, 47.55], [8.55, 47.8], [7.6, 47.6], [7.0, 47.35], [6.4, 46.5]],
  ],
  AT: [
    [[9.6, 47.55], [10.45, 46.87], [11.1, 46.95], [12.2, 47.08], [12.45, 46.65], [13.7, 46.52], [14.55, 46.4], [15.0, 46.65], [16.1, 46.65], [16.5, 47.0], [17.1, 47.7], [16.9, 48.0], [16.95, 48.6], [15.0, 49.0], [14.0, 48.6], [13.8, 48.77], [13.0, 48.27], [12.75, 47.7], [13.0, 47.45], [12.2, 47.65], [11.0, 47.4], [10.45, 47.55]],
  ],
  IT: [
    [[7.04, 45.92], [7.86, 45.92], [8.45, 46.27], [8.45, 46.0], [9.0, 45.82], [9.3, 46.5], [10.1, 46.25], [10.47, 46.55], [10.45, 46.87], [11.1, 46.95], [12.2, 47.08], [12.45, 46.65], [13.7, 46.52], [13.6, 45.6], [12.3, 45.3], [12.6, 44.1], [13.6, 43.6], [14.0, 42.3], [16.2, 41.9], [18.5, 40.2], [18.4, 39.8], [16.6, 39.7], [17.1, 38.9], [16.0, 37.9], [15.65, 38.3], [15.7, 40.0], [14.0, 40.7], [12.0, 41.8], [10.5, 42.9], [9.8, 44.0], [8.1, 43.85], [7.5, 43.78], [6.9, 44.2], [6.63, 45.1], [6.86, 45.83]],
    [[12.4, 36.6], [15.7, 36.6], [15.7, 38.3], [12.4, 38.3]],
    [[8.1, 38.9], [9.85, 38.9], [9.85, 41.3], [8.1, 41.3]],
  ],
  FR: [
    [[-4.8, 48.4], [-1.5, 49.7], [2.5, 51.1], [4.2, 50.0], [5.8, 49.5], [8.2, 49.0], [7.6, 47.6], [7.0, 47.35], [6.4, 46.5], [5.96, 46.13], [6.78, 46.42], [7.04, 45.92], [6.86, 45.83], [6.63, 45.1], [6.9, 44.2], [7.5, 43.78], [3.1, 42.43], [-1.8, 43.4], [-1.2, 46.0]],
    [[8.5, 41.35], [9.6, 41.35], [9.6, 43.0], [8.5, 43.0]],
  ],
  DE: [
    [[6.0, 51.9], [7.0, 53.5], [9.0, 54.8], [14.2, 54.0], [14.9, 51.0], [12.1, 50.3], [13.8, 48.77], [13.0, 48.27], [12.75, 47.7], [13.0, 47.45], [12.2, 47.65], [11.0, 47.4], [10.45, 47.55], [9.6, 47.55], [8.55, 47.8], [7.6, 47.6], [8.2, 49.0], [6.4, 49.5], [6.0, 50.0]],
  ],
  SI: [
    [[13.6, 45.6], [13.7, 46.52], [14.55, 46.4], [15.0, 46.65], [16.1, 46.65], [16.4, 46.5], [16.0, 46.2], [15.7, 45.85], [15.3, 45.45], [14.6, 45.5], [14.3, 45.2], [13.6, 45.45]],
  ],
};

/** Distanza entro cui un paese confinante viene mostrato insieme a quello attuale. */
export const BORDER_KM = 15;

function inPoly(lng: number, lat: number, poly: Poly): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distanza minima (km, approssimazione piana) dal punto ai lati del poligono. */
function distToPolyKm(lng: number, lat: number, poly: Poly): number {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const ax = (poly[j][0] - lng) * kx;
    const ay = (poly[j][1] - lat) * ky;
    const bx = (poly[i][0] - lng) * kx;
    const by = (poly[i][1] - lat) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

export type CountryMatch = {
  /** Paese in cui cade il punto (null se fuori da quelli coperti). */
  primary: CountryCode | null;
  /** Tutti i paesi da mostrare: quello attuale più i confinanti entro BORDER_KM. */
  countries: CountryCode[];
  nearBorder: boolean;
};

export function detectCountries(lat: number, lng: number): CountryMatch {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { primary: null, countries: [], nearBorder: false };
  let primary: CountryCode | null = null;
  const near: { c: CountryCode; d: number }[] = [];
  for (const c of Object.keys(COUNTRY_POLYS) as CountryCode[]) {
    let inside = false;
    let d = Infinity;
    for (const poly of COUNTRY_POLYS[c]) {
      if (inPoly(lng, lat, poly)) inside = true;
      d = Math.min(d, distToPolyKm(lng, lat, poly));
    }
    if (inside) primary = c;
    else if (d <= BORDER_KM) near.push({ c, d });
  }
  near.sort((a, b) => a.d - b.d);
  const countries = [...(primary ? [primary] : []), ...near.map((n) => n.c)];
  return { primary, countries, nearBorder: near.length > 0 };
}

export type CountryNumbers = {
  code: CountryCode | "EU";
  name: string;
  numbers: { number: string; label: string }[];
};

export const COUNTRY_NUMBERS: Record<CountryCode | "EU", CountryNumbers> = {
  IT: {
    code: "IT",
    name: "Italia",
    numbers: [
      { number: "112", label: "Numero unico di emergenza: chiedi il Soccorso Alpino" },
      { number: "118", label: "Emergenza sanitaria" },
    ],
  },
  CH: {
    code: "CH",
    name: "Svizzera",
    numbers: [
      { number: "144", label: "Emergenza sanitaria" },
      { number: "1414", label: "Rega – soccorso aereo" },
      { number: "112", label: "Numero di emergenza europeo" },
    ],
  },
  AT: {
    code: "AT",
    name: "Austria",
    numbers: [
      { number: "140", label: "Soccorso alpino (Bergrettung)" },
      { number: "112", label: "Numero di emergenza europeo" },
    ],
  },
  FR: {
    code: "FR",
    name: "Francia",
    numbers: [
      { number: "112", label: "Emergenza: in montagna smista al soccorso (PGHM/CRS)" },
      { number: "15", label: "SAMU – emergenza sanitaria" },
    ],
  },
  DE: {
    code: "DE",
    name: "Germania",
    numbers: [{ number: "112", label: "Emergenza e soccorso alpino (Bergwacht)" }],
  },
  SI: {
    code: "SI",
    name: "Slovenia",
    numbers: [{ number: "112", label: "Emergenza e soccorso in montagna (GRS)" }],
  },
  EU: {
    code: "EU",
    name: "Altrove",
    numbers: [{ number: "112", label: "Numero di emergenza europeo" }],
  },
};

export const EMERGENCY_112_NOTE = "Il 112 funziona in tutta l'Unione europea e in Svizzera, anche senza credito e con la rete di un altro operatore.";

/** Numeri da mostrare per un punto. Fuori dai paesi coperti: solo 112. */
export function emergencyNumbersFor(lat: number, lng: number): { match: CountryMatch; groups: CountryNumbers[]; note: string } {
  const match = detectCountries(lat, lng);
  const groups = match.countries.length ? match.countries.map((c) => COUNTRY_NUMBERS[c]) : [COUNTRY_NUMBERS.EU];
  return { match, groups, note: EMERGENCY_112_NOTE };
}

// ------------------------------------------------- cache locale (solo browser)

export const SOS_CONTACTS_KEY = "hmr:sos-contacts";
export const SOS_LAST_FIX_KEY = "hmr:sos-last-fix";

export type CachedContact = { id: string; name: string; phone: string | null; email: string | null; app_username: string | null };

export function readCachedContacts(): CachedContact[] {
  try {
    const raw = localStorage.getItem(SOS_CONTACTS_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((c): c is CachedContact => !!c && typeof c === "object" && typeof (c as CachedContact).name === "string")
      .map((c) => ({ id: String(c.id ?? ""), name: c.name, phone: c.phone ?? null, email: c.email ?? null, app_username: c.app_username ?? null }));
  } catch {
    return [];
  }
}

export function writeCachedContacts(list: CachedContact[]): void {
  try {
    localStorage.setItem(
      SOS_CONTACTS_KEY,
      JSON.stringify(list.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email, app_username: c.app_username }))),
    );
  } catch {
    /* storage non disponibile */
  }
}

export function readLastFix(): SosFix | null {
  try {
    const raw = localStorage.getItem(SOS_LAST_FIX_KEY);
    if (!raw) return null;
    const f = JSON.parse(raw) as SosFix;
    return Number.isFinite(f.lat) && Number.isFinite(f.lng) && Number.isFinite(f.ts) ? f : null;
  } catch {
    return null;
  }
}

export function writeLastFix(fix: SosFix): void {
  try {
    localStorage.setItem(SOS_LAST_FIX_KEY, JSON.stringify(fix));
  } catch {
    /* storage non disponibile */
  }
}
