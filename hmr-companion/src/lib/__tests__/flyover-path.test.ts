import { describe, expect, it } from "vitest";
import {
  buildFlyoverPath,
  cameraTarget,
  cleanCoords,
  flyoverDuration,
  normAngle,
  positionAt,
  resampleByDistance,
  routeLength,
  type LngLat,
} from "../map/flyover-path";

const line: LngLat[] = [
  [10, 46],
  [10, 46.01],
  [10, 46.02],
  [10, 46.05],
];

describe("flyover-path", () => {
  it("removes duplicates and NaN", () => {
    expect(cleanCoords([[1, 1], [1, 1], [NaN, 2], [2, 2]])).toEqual([[1, 1], [2, 2]]);
  });

  it("resamples with preserved total length and monotonic cum", () => {
    const r = resampleByDistance(line, 200);
    expect(r.pts.length).toBeLessThanOrEqual(200);
    expect(r.total).toBeCloseTo(routeLength(line), 0);
    for (let i = 1; i < r.cum.length; i++) expect(r.cum[i]).toBeGreaterThanOrEqual(r.cum[i - 1]);
  });

  it("handles degenerate input", () => {
    const p = buildFlyoverPath([[1, 1], [1, 1]]);
    expect(p.total).toBe(0);
    expect(() => positionAt(p, 0.5)).not.toThrow();
    expect(() => cameraTarget(buildFlyoverPath([]), 0.3)).not.toThrow();
  });

  it("bearing northwards on a meridian", () => {
    const p = buildFlyoverPath(line);
    const pos = positionAt(p, 0.5);
    expect(Math.min(pos.bearing, 360 - pos.bearing)).toBeLessThan(1);
    expect(pos.lat).toBeGreaterThan(46.01);
  });

  it("smooths zig-zag bearings (no big per-sample jumps)", () => {
    const zz: LngLat[] = [];
    for (let i = 0; i < 40; i++) zz.push([10 + (i % 2 ? 0.0006 : 0), 46 + i * 0.0003]);
    const p = buildFlyoverPath(zz);
    let max = 0;
    for (let i = 1; i < p.bearings.length; i++) max = Math.max(max, Math.abs(normAngle(p.bearings[i] - p.bearings[i - 1])));
    expect(max).toBeLessThan(10);
  });

  it("position endpoints and clamping", () => {
    const p = buildFlyoverPath(line);
    expect(positionAt(p, -1).dist).toBe(0);
    expect(positionAt(p, 2).dist).toBeCloseTo(p.total, 3);
  });

  it("duration within 20-70", () => {
    expect(flyoverDuration(100)).toBe(20);
    expect(flyoverDuration(1e7)).toBe(70);
  });

  it("very long route stays bounded", () => {
    const long: LngLat[] = [[0, 40], [20, 50]];
    const p = buildFlyoverPath(long, { maxPoints: 500 });
    expect(p.pts.length).toBeLessThanOrEqual(500);
    expect(cameraTarget(p, 0.5).zoom).toBeGreaterThanOrEqual(11.8);
  });
});
