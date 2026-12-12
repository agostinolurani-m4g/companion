import { describe, expect, it } from "vitest";
import { seedWaypointsFromTrack } from "./ski-seed";
import { SKI_MAX_WAYPOINT_GAP_KM, validateWaypointGap } from "./ski-track";

describe("seedWaypointsFromTrack", () => {
  it("vuoto o troppo corto", () => {
    expect(seedWaypointsFromTrack(null)).toEqual([]);
    expect(seedWaypointsFromTrack([[10, 46]])).toEqual([]);
  });
  it("semplifica una traccia densa e conserva inizio e fine", () => {
    const coords: [number, number][] = [];
    for (let i = 0; i <= 400; i++) coords.push([10 + i * 0.00002, 46]);
    const w = seedWaypointsFromTrack(coords);
    expect(w.length).toBeLessThan(10);
    expect(w[0]).toEqual({ lng: 10, lat: 46 });
    expect(w[w.length - 1].lng).toBeCloseTo(10 + 400 * 0.00002, 8);
  });
  it("rispetta lo scarto massimo tra tappe", () => {
    const w = seedWaypointsFromTrack([[10, 46], [10.05, 46]]);
    for (let i = 1; i < w.length; i++) expect(validateWaypointGap(w[i - 1], w[i], SKI_MAX_WAYPOINT_GAP_KM).ok).toBe(true);
    expect(w.length).toBeGreaterThan(3);
  });
});
