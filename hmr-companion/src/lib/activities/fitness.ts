/**
 * Carico di allenamento e curva Forma/Fatica/Fitness (modello Banister / "PMC").
 *
 * - Carico per attività: TRIMP di Banister se c'è la frequenza cardiaca,
 *   altrimenti una stima documentata da durata, ritmo e dislivello.
 * - Fitness (CTL) = media esponenziale a 42 giorni del carico giornaliero.
 * - Fatica (ATL) = media esponenziale a 7 giorni.
 * - Forma (TSB) = CTL - ATL.
 *
 * Funzioni pure; i giorni sono chiavi "YYYY-MM-DD" in UTC.
 */

export const CTL_DAYS = 42;
export const ATL_DAYS = 7;
const DAY_MS = 86_400_000;

export type LoadInput = {
  sport: string;
  distance_m: number;
  elev_gain_m: number;
  moving_time_s: number | null;
  /** Opzionali: se presenti si usa il TRIMP vero. */
  avg_hr?: number | null;
  max_hr?: number | null;
  rest_hr?: number | null;
};

export type LoadResult = { load: number; method: "trimp" | "estimate" };

/**
 * Velocità di riferimento (km/h "equivalenti piani") di uno sforzo moderato e
 * metri di dislivello che equivalgono a 1 km piano (regola di Naismith: 100 m = 1 km a piedi).
 */
const SPORT_PROFILE: Record<string, { refKmh: number; vertPerKm: number }> = {
  run: { refKmh: 10, vertPerKm: 100 },
  trail_run: { refKmh: 9, vertPerKm: 100 },
  walk: { refKmh: 4.5, vertPerKm: 100 },
  hike: { refKmh: 5, vertPerKm: 100 },
  alpinism: { refKmh: 4.5, vertPerKm: 100 },
  ferrata: { refKmh: 4, vertPerKm: 100 },
  snowshoe: { refKmh: 4, vertPerKm: 100 },
  ski: { refKmh: 5, vertPerKm: 100 },
  nordic: { refKmh: 9, vertPerKm: 100 },
  road: { refKmh: 25, vertPerKm: 200 },
  gravel: { refKmh: 20, vertPerKm: 200 },
  mtb: { refKmh: 15, vertPerKm: 150 },
  ebike: { refKmh: 18, vertPerKm: 400 },
  bikepacking: { refKmh: 16, vertPerKm: 200 },
};
const DEFAULT_PROFILE = { refKmh: 8, vertPerKm: 100 };

/** TRIMP di Banister (coefficienti maschili, standard): min * HRr * 0.64 * e^(1.92 * HRr). */
export function banisterTrimp(durationMin: number, avgHr: number, restHr: number, maxHr: number): number {
  const range = Math.max(1, maxHr - restHr);
  const hrr = Math.min(1, Math.max(0, (avgHr - restHr) / range));
  return durationMin * hrr * 0.64 * Math.exp(1.92 * hrr);
}

/**
 * Stima senza cardio: dalla velocità "equivalente" (distanza + dislivello/vertPerKm)
 * rispetto al ritmo di riferimento dello sport si ricava una frequenza cardiaca di riserva
 * fittizia HRr = 0.35 + 0.35 * r (r = ritmo relativo, 0.4-1.6), poi si applica la stessa formula TRIMP.
 * Un'ora a ritmo di riferimento vale circa 100 punti.
 */
export function estimateLoad(a: LoadInput): number {
  const p = SPORT_PROFILE[a.sport] ?? DEFAULT_PROFILE;
  const effKm = Math.max(0, a.distance_m) / 1000 + Math.max(0, a.elev_gain_m) / p.vertPerKm;
  let hours = a.moving_time_s != null && a.moving_time_s > 0 ? a.moving_time_s / 3600 : effKm / p.refKmh;
  if (!(hours > 0)) return 0;
  hours = Math.min(hours, 30);
  const r = Math.min(1.6, Math.max(0.4, effKm / hours / p.refKmh));
  const hrr = 0.35 + 0.35 * r;
  return hours * 60 * hrr * 0.64 * Math.exp(1.92 * hrr);
}

