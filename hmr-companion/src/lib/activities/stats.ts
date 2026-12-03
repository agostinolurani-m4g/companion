import type Database from "better-sqlite3";
import { aggregateBestEfforts, type EffortSummary, type EffortTrack } from "./best-efforts";
import {
  FORM_ZONES,
  activityLoad,
  dayKey,
  dayStartMs,
  fitnessSeries,
  formZone,
  weekStartKey,
  weekStreak,
  type FitnessDay,
} from "./fitness";
import { parseActivityLine, type ActivityRow } from "./store";

const DAY_MS = 86_400_000;

export type SportFamilyId = "run" | "hike" | "bike" | "winter" | "alpine" | "other";

export const FAMILY_LABELS: Record<SportFamilyId, string> = {
  run: "Corsa",
  hike: "Escursionismo",
  bike: "Bici",
  winter: "Sci e neve",
  alpine: "Alpinismo",
  other: "Altro",
};

export function sportFamilyId(sport: string): SportFamilyId {
  switch (sport) {
    case "run":
    case "trail_run":
      return "run";
    case "hike":
    case "walk":
      return "hike";
    case "road":
    case "gravel":
    case "mtb":
    case "ebike":
    case "bikepacking":
      return "bike";
    case "ski":
    case "nordic":
    case "snowshoe":
      return "winter";
    case "alpinism":
    case "ferrata":
      return "alpine";
    default:
      return "other";
  }
}

export type Totals = { n: number; distance_m: number; elev_gain_m: number; moving_time_s: number; load: number };
const zero = (): Totals => ({ n: 0, distance_m: 0, elev_gain_m: 0, moving_time_s: 0, load: 0 });

export type CalendarDay = {
  d: string;
  load: number;
  activities: { id: string; name: string; sport: string; distance_m: number; elev_gain_m: number; moving_time_s: number | null; load: number }[];
};

export type TrainingStats = {
  generated_at: number;
  activities_count: number;
  /** Quante attività hanno gli orari per i record a tempo. */
  coverage: { total: number; with_times: number; load_estimated: number };
  fitness: {
    days: FitnessDay[];
    current: { ctl: number; atl: number; tsb: number; zone: string; zone_label: string } | null;
    zones: { zone: string; min: number | null; max: number | null; label: string; color: string }[];
  };
  calendar: CalendarDay[];
  weekly: ({ week: string } & Totals)[];
  efforts: EffortSummary[];
  streak: { current: number; longest: number };
  totals: {
    year: number;
    this_year: Totals;
    last_year: Totals;
    /** Anno precedente fino allo stesso giorno dell'anno. */
    last_year_same_period: Totals;
    by_family: { family: SportFamilyId; label: string; this_year: Totals; last_year: Totals; last_year_same_period: Totals }[];
  };
};

function add(t: Totals, r: ActivityRow, load: number) {
  t.n++;
  t.distance_m += r.distance_m;
  t.elev_gain_m += r.elev_gain_m;
  t.moving_time_s += r.moving_time_s ?? 0;
  t.load += load;
}

function roundTotals(t: Totals): Totals {
  return { ...t, distance_m: Math.round(t.distance_m), elev_gain_m: Math.round(t.elev_gain_m), load: Math.round(t.load) };
}

