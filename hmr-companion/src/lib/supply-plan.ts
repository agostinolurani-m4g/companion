import type { OpenInfo } from "@/lib/help-types";
import type { ProfilePoint } from "@/lib/multiday";
import { evaluateOpening, isItalianHoliday } from "@/lib/opening-hours";
import { buildEtaModel, defaultStart, zonedDateTime } from "@/lib/route-eta";
import { estimateDurationMin } from "@/lib/route-time";
import type { UserRouteActivity } from "@/lib/sports";
import type {
  PlannedStop,
  Reliability,
  StageBailout,
  SupplyCandidate,
  SupplyGap,
  SupplyPlan,
} from "@/lib/supply-types";

export type ActivityGroup = "bike" | "run" | "foot";

const BIKE: readonly UserRouteActivity[] = ["road", "gravel", "mtb", "bikepacking", "ebike"];
const RUN: readonly UserRouteActivity[] = ["trail_run", "run"];

export function activityGroup(a: UserRouteActivity): ActivityGroup {
  if (BIKE.includes(a)) return "bike";
  if (RUN.includes(a)) return "run";
  return "foot";
}

/** Distanza massima dal percorso (m) per considerare un punto "sul percorso". */
export const ON_ROUTE_M: Record<ActivityGroup, number> = { foot: 300, run: 300, bike: 500 };
/** Ore in movimento massime tra due punti sicuri di acqua. */
export const WATER_GAP_HOURS: Record<ActivityGroup, number> = { foot: 3, run: 1.5, bike: 2.5 };
/** Ore in movimento massime tra due punti sicuri di cibo. */
export const FOOD_GAP_HOURS: Record<ActivityGroup, number> = { foot: 9, run: 4, bike: 4.5 };
/** Mesi (1-12) in cui la soglia dell'acqua si riduce. */
export const HOT_MONTHS: readonly number[] = [6, 7, 8];
export const HOT_WATER_FACTOR = 0.75;
/** Oltre soglia × questo fattore il buco diventa "danger". */
export const DANGER_FACTOR = 1.5;
/** Notte: dalle 21 alle 6. */
export const NIGHT_FROM_HOUR = 21;
export const NIGHT_TO_HOUR = 6;
/** Pernotto custodito entro questa distanza (km) = rifornimento. */
export const STAFFED_OVERNIGHT_RADIUS_KM = 1;
export const STAFFED_SLEEP_KINDS: readonly string[] = ["alpine_hut", "hotel", "camp_site"];
/** Verifica orari "recente" entro questi mesi prima dell'arrivo. */
export const RECENT_CHECK_MONTHS = 24;
/** Max alternative (plan B) per buco e opzioni di pernotto per tappa. */
export const PLAN_B_MAX = 4;
export const SLEEP_OPTIONS_MAX = 4;
export const SLEEP_NEAR_MIN_KM = 3;
export const SLEEP_NEAR_FRACTION = 0.1;
/** Mesi invernali (Nov-Apr) in cui le fontane stagionali sono spesso chiuse. */
export const WINTER_MONTHS: readonly number[] = [11, 12, 1, 2, 3, 4];

const DEFAULT_TZ = "Europe/Rome";

function localParts(at: Date, timeZone: string): { y: number; m: number; d: number; h: number } {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    hourCycle: "h23",
  });
  const g: Record<string, number> = {};
  for (const p of fmt.formatToParts(at)) if (p.type !== "literal") g[p.type] = Number(p.value);
  return { y: g.year!, m: g.month!, d: g.day!, h: g.hour! % 24 };
}

function etaLabel(at: Date, timeZone: string): string {
  const g: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat("it-IT", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)) {
    if (p.type !== "literal") g[p.type] = p.value.replace(/\./g, "");
  }
  return `${g.weekday} ${g.day} ${g.month}, ${g.hour}:${g.minute}`;
}

function monthsBetween(check: string, at: Date, timeZone: string): number | null {
  const m = /^(\d{4})-(\d{2})/.exec(check);
  if (!m) return null;
  const l = localParts(at, timeZone);
  return l.y * 12 + l.m - (Number(m[1]) * 12 + Number(m[2]));
}

function isPureWater(c: SupplyCandidate): boolean {
  return c.category === "water";
}

