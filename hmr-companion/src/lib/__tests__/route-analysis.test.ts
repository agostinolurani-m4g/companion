import { describe, expect, it } from "vitest";
import {
  analyzeTrailScale,
  analyzeTrekkingTech,
  classifyWaterReliability,
  detectHikeABike,
  estimateBikepackingDuration,
  extractClimbs,
  snapOvernightsToShelters,
} from "../route-analysis";
import type { ProfilePoint } from "../multiday";
import type { RouteTechSegment } from "../ors-route-tech";

function makeProfile(points: Array<[number, number]>): ProfilePoint[] {
  // points: [km, ele]
  return points.map(([km, ele]) => [10 + km * 0.01, 46 + km * 0.005, ele, km] as const);
}

describe("route-analysis", () => {
  it("extracts a categorized alpine climb and assigns FIETS category", () => {
    // 5 km climb at 8% (+400 m) on gravel
    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= 60; k++) {
      const km = k * 0.1;
      const ele = km <= 0.5 ? 1000 : km <= 5.5 ? 1000 + (km - 0.5) * 80 : 1400;
      pts.push([km, ele]);
    }
    const segs: RouteTechSegment[] = [
      { fromKm: 0, toKm: 6, surface: "gravel", waytype: "track", steepness: "Salita 7–12%", difficulty: "" },
    ];
    const climbs = extractClimbs(makeProfile(pts), segs);
    expect(climbs).toHaveLength(1);
    expect(climbs[0].gainM).toBeGreaterThanOrEqual(360);
    expect(climbs[0].dominantSurface).toBe("gravel");
    expect(["HC", "1", "2"]).toContain(climbs[0].category);
  });

  it("detects hike-a-bike segments on steep gravel and steps", () => {
    // 400 m at 16% on gravel + 100 m steps
    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= 20; k++) {
      const km = k * 0.05;
      const ele = km <= 0.4 ? 1000 + km * 160 : 1064;
      pts.push([km, ele]);
    }
    const segs: RouteTechSegment[] = [
      { fromKm: 0, toKm: 0.45, surface: "gravel", waytype: "track", steepness: "Salita ripida", difficulty: "" },
      { fromKm: 0.65, toKm: 0.75, surface: "single", waytype: "steps", steepness: "", difficulty: "" },
    ];
    const hab = detectHikeABike(makeProfile(pts), segs, "loaded");
    expect(hab.length).toBeGreaterThanOrEqual(2);
    expect(hab.some((h) => h.reason === "steep_gravel")).toBe(true);
    expect(hab.some((h) => h.reason === "steps")).toBe(true);
  });

  it("calibrates bikepacking duration by load profile and hike-a-bike", () => {
    const hab = [
      {
        id: "h1",
        fromKm: 10,
        toKm: 11,
        lengthM: 1000,
        avgGradePct: 16,
        maxGradePct: 19,
        reason: "steep_gravel" as const,
        reasonLabel: "Sterrato",
        startCoord: [10, 46] as [number, number],
        bounds: [10, 46, 10.01, 46.01] as [number, number, number, number],
      },
    ];
    const light = estimateBikepackingDuration(80, 1800, { asphalt: 40, gravel: 50, single: 10, unknown: 0 }, hab, "light");
    const loaded = estimateBikepackingDuration(80, 1800, { asphalt: 40, gravel: 50, single: 10, unknown: 0 }, hab, "loaded");
    const ultra = estimateBikepackingDuration(80, 1800, { asphalt: 40, gravel: 50, single: 10, unknown: 0 }, hab, "ultra");
    expect(loaded.movingMin).toBeGreaterThan(light.movingMin);
    expect(ultra.movingMin).toBeGreaterThan(loaded.movingMin);
    expect(loaded.hikeMin).toBeGreaterThanOrEqual(18);
  });

  it("analyzes trekking technicality, knee-killer descents, CAI grade and pack weight", () => {
    // 1 km climb + 1 km steep -22% descent
    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= 40; k++) {
      const km = k * 0.05;
      const ele = km <= 1 ? 1500 + km * 150 : 1650 - (km - 1) * 220;
      pts.push([km, ele]);
    }
    const segs: RouteTechSegment[] = [
      { fromKm: 0.2, toKm: 0.8, surface: "single", waytype: "path", steepness: "", difficulty: "T3" },
    ];
    const light = analyzeTrekkingTech(makeProfile(pts), segs, "light");
    const multi = analyzeTrekkingTech(makeProfile(pts), segs, "multiday");
    expect(light.caiGrade).toBe("EE");
    expect(light.steepDescentCount).toBeGreaterThanOrEqual(1);
    expect(multi.durationMin).toBeGreaterThan(light.durationMin);
  });

  it("snaps multi-day overnights to real shelters and warns on wild camp gaps", () => {
    const shelters = [
      { id: "h1", name: "Rifugio Alpino", kind: "alpine_hut" as const, km: 23.5, lat: 46.2, lng: 10.1, detourM: 120, openAtEta: true },
      { id: "c1", name: "Campeggio Valle", kind: "camp_site" as const, km: 24.8, lat: 46.21, lng: 10.12, detourM: 500, openAtEta: true },
    ];
    const snapped = snapOvernightsToShelters([25, 60], shelters, { maxSearchKm: 4, minStageKm: 5 });
    expect(snapped).toHaveLength(2);
    expect(snapped[0].snapped).toBe(true);
    expect(snapped[0].shelter?.id).toBe("h1");
    expect(snapped[1].snapped).toBe(false);
    expect(snapped[1].warning).toBe("WILD_CAMP_REQUIRED");
  });

  it("prefers lower-altitude shelters over high mountain passes when maxSleepEleM is set", () => {
    const shelters = [
      { id: "high", name: "Bivacco Passo 2550m", kind: "alpine_hut" as const, km: 25.0, lat: 46.2, lng: 10.1, detourM: 50, eleM: 2550, openAtEta: true },
      { id: "low", name: "Campeggio Valle 1450m", kind: "camp_site" as const, km: 27.5, lat: 46.22, lng: 10.12, detourM: 100, eleM: 1450, openAtEta: true },
    ];
    const snapped = snapOvernightsToShelters([25], shelters, { maxSearchKm: 4, minStageKm: 5, maxSleepEleM: 1800 });
    expect(snapped[0].shelter?.id).toBe("low");
    expect(snapped[0].eleM).toBe(1450);
  });

  it("categorizes off-road trails into STS S0-S5 classes", () => {
    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= 20; k++) pts.push([k * 0.1, 1000 + k * 12]);
    const segs: RouteTechSegment[] = [
      { fromKm: 0, toKm: 0.8, surface: "gravel", waytype: "track", steepness: "", difficulty: "" },
      { fromKm: 0.8, toKm: 1.5, surface: "single", waytype: "path", steepness: "", difficulty: "T3" },
      { fromKm: 1.5, toKm: 2.0, surface: "single", waytype: "steps", steepness: "", difficulty: "" },
    ];
    const trail = analyzeTrailScale(makeProfile(pts), segs);
    expect(trail.maxClass).toBe("S4");
    expect(trail.breakdown.some((b) => b.cls === "S3" && b.hikeLikely)).toBe(true);
    expect(trail.breakdown.some((b) => b.cls === "S4" && b.hikeLikely)).toBe(true);
  });

  it("classifies water reliability accurately", () => {
    expect(classifyWaterReliability({ kindLabel: "Fontana potabile" })).toBe("potable");
    expect(classifyWaterReliability({ kindLabel: "Sorgente", eleM: 2150 })).toBe("seasonal_filter");
    expect(classifyWaterReliability({ kindLabel: "Punto acqua", eleM: 900 })).toBe("unverified");
  });
});