export function activityLoad(a: LoadInput): LoadResult {
  if (a.avg_hr && a.avg_hr > 30 && a.moving_time_s && a.moving_time_s > 0) {
    const max = a.max_hr && a.max_hr > a.avg_hr ? a.max_hr : 190;
    const rest = a.rest_hr && a.rest_hr < a.avg_hr ? a.rest_hr : 55;
    return { load: banisterTrimp(a.moving_time_s / 60, a.avg_hr, rest, max), method: "trimp" };
  }
  return { load: estimateLoad(a), method: "estimate" };
}

export function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function dayStartMs(key: string): number {
  return Date.parse(`${key}T00:00:00Z`);
}

export type FormZone = "transition" | "fresh" | "neutral" | "productive" | "risk";

export const FORM_ZONES: { zone: FormZone; min: number; max: number; label: string; color: string }[] = [
  { zone: "risk", min: -Infinity, max: -25, label: "Rischio sovraccarico", color: "#ef4444" },
  { zone: "productive", min: -25, max: -10, label: "Carico alto", color: "#f59e0b" },
  { zone: "neutral", min: -10, max: 0, label: "Neutro", color: "#94a3b8" },
  { zone: "fresh", min: 0, max: 20, label: "Fresco", color: "#22c55e" },
  { zone: "transition", min: 20, max: Infinity, label: "Scarico", color: "#94a3b8" },
];

export function formZone(tsb: number): (typeof FORM_ZONES)[number] {
  return FORM_ZONES.find((z) => tsb >= z.min && tsb < z.max) ?? FORM_ZONES[2];
}

export type FitnessDay = { d: string; load: number; ctl: number; atl: number; tsb: number };

/**
 * Serie giornaliera. `loads` = carico totale per giorno. Il calcolo parte dal primo giorno con
 * carico (riscaldamento) e restituisce solo gli ultimi `days` giorni fino a `endDay` incluso.
 */
export function fitnessSeries(loads: Map<string, number>, endDay: string, days = 180): FitnessDay[] {
  const end = dayStartMs(endDay);
  const outStart = end - (days - 1) * DAY_MS;
  let first = Infinity;
  for (const k of loads.keys()) first = Math.min(first, dayStartMs(k));
  if (!Number.isFinite(first)) first = outStart;
  const start = Math.min(first, outStart);
  const kc = 1 - Math.exp(-1 / CTL_DAYS);
  const ka = 1 - Math.exp(-1 / ATL_DAYS);
  let ctl = 0;
  let atl = 0;
  const out: FitnessDay[] = [];
  for (let t = start; t <= end; t += DAY_MS) {
    const d = dayKey(t);
    const load = loads.get(d) ?? 0;
    ctl += (load - ctl) * kc;
    atl += (load - atl) * ka;
    if (t >= outStart) {
      out.push({ d, load: round1(load), ctl: round1(ctl), atl: round1(atl), tsb: round1(ctl - atl) });
    }
  }
  return out;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Lunedì (UTC) della settimana che contiene `ms`, come chiave giorno. */
export function weekStartKey(ms: number): string {
  const d = new Date(dayStartMs(dayKey(ms)));
  const dow = (d.getUTCDay() + 6) % 7;
  return dayKey(d.getTime() - dow * DAY_MS);
}

/**
 * Serie di settimane consecutive con almeno un'attività. La settimana corrente, se ancora vuota,
 * non interrompe la serie (si può ancora allenarsi).
 */
export function weekStreak(activityTimes: number[], now: number): { current: number; longest: number } {
  const weeks = new Set(activityTimes.map(weekStartKey));
  const WEEK = 7 * DAY_MS;
  let cursor = dayStartMs(weekStartKey(now));
  if (!weeks.has(dayKey(cursor))) cursor -= WEEK;
  let current = 0;
  while (weeks.has(dayKey(cursor))) {
    current++;
    cursor -= WEEK;
  }
  const sorted = [...weeks].map(dayStartMs).sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  for (let i = 0; i < sorted.length; i++) {
    run = i > 0 && sorted[i] - sorted[i - 1] === WEEK ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  return { current, longest };
}
