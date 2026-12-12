import type { SnowProviderId } from "@/lib/snow-stations/types";

/** Anagrafica di una stazione, come uscita dai provider. */
export type StationMeta = {
  provider: SnowProviderId;
  code: string;
  name: string;
  lat: number;
  lng: number;
  elevationM: number | null;
  license: string;
  attribution: string;
  sourceUrl: string;
};

/** Ultima lettura di una stazione. */
export type SnowObservation = {
  provider: SnowProviderId;
  code: string;
  /** ms epoch UTC. */
  observedAt: number;
  hsCm: number | null;
  hn24Cm: number | null;
  hn72Cm: number | null;
  taC: number | null;
};

/** Punto di una serie temporale (t in ms epoch UTC). */
export type SeriesPoint = { t: number; hs: number | null; ta: number | null };

const HOUR = 3_600_000;
const UA = "hmr-companion/0.1";

export function stationId(provider: SnowProviderId, code: string): string {
  return `${provider}:${code}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** GET JSON con retry e backoff su 429/5xx. */
export async function fetchJson<T>(url: string, opts: { retries?: number; timeoutMs?: number } = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      });
      if (res.ok) return (await res.json()) as T;
      lastErr = new Error(`HTTP ${res.status} ${url}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) {
      lastErr = e;
    }
    if (i < retries) await sleep(800 * 2 ** i);
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** GET testo con retry e backoff su 429/5xx; `headers` extra (es. Range) e `encoding` per risposte non UTF-8. */
export async function fetchText(
  url: string,
  opts: { retries?: number; timeoutMs?: number; headers?: Record<string, string>; encoding?: string } = {},
): Promise<string> {
  const retries = opts.retries ?? 3;
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "*/*", ...opts.headers },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        return new TextDecoder(opts.encoding ?? "utf-8").decode(buf);
      }
      lastErr = new Error(`HTTP ${res.status} ${url}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) {
      lastErr = e;
    }
    if (i < retries) await sleep(800 * 2 ** i);
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Blocchi `<tag ...>...</tag>` di un XML semplice (senza dipendenze, niente DOM). */
export function xmlBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g");
  const out: string[] = [];
  for (let m = re.exec(xml); m; m = re.exec(xml)) out.push(m[1]);
  return out;
}

/** Testo del primo `<tag>` in un blocco XML (null se assente o vuoto). */
export function xmlText(block: string, tag: string): string | null {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(block);
  const v = m?.[1].trim();
  return v ? v : null;
}

/** Offset (minuti) di Europe/Rome rispetto a UTC all'istante dato. */
function romeOffsetMin(tUtc: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Rome",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(tUtc);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute")) - tUtc) / 60_000;
}

/** Ora locale italiana (con DST) → ms epoch UTC. */
export function romeLocalToUtc(y: number, mo: number, d: number, h: number, mi: number): number {
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  return naive - romeOffsetMin(naive - 3_600_000) * 60_000;
}

/** HS plausibile in cm: piccoli negativi (rumore del sensore) diventano 0, valori assurdi scartati. */
export function cleanHs(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  if (n < -5 || n > 1500) return null;
  return Math.max(0, n);
}

export function cleanTa(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < -60 || n > 50) return null;
  return n;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Neve fresca derivata dalla serie HS: HS attuale meno il minimo delle mediane orarie nella finestra
 * (il minimo, non il valore di `hours` fa, per non perdere la neve caduta dopo un assestamento).
 * Sotto 1 cm è rumore del sensore → 0. Se la serie non copre la finestra restituisce null.
 */
export function deriveNewSnow(series: SeriesPoint[], hours: number): number | null {
  const pts = series.filter((p) => p.hs != null).sort((a, b) => a.t - b.t);
  if (pts.length < 2) return null;
  const end = pts[pts.length - 1].t;
  const start = end - hours * HOUR;
  const win = pts.filter((p) => p.t >= start);
  // copertura: il primo punto non deve distare più di 3 h dall'inizio finestra
  if (win.length < 2 || win[0].t - start > 3 * HOUR) return null;
  const buckets = new Map<number, number[]>();
  for (const p of win) {
    const k = Math.floor(p.t / HOUR);
    const arr = buckets.get(k);
    if (arr) arr.push(p.hs as number);
    else buckets.set(k, [p.hs as number]);
  }
  const keys = [...buckets.keys()].sort((a, b) => a - b);
  const meds = keys.map((k) => median(buckets.get(k) as number[]));
  const cur = meds[meds.length - 1];
  const hn = cur - Math.min(...meds);
  return hn < 1 ? 0 : Math.round(hn);
}

/**
 * Hook opzionale: riceve la serie completa di ogni stazione scaricata (prima che venga ridotta all'ultima lettura).
 * Serve ad alimentare lo storico giornaliero (`snow_station_daily`) senza cambiare i provider.
 */
export const seriesSink: { current: ((provider: SnowProviderId, code: string, series: SeriesPoint[]) => void) | null } = {
  current: null,
};

/** Dalla serie all'ultima lettura (richiede almeno un HS valido); la temperatura vale se entro 2 h. */
export function summarizeSeries(provider: SnowProviderId, code: string, series: SeriesPoint[]): SnowObservation | null {
  if (seriesSink.current && series.length) {
    try {
      seriesSink.current(provider, code, series);
    } catch {
      /* lo storico non deve mai rompere la lettura */
    }
  }
  const withHs = series.filter((p) => p.hs != null).sort((a, b) => a.t - b.t);
  if (!withHs.length) return null;
  const last = withHs[withHs.length - 1];
  const temps = series.filter((p) => p.ta != null && Math.abs(p.t - last.t) <= 2 * HOUR).sort((a, b) => b.t - a.t);
  return {
    provider,
    code,
    observedAt: last.t,
    hsCm: last.hs,
    hn24Cm: deriveNewSnow(series, 24),
    hn72Cm: deriveNewSnow(series, 72),
    taC: temps.length ? temps[0].ta : null,
  };
}

/** Raggruppa punti sparsi per stazione, mantenendo ordine temporale. */
export function pushPoint(map: Map<string, SeriesPoint[]>, code: string, p: SeriesPoint): void {
  const arr = map.get(code);
  if (arr) arr.push(p);
  else map.set(code, [p]);
}

/** Unisce punti con lo stesso istante (HS e temperatura arrivano in righe separate). */
export function mergeByTime(points: SeriesPoint[]): SeriesPoint[] {
  const by = new Map<number, SeriesPoint>();
  for (const p of points) {
    const cur = by.get(p.t);
    if (cur) {
      if (p.hs != null) cur.hs = p.hs;
      if (p.ta != null) cur.ta = p.ta;
    } else by.set(p.t, { ...p });
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}