function planStop(
  c: SupplyCandidate,
  eta: Date,
  day: number,
  group: ActivityGroup,
  timeZone: string,
): PlannedStop {
  const onRoute = c.offRouteM <= ON_ROUTE_M[group];
  const month = localParts(eta, timeZone).m;
  let open: OpenInfo;
  let reliability: Reliability;
  let reliabilityLabel: string;
  let waterSure: boolean;
  let foodSure: boolean;

  if (isPureWater(c)) {
    const spring = c.kind === "spring";
    const outOfSeason = c.seasonal && WINTER_MONTHS.includes(month);
    if (spring) open = { state: "unknown", label: "Sorgente: da verificare" };
    else if (outOfSeason) open = { state: "unknown", label: "Stagionale: d'inverno spesso chiusa" };
    else open = { state: "open", label: "Sempre disponibile" };
    if (spring) {
      reliability = "low";
      reliabilityLabel = c.waterCaveat ?? "Da verificare";
    } else if (c.waterCaveat || outOfSeason) {
      reliability = "medium";
      reliabilityLabel = c.waterCaveat ?? "Potabilità non indicata";
    } else {
      reliability = "high";
      reliabilityLabel = "Fontana";
    }
    waterSure = onRoute && !spring && !outOfSeason;
    foodSure = false;
  } else {
    open = evaluateOpening(c.openingHours, eta, { timeZone });
    if (open.state === "unknown") {
      reliability = "low";
      reliabilityLabel = "Orari sconosciuti";
    } else {
      const diff = c.checkDate ? monthsBetween(c.checkDate, eta, timeZone) : null;
      if (diff != null && diff <= RECENT_CHECK_MONTHS) {
        reliability = "high";
        reliabilityLabel = `Orari verificati (${c.checkDate!.slice(0, 7)})`;
      } else {
        reliability = "medium";
        reliabilityLabel = "Orari da OpenStreetMap";
      }
    }
    const business = (c.category === "food" || c.kind === "alpine_hut") && open.state === "open" && (c.kind !== "fuel" || c.hasShop);
    waterSure = onRoute && business;
    foodSure = onRoute && c.category === "food" && open.state === "open" && (c.kind !== "fuel" || c.hasShop);
  }

  return {
    candidate: c,
    eta: eta.toISOString(),
    etaLabel: etaLabel(eta, timeZone),
    day,
    open,
    reliability,
    reliabilityLabel,
    waterSure,
    foodSure,
    onRoute,
  };
}

function isNight(from: Date, to: Date, timeZone: string): boolean {
  const step = 20 * 60000;
  const end = to.getTime();
  let n = 0;
  for (let t = from.getTime(); n < 1000; t += step, n++) {
    const h = localParts(new Date(Math.min(t, end)), timeZone).h;
    if (h >= NIGHT_FROM_HOUR || h < NIGHT_TO_HOUR) return true;
    if (t >= end) break;
  }
  return false;
}

function touchesHoliday(from: Date, to: Date, timeZone: string): boolean {
  const end = to.getTime();
  let n = 0;
  for (let t = from.getTime(); n < 400; t += 3 * 3600000, n++) {
    const p = localParts(new Date(Math.min(t, end)), timeZone);
    const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
    if (wd === 0 || isItalianHoliday(p.y, p.m, p.d)) return true;
    if (t >= end) break;
  }
  return false;
}

function pickPlanB(stops: readonly PlannedStop[], cat: "water" | "food", fromKm: number, toKm: number): PlannedStop[] {
  const pool = stops.filter(
    (s) =>
      s.candidate.alongKm >= fromKm &&
      s.candidate.alongKm <= toKm &&
      (cat === "water" ? s.candidate.category === "water" || s.candidate.category === "food" : s.candidate.category === "food") &&
      !(cat === "water" ? s.waterSure : s.foodSure),
  );
  const rank = (s: PlannedStop) => (s.open.state === "closed" ? 1 : 0);
  pool.sort((a, b) => rank(a) - rank(b) || a.candidate.offRouteM - b.candidate.offRouteM);
  return pool.slice(0, PLAN_B_MAX).sort((a, b) => a.candidate.alongKm - b.candidate.alongKm);
}