export function computeTrainingStats(rows: ActivityRow[], now: number): TrainingStats {
  const year = new Date(now).getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const lastYearStart = Date.UTC(year - 1, 0, 1);
  const samePeriodEnd = Date.UTC(year - 1, new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1);

  const loads = new Map<string, number>();
  const calendarMap = new Map<string, CalendarDay>();
  const weeklyMap = new Map<string, Totals>();
  const famThis = new Map<SportFamilyId, Totals>();
  const famLast = new Map<SportFamilyId, Totals>();
  const famSame = new Map<SportFamilyId, Totals>();
  const tTotals = { this_year: zero(), last_year: zero(), same: zero() };
  const calStart = dayStartMs(dayKey(now)) - 370 * DAY_MS;
  const weekFrom = dayStartMs(weekStartKey(now)) - 25 * 7 * DAY_MS;
  const efforts: EffortTrack[] = [];
  let withTimes = 0;
  let estimated = 0;

  for (const r of rows) {
    if (r.start_time > now + DAY_MS) continue;
    const { load, method } = activityLoad({
      sport: r.sport,
      distance_m: r.distance_m,
      elev_gain_m: r.elev_gain_m,
      moving_time_s: r.moving_time_s,
    });
    if (method === "estimate") estimated++;
    const d = dayKey(r.start_time);
    loads.set(d, (loads.get(d) ?? 0) + load);

    if (r.start_time >= calStart) {
      let cd = calendarMap.get(d);
      if (!cd) calendarMap.set(d, (cd = { d, load: 0, activities: [] }));
      cd.load += load;
      cd.activities.push({
        id: r.id,
        name: r.name,
        sport: r.sport,
        distance_m: Math.round(r.distance_m),
        elev_gain_m: Math.round(r.elev_gain_m),
        moving_time_s: r.moving_time_s,
        load: Math.round(load),
      });
    }
    if (dayStartMs(d) >= weekFrom) {
      const wk = weekStartKey(r.start_time);
      let w = weeklyMap.get(wk);
      if (!w) weeklyMap.set(wk, (w = zero()));
      add(w, r, load);
    }

    const fam = sportFamilyId(r.sport);
    const bucket = (m: Map<SportFamilyId, Totals>) => {
      let t = m.get(fam);
      if (!t) m.set(fam, (t = zero()));
      return t;
    };
    if (r.start_time >= yearStart) {
      add(tTotals.this_year, r, load);
      add(bucket(famThis), r, load);
    } else if (r.start_time >= lastYearStart) {
      add(tTotals.last_year, r, load);
      add(bucket(famLast), r, load);
      if (r.start_time < samePeriodEnd) {
        add(tTotals.same, r, load);
        add(bucket(famSame), r, load);
      }
    }

    const times = r.times_json ? (JSON.parse(r.times_json) as number[]) : null;
    if (times) withTimes++;
    if (r.distance_m > 0) {
      efforts.push({
        id: r.id,
        name: r.name,
        sport: r.sport,
        start_time: r.start_time,
        coords: parseActivityLine(r).coordinates,
        times,
      });
    }
  }

  const days = fitnessSeries(loads, dayKey(now), 180);
  const last = days.at(-1);
  const zone = last ? formZone(last.tsb) : null;
  const weekly: ({ week: string } & Totals)[] = [];
  for (let t = weekFrom; t <= dayStartMs(weekStartKey(now)); t += 7 * DAY_MS) {
    const k = dayKey(t);
    weekly.push({ week: k, ...roundTotals(weeklyMap.get(k) ?? zero()) });
  }

  const families = new Set<SportFamilyId>([...famThis.keys(), ...famLast.keys()]);
  const order = Object.keys(FAMILY_LABELS) as SportFamilyId[];
  return {
    generated_at: now,
    activities_count: rows.length,
    coverage: { total: rows.length, with_times: withTimes, load_estimated: estimated },
    fitness: {
      days,
      current: last && zone ? { ctl: last.ctl, atl: last.atl, tsb: last.tsb, zone: zone.zone, zone_label: zone.label } : null,
      zones: FORM_ZONES.map((z) => ({
        zone: z.zone,
        min: Number.isFinite(z.min) ? z.min : null,
        max: Number.isFinite(z.max) ? z.max : null,
        label: z.label,
        color: z.color,
      })),
    },
    calendar: [...calendarMap.values()]
      .map((c) => ({ ...c, load: Math.round(c.load) }))
      .sort((a, b) => a.d.localeCompare(b.d)),
    weekly,
    efforts: aggregateBestEfforts(efforts, now),
    streak: weekStreak(rows.map((r) => r.start_time), now),
    totals: {
      year,
      this_year: roundTotals(tTotals.this_year),
      last_year: roundTotals(tTotals.last_year),
      last_year_same_period: roundTotals(tTotals.same),
      by_family: order
        .filter((f) => families.has(f))
        .map((f) => ({
          family: f,
          label: FAMILY_LABELS[f],
          this_year: roundTotals(famThis.get(f) ?? zero()),
          last_year: roundTotals(famLast.get(f) ?? zero()),
          last_year_same_period: roundTotals(famSame.get(f) ?? zero()),
        })),
    },
  };
}

const cache = new Map<string, { sig: string; stats: TrainingStats; day: string }>();

/** Statistiche dell'utente, memoizzate finché non cambiano attività/ultimo import. */
export function getTrainingStats(db: Database.Database, owner: string, now = Date.now()): TrainingStats {
  const sig = db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(MAX(created_at),0) AS c, COALESCE(MAX(start_time),0) AS s FROM activities WHERE owner = ?`)
    .get(owner) as { n: number; c: number; s: number };
  const key = `${sig.n}:${sig.c}:${sig.s}`;
  const day = dayKey(now);
  const hit = cache.get(owner);
  if (hit && hit.sig === key && hit.day === day) return hit.stats;
  const rows = db
    .prepare(`SELECT * FROM activities WHERE owner = ? ORDER BY start_time DESC LIMIT 20000`)
    .all(owner) as ActivityRow[];
  const stats = computeTrainingStats(rows, now);
  cache.set(owner, { sig: key, stats, day });
  return stats;
}
