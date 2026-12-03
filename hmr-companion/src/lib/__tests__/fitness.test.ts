import { describe, expect, it } from "vitest";
import {
  activityLoad,
  banisterTrimp,
  estimateLoad,
  fitnessSeries,
  formZone,
  weekStartKey,
  weekStreak,
} from "@/lib/activities/fitness";

const D = 86_400_000;

describe("carico attività", () => {
  it("TRIMP cresce con l'intensità e usa il metodo trimp con HR", () => {
    expect(banisterTrimp(60, 160, 55, 190)).toBeGreaterThan(banisterTrimp(60, 130, 55, 190));
    const r = activityLoad({ sport: "run", distance_m: 10000, elev_gain_m: 0, moving_time_s: 3600, avg_hr: 150 });
    expect(r.method).toBe("trimp");
    expect(r.load).toBeGreaterThan(50);
  });
  it("stima senza HR: dislivello e velocità pesano", () => {
    const flat = estimateLoad({ sport: "hike", distance_m: 10000, elev_gain_m: 0, moving_time_s: 7200 });
    const steep = estimateLoad({ sport: "hike", distance_m: 10000, elev_gain_m: 1000, moving_time_s: 7200 });
    expect(steep).toBeGreaterThan(flat);
    const slow = estimateLoad({ sport: "run", distance_m: 5000, elev_gain_m: 0, moving_time_s: 3600 });
    const fast = estimateLoad({ sport: "run", distance_m: 10000, elev_gain_m: 0, moving_time_s: 3600 });
    expect(fast).toBeGreaterThan(slow);
    expect(activityLoad({ sport: "run", distance_m: 0, elev_gain_m: 0, moving_time_s: null }).load).toBe(0);
  });
  it("senza durata la deriva dalla distanza", () => {
    expect(estimateLoad({ sport: "road", distance_m: 50000, elev_gain_m: 0, moving_time_s: null })).toBeGreaterThan(100);
  });
});

describe("fitnessSeries", () => {
  it("un allenamento alza ATL più di CTL, poi la forma risale", () => {
    const loads = new Map([["2026-03-01", 200]]);
    const s = fitnessSeries(loads, "2026-03-31", 31);
    expect(s).toHaveLength(31);
    expect(s[0].atl).toBeGreaterThan(s[0].ctl);
    expect(s[0].tsb).toBeLessThan(0);
    expect(s[30].tsb).toBeGreaterThan(s[0].tsb);
    expect(s[30].ctl).toBeGreaterThan(s[30].atl);
  });
  it("carico costante converge al carico", () => {
    const loads = new Map<string, number>();
    const start = Date.parse("2025-01-01T00:00:00Z");
    for (let i = 0; i < 400; i++) loads.set(new Date(start + i * D).toISOString().slice(0, 10), 50);
    const s = fitnessSeries(loads, "2026-02-04", 10);
    expect(s.at(-1)!.ctl).toBeGreaterThan(49.5);
    expect(Math.abs(s.at(-1)!.tsb)).toBeLessThan(0.5);
  });
  it("senza dati restituisce zeri", () => {
    const s = fitnessSeries(new Map(), "2026-01-10", 5);
    expect(s.map((x) => x.ctl)).toEqual([0, 0, 0, 0, 0]);
  });
  it("zone di forma", () => {
    expect(formZone(-40).zone).toBe("risk");
    expect(formZone(-15).zone).toBe("productive");
    expect(formZone(5).zone).toBe("fresh");
    expect(formZone(30).zone).toBe("transition");
  });
});

describe("settimane", () => {
  it("lunedì come inizio settimana", () => {
    expect(weekStartKey(Date.parse("2026-12-02T10:00:00Z"))).toBe("2026-11-30");
    expect(weekStartKey(Date.parse("2026-12-06T23:00:00Z"))).toBe("2026-11-30");
  });
  it("serie corrente con grazia sulla settimana vuota e massima", () => {
    const now = Date.parse("2026-12-02T10:00:00Z"); // mercoledì
    const t = (s: string) => Date.parse(`${s}T08:00:00Z`);
    const times = [t("2026-11-25"), t("2026-11-18"), t("2026-11-10"), t("2026-10-01"), t("2026-10-08"), t("2026-10-15"), t("2026-10-22")];
    const r = weekStreak(times, now);
    expect(r.current).toBe(3);
    expect(r.longest).toBe(4);
    expect(weekStreak([], now)).toEqual({ current: 0, longest: 0 });
  });
});