export function buildSupplyPlan(input: {
  profile: readonly ProfilePoint[];
  activity: UserRouteActivity;
  candidates: readonly SupplyCandidate[];
  startDate?: string | null;
  startTime?: string | null;
  overnightKms?: number[];
  paceFactor?: number;
  now: Date;
  timeZone?: string;
}): SupplyPlan {
  const tz = input.timeZone ?? DEFAULT_TZ;
  const group = activityGroup(input.activity);
  const total = input.profile.length ? input.profile[input.profile.length - 1]![3] : 0;

  let assumed = false;
  let startDate = input.startDate || null;
  let startTime = input.startTime || null;
  if (!startDate) {
    const d = defaultStart(input.now, tz);
    startDate = d.date;
    startTime = d.time;
    assumed = true;
  } else if (!startTime) {
    startTime = "07:00";
    assumed = true;
  }

  const overnights = [...(input.overnightKms ?? [])]
    .filter((k) => Number.isFinite(k) && k > 0 && k < total)
    .sort((a, b) => a - b);

  const model = buildEtaModel(input.profile, input.activity, {
    startDate,
    startTime,
    overnightKms: overnights,
    paceFactor: input.paceFactor,
    timeZone: tz,
  });

  const minPerKm = estimateDurationMin(input.activity, 1, 0, 0);
  const stops: PlannedStop[] = input.candidates
    .map((c) => {
      const detourMin = (2 * c.offRouteM * minPerKm) / 1000;
      const eta = new Date(model.etaAtKm(c.alongKm).getTime() + detourMin * 60000);
      return planStop(c, eta, model.dayAtKm(c.alongKm), group, tz);
    })
    .sort((a, b) => a.candidate.alongKm - b.candidate.alongKm);

  const startEta = zonedDateTime(startDate, startTime, tz);
  const startMonth = localParts(startEta, tz).m;
  const hotFactor = (m: number) => (HOT_MONTHS.includes(m) ? HOT_WATER_FACTOR : 1);
  const thresholds = {
    waterHours: WATER_GAP_HOURS[group] * hotFactor(startMonth),
    foodHours: FOOD_GAP_HOURS[group],
  };

  // Pernotti custoditi = rifornimento
  const staffed = overnights.filter((o) =>
    stops.some(
      (s) =>
        s.candidate.category === "sleep" &&
        STAFFED_SLEEP_KINDS.includes(s.candidate.kind) &&
        s.open.state !== "closed" &&
        Math.abs(s.candidate.alongKm - o) <= STAFFED_OVERNIGHT_RADIUS_KM,
    ),
  );

  const gaps: SupplyGap[] = [];
  for (const cat of ["water", "food"] as const) {
    const sure = new Set<number>([0, total, ...staffed]);
    for (const s of stops) if (cat === "water" ? s.waterSure : s.foodSure) sure.add(Math.min(Math.max(s.candidate.alongKm, 0), total));
    const pts = [...sure].sort((a, b) => a - b);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const fromEta = model.etaAtKm(a);
      const th = cat === "water" ? WATER_GAP_HOURS[group] * hotFactor(localParts(fromEta, tz).m) : FOOD_GAP_HOURS[group];
      const hours = model.movingHoursBetween(a, b);
      if (hours <= th) continue;
      const toEta = model.etaAtKm(b);
      gaps.push({
        category: cat,
        fromKm: a,
        toKm: b,
        hours: Math.round(hours * 100) / 100,
        fromEta: fromEta.toISOString(),
        toEta: toEta.toISOString(),
        night: isNight(fromEta, toEta, tz),
        holiday: touchesHoliday(fromEta, toEta, tz),
        severity: hours > th * DANGER_FACTOR ? "danger" : "warn",
        planB: pickPlanB(stops, cat, a, b),
      });
    }
  }
  gaps.sort((x, y) => x.fromKm - y.fromKm || (x.category < y.category ? -1 : 1));

  // Vie d'uscita per tappa
  const bounds = [0, ...overnights, total];
  const bailouts: StageBailout[] = [];
  const sleepNearStageEnd: SupplyPlan["sleepNearStageEnd"] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i]!;
    const to = bounds[i + 1]!;
    const inStage = stops.filter(
      (s) => s.candidate.category === "bailout" && s.candidate.alongKm >= from && s.candidate.alongKm <= to,
    );
    const best = (pred: (s: PlannedStop) => boolean, preferNamed = false): PlannedStop | null => {
      const list = inStage.filter(pred);
      list.sort(
        (a, b) =>
          (preferNamed ? Number(!!b.candidate.name) - Number(!!a.candidate.name) : 0) ||
          a.candidate.offRouteM - b.candidate.offRouteM ||
          b.candidate.alongKm - a.candidate.alongKm,
      );
      return list[0] ?? null;
    };
    bailouts.push({
      day: i + 1,
      fromKm: from,
      toKm: to,
      train: best((s) => s.candidate.kind === "train_station"),
      bus: best((s) => s.candidate.kind === "bus_stop", true),
      lift: best((s) => s.candidate.kind === "aerialway_station"),
    });
    if (i < bounds.length - 2) {
      const radius = Math.max(SLEEP_NEAR_MIN_KM, (to - from) * SLEEP_NEAR_FRACTION);
      const options = stops
        .filter((s) => s.candidate.category === "sleep" && Math.abs(s.candidate.alongKm - to) <= radius)
        .sort((a, b) => Math.abs(a.candidate.alongKm - to) - Math.abs(b.candidate.alongKm - to))
        .slice(0, SLEEP_OPTIONS_MAX);
      sleepNearStageEnd.push({ day: i + 1, km: to, options });
    }
  }

  return {
    start: { iso: startEta.toISOString(), assumed },
    finish: { iso: model.finish.toISOString() },
    thresholds,
    stops,
    gaps,
    bailouts,
    sleepNearStageEnd,
  };
}
