import { describe, expect, it } from "vitest";
import {
  activityEfforts,
  aggregateBestEfforts,
  bestGainInWindow,
  bestTimeForDistance,
  biggestClimb,
  cumulativeGain,
  type EffortTrack,
} from "@/lib/activities/best-efforts";

/** Traccia lungo l'equatore: 1 grado di longitudine ~ 111195 m. */
const M_PER_DEG = 111195;
function line(speeds: number[], stepS = 10, ele?: (i: number) => number) {
  const coords: number[][] = [];
  const times: number[] = [];
  let x = 0;
  let t = 0;
  speeds.forEach((v, i) => {
    coords.push(ele ? [x / M_PER_DEG, 0, ele(i)] : [x / M_PER_DEG, 0]);
    times.push(t);
    x += v * stepS;
    t += stepS;
  });
  coords.push(ele ? [x / M_PER_DEG, 0, ele(speeds.length)] : [x / M_PER_DEG, 0]);
  times.push(t);
  return { coords, times };
}

describe("bestTimeForDistance", () => {
  it("passo costante 3 m/s: 1 km in ~333 s", () => {
    const { coords, times } = line(Array(200).fill(3));
    const d = coords.map((c) => c[0] * M_PER_DEG);
    expect(bestTimeForDistance(d, times, 1000)).toBeCloseTo(333.3, 0);
  });
  it("trova il tratto più veloce", () => {
    const sp = [...Array(60).fill(2), ...Array(40).fill(5), ...Array(60).fill(2)];
    const { coords, times } = line(sp);
    const d = coords.map((c) => c[0] * M_PER_DEG);
    expect(bestTimeForDistance(d, times, 1000)).toBeCloseTo(200, 0);
  });
  it("distanza non raggiungibile", () => {
    expect(bestTimeForDistance([0, 500], [0, 100], 1000)).toBeNull();
  });
});

describe("activityEfforts", () => {
  it("corsa 5k a 4 m/s, nessun effort bici", () => {
    const { coords, times } = line(Array(400).fill(4)); // 16 km
    const r = activityEfforts({ id: "a", name: "x", sport: "run", start_time: 0, coords, times });
    expect(r.run_1k).toBeCloseTo(250, 0);
    expect(r.run_5k).toBeCloseTo(1250, 0);
    expect(r.run_10k).toBeCloseTo(2500, 0);
    expect(r.run_half).toBeUndefined();
    expect(r.bike_10k).toBeUndefined();
  });
  it("un buco GPS lungo spezza il tratto: niente record falsi", () => {
    const a = line(Array(30).fill(4)); // 1.2 km
    const b = line(Array(30).fill(4));
    const off = 1.2 / (M_PER_DEG / 1000) + 0.002;
    const coords = [...a.coords, ...b.coords.map((c) => [c[0] + off, c[1]])];
    const times = [...a.times, ...b.times.map((t) => t + 5000)];
    const r = activityEfforts({ id: "a", name: "x", sport: "run", start_time: 0, coords, times });
    expect(r.run_1k).toBeCloseTo(250, 0);
    expect(r.run_5k).toBeUndefined();
  });
  it("senza orari: solo salita singola", () => {
    const { coords } = line(Array(100).fill(1), 10, (i) => i * 2);
    const r = activityEfforts({ id: "a", name: "x", sport: "hike", start_time: 0, coords, times: null });
    expect(r.climb_single).toBeGreaterThan(150);
    expect(r.climb_1h).toBeUndefined();
  });
});

describe("dislivello", () => {
  it("salita singola e dead-band", () => {
    expect(biggestClimb([100, 120, 90, 200, 150])).toBe(110);
    expect(cumulativeGain([100, 101, 100, 102, 100]).at(-1)).toBe(0);
    expect(cumulativeGain([100, 110, 120]).at(-1)).toBe(20);
  });
  it("1 ora: 600 m/h costanti", () => {
    const t = Array.from({ length: 121 }, (_, i) => i * 60); // 2 h
    const g = t.map((s) => (s / 3600) * 600);
    expect(bestGainInWindow(t, g, 3600)).toBeCloseTo(600, 0);
    expect(bestGainInWindow(t.slice(0, 30), g.slice(0, 30), 3600)).toBeNull();
  });
});

describe("aggregateBestEfforts", () => {
  it("record assoluto e dell'anno con attività di origine", () => {
    const mk = (id: string, v: number, ts: string): EffortTrack => {
      const { coords, times } = line(Array(150).fill(v));
      return { id, name: id, sport: "run", start_time: Date.parse(ts), coords, times };
    };
    const now = Date.parse("2026-12-02T00:00:00Z");
    const res = aggregateBestEfforts([mk("old", 5, "2024-05-01T08:00:00Z"), mk("new", 4, "2026-05-01T08:00:00Z")], now);
    const k = res.find((r) => r.key === "run_1k")!;
    expect(k.best?.activity_id).toBe("old");
    expect(k.best_year?.activity_id).toBe("new");
    expect(k.is_pr_this_year).toBe(false);
    expect(res.find((r) => r.key === "bike_10k")!.best).toBeNull();
  });
});
