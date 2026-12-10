import { addDaysIso, type ProfilePoint } from "@/lib/multiday";
import { estimateDurationMinExact } from "@/lib/route-time";
import type { UserRouteActivity } from "@/lib/sports";

const DEFAULT_TZ = "Europe/Rome";

/** Fattore soste (foto, cibo, riposi) sul tempo in movimento. */
export const STOP_FACTOR_BIKE = 1.1;
export const STOP_FACTOR_FOOT = 1.15;

const BIKE_ACTIVITIES: readonly UserRouteActivity[] = ["road", "gravel", "mtb", "bikepacking", "ebike"];

/** Differenza (ms) tra l'ora locale del fuso e UTC all'istante dato. */
function tzOffsetMs(instantMs: number, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  });
  const g: Record<string, number> = {};
  for (const p of fmt.formatToParts(new Date(instantMs))) if (p.type !== "literal") g[p.type] = Number(p.value);
  const asUtc = Date.UTC(g.year!, g.month! - 1, g.day!, g.hour! % 24, g.minute!, g.second!);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/** Istante in cui l'orologio del fuso mostra data + ora (gestisce l'ora legale). */
export function zonedDateTime(date: string, time: string, timeZone = DEFAULT_TZ): Date {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!dm || !tm) return new Date(NaN);
  const wall = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]));
  let t = wall - tzOffsetMs(wall, timeZone);
  const off2 = tzOffsetMs(t, timeZone);
  t = wall - off2;
  return new Date(t);
}

function localYmdHm(at: Date, timeZone: string): { date: string; minutes: number } {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  });
  const g: Record<string, string> = {};
  for (const p of fmt.formatToParts(at)) if (p.type !== "literal") g[p.type] = p.value;
  return { date: `${g.year}-${g.month}-${g.day}`, minutes: (Number(g.hour) % 24) * 60 + Number(g.minute) };
}

/** Partenza di default: oggi alle 07:00 se prima delle 06:30 locali, altrimenti domani alle 07:00. */
export function defaultStart(now: Date, timeZone = DEFAULT_TZ): { date: string; time: string } {
  const l = localYmdHm(now, timeZone);
  return { date: l.minutes < 6 * 60 + 30 ? l.date : addDaysIso(l.date, 1), time: "07:00" };
}

export type EtaModel = {
  etaAtKm(km: number): Date;
  /** Ore in movimento (senza soste) tra due km. */
  movingHoursBetween(aKm: number, bKm: number): number;
  /** Giorno della gita (1 = primo) al km indicato. */
  dayAtKm(km: number): number;
  finish: Date;
};

export function buildEtaModel(
  profile: readonly ProfilePoint[],
  activity: UserRouteActivity,
  opts: {
    startDate: string;
    startTime: string;
    overnightKms?: number[];
    paceFactor?: number;
    stopFactor?: number;
    timeZone?: string;
  },
): EtaModel {
  const tz = opts.timeZone ?? DEFAULT_TZ;
  const pace = opts.paceFactor && opts.paceFactor > 0 ? opts.paceFactor : 1;
  const stop = opts.stopFactor && opts.stopFactor > 0 ? opts.stopFactor : BIKE_ACTIVITIES.includes(activity) ? STOP_FACTOR_BIKE : STOP_FACTOR_FOOT;

  // Tempo cumulato (minuti in movimento) a pezzi di ~500 m.
  const kms: number[] = [0];
  const mins: number[] = [0];
  let acc = 0;
  if (profile.length >= 2) {
    kms[0] = profile[0][3];
    let anchor = 0;
    for (let i = 1; i < profile.length; i++) {
      if (profile[i][3] - profile[anchor][3] >= 0.5 || i === profile.length - 1) {
        const a = profile[anchor][2];
        const b = profile[i][2];
        const d = a != null && b != null ? b - a : 0;
        const dk = profile[i][3] - profile[anchor][3];
        if (dk > 0) {
          acc += estimateDurationMinExact(activity, dk, Math.max(0, d), Math.max(0, -d));
          kms.push(profile[i][3]);
          mins.push(acc);
        }
        anchor = i;
      }
    }
  }
  const total = kms[kms.length - 1]!;

  const cum = (km: number): number => {
    const k = Math.min(Math.max(Number.isFinite(km) ? km : 0, kms[0]!), total);
    if (kms.length < 2) return 0;
    let lo = 0;
    let hi = kms.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (kms[mid]! < k) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) return mins[0]!;
    const k0 = kms[lo - 1]!;
    const k1 = kms[lo]!;
    const f = k1 > k0 ? (k - k0) / (k1 - k0) : 0;
    return mins[lo - 1]! + f * (mins[lo]! - mins[lo - 1]!);
  };

  const cuts = [...(opts.overnightKms ?? [])]
    .filter((k) => Number.isFinite(k) && k > 0 && k < total)
    .sort((a, b) => a - b);
  const dayStarts: Date[] = [zonedDateTime(opts.startDate, opts.startTime, tz)];
  for (let n = 1; n <= cuts.length; n++) dayStarts.push(zonedDateTime(addDaysIso(opts.startDate, n), opts.startTime, tz));

  const dayAtKm = (km: number): number => {
    let n = 1;
    for (const c of cuts) if (c < km - 1e-9) n++;
    return n;
  };

  const etaAtKm = (km: number): Date => {
    const day = dayAtKm(km);
    const base = day === 1 ? 0 : cuts[day - 2]!;
    const dMin = (cum(km) - cum(base)) * pace * stop;
    return new Date(dayStarts[day - 1]!.getTime() + dMin * 60000);
  };

  return {
    etaAtKm,
    movingHoursBetween: (a, b) => (Math.abs(cum(b) - cum(a)) * pace) / 60,
    dayAtKm,
    finish: etaAtKm(total),
  };
}
