import { estimateDurationMin } from "@/lib/route-time";
import type { UserRouteActivity } from "@/lib/sports";
import type { Maneuver } from "./maneuvers";
import { gainLossBetween, type NavRoute } from "./route";

export type NavProgress = {
  alongM: number;
  remainingM: number;
  /** null senza quote. */
  remainingGainM: number | null;
  remainingMin: number;
  etaMs: number;
  next: Maneuver | null;
  nextNext: Maneuver | null;
  toNextM: number;
  /** 0..1 */
  fraction: number;
};

/** Una manovra è "superata" quando la si è oltrepassata di qualche metro. */
const PASSED_M = 8;

export function nextManeuvers(maneuvers: Maneuver[], alongM: number): { next: Maneuver | null; nextNext: Maneuver | null } {
  let i = 0;
  while (i < maneuvers.length && maneuvers[i].distM < alongM - PASSED_M) i++;
  return { next: maneuvers[i] ?? null, nextNext: maneuvers[i + 1] ?? null };
}

export function computeProgress(
  route: NavRoute,
  maneuvers: Maneuver[],
  alongM: number,
  activity: UserRouteActivity,
  nowMs: number,
): NavProgress {
  const along = Math.max(0, Math.min(route.totalM, alongM));
  const remainingM = Math.max(0, route.totalM - along);
  const gl = gainLossBetween(route, along, route.totalM);
  const remainingMin = estimateDurationMin(activity, remainingM / 1000, gl?.gain ?? 0, gl?.loss ?? 0);
  const { next, nextNext } = nextManeuvers(maneuvers, along);
  return {
    alongM: along,
    remainingM,
    remainingGainM: gl ? Math.round(gl.gain) : null,
    remainingMin,
    etaMs: nowMs + remainingMin * 60_000,
    next,
    nextNext,
    toNextM: next ? Math.max(0, next.distM - along) : remainingM,
    fraction: route.totalM > 0 ? along / route.totalM : 0,
  };
}
