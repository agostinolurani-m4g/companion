import { describe, expect, it } from "vitest";
import {
  buildSkiGpx,
  buildTrackFromWaypoints,
  computeSkiElevationStats,
  estimateSkiTourTiming,
  findSteepSegments,
  gradesAlongProfile,
  SKI_MAX_WAYPOINT_GAP_KM,
  validateWaypointGap,
} from "../ski-track";

describe("ski-track", () => {
  it("rejects waypoint gap over 1 km", () => {
    const r = validateWaypointGap({ lng: 9, lat: 46 }, { lng: 9.02, lat: 46.02 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.maxGapKm).toBe(SKI_MAX_WAYPOINT_GAP_KM);
  });

  it("accepts waypoint gap under 1 km", () => {
    const r = validateWaypointGap({ lng: 9, lat: 46 }, { lng: 9.004, lat: 46.004 });
    expect(r.ok).toBe(true);
  });

  it("densifies track every ~50m", () => {
    const wps = [
      { lng: 9.0, lat: 46.0 },
      { lng: 9.001, lat: 46.0 },
    ];
    const coords = buildTrackFromWaypoints(wps, 50);
    expect(coords.length).toBeGreaterThan(2);
  });

  it("detects steep segment from profile", () => {
    const distanceKm = [0, 0.05, 0.1, 0.15];
    const elevationM = [1000, 1030, 1060, 1065];
    const grades = gradesAlongProfile(distanceKm, elevationM);
    expect(grades[0].gradePct).toBeGreaterThan(50);
    const steep = findSteepSegments(distanceKm, elevationM);
    expect(steep.length).toBeGreaterThan(0);
  });

  it("keeps ascent D+ intact when adding descent leg", () => {
    const ascentOnly = computeSkiElevationStats([2450, 2465, 2486], []);
    const withDescent = computeSkiElevationStats([2450, 2465, 2486], [2486, 2470, 2445]);
    expect(ascentOnly.totalGain).toBeGreaterThanOrEqual(30);
    expect(withDescent.totalGain).toBe(ascentOnly.totalGain);
    expect(withDescent.totalLoss).toBeGreaterThanOrEqual(35);
  });

  it("estimates ski touring timing and diurnal warming warning", () => {
    const early = estimateSkiTourTiming({ ascentGainM: 1000, descentLossM: 1000, lengthKm: 8, verticalSpeedMh: 400, startTime: "07:00" });
    expect(early.summitEta).toBe("10:18");
    expect(early.lateWarmingWarning).toBe(false);
    const late = estimateSkiTourTiming({ ascentGainM: 1000, descentLossM: 1000, lengthKm: 8, verticalSpeedMh: 300, startTime: "09:00" });
    expect(late.lateWarmingWarning).toBe(true);
  });

  it("exports ski GPX with separate ascent/descent tracks and key spots", () => {
    const xml = buildSkiGpx({
      name: "Pizzo Coppetto",
      ascentCoords: [[9.3, 46.4], [9.31, 46.41]],
      descentCoords: [[9.31, 46.41], [9.305, 46.405]],
      keySpots: [{ id: "k1", kind: "decision", label: "Colletto 2400", note: "Check whumpf", lng: 9.31, lat: 46.41 }],
    });
    expect(xml).toContain("<gpx version=\"1.1\"");
    expect(xml).toContain("Pizzo Coppetto · Salita");
    expect(xml).toContain("Pizzo Coppetto · Discesa");
    expect(xml).toContain("Colletto 2400");
    expect(xml).toContain("Check whumpf");
  });
});
