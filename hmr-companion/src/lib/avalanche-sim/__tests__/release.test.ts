import { describe, expect, it } from "vitest";
import { gridFromFunction } from "../grid";
import { findReleaseAreas } from "../release";

const T = (deg: number) => Math.tan((deg * Math.PI) / 180);
const N = 60;

describe("findReleaseAreas", () => {
  it("piano a 38 gradi: una zona, appartenenza alta, area coerente", () => {
    const g = gridFromFunction((_e, n) => n * T(38), N, N, 10);
    const res = findReleaseAreas(g);
    expect(res.zones).toHaveLength(1);
    const z = res.zones[0];
    const total = N * N * 100;
    expect(z.areaM2).toBeGreaterThan(0.8 * total);
    expect(z.areaM2).toBeLessThanOrEqual(total);
    expect(z.membership).toBeGreaterThan(0.9);
    expect(z.meanSlope).toBeCloseTo(38, 0);
    expect(Math.abs(z.meanAspect - 180)).toBeLessThan(1);
    expect(res.labels[z.row * N + z.col]).toBe(1);
    expect(z.eleMax).toBeGreaterThan(z.eleMin);
  });

  it("20 e 65 gradi: nessuna zona", () => {
    for (const deg of [20, 65]) {
      const g = gridFromFunction((_e, n) => n * T(deg), N, N, 10);
      expect(findReleaseAreas(g).zones).toHaveLength(0);
    }
  });

  it("tetto a due falde da 38 gradi: due zone con esposizioni opposte", () => {
    const g = gridFromFunction((_e, n) => (N * 10 / 2 - Math.abs(n - N * 5)) * T(38), N, N, 10);
    const res = findReleaseAreas(g);
    expect(res.zones).toHaveLength(2);
    const d = Math.abs(res.zones[0].meanAspect - res.zones[1].meanAspect);
    expect(Math.min(d, 360 - d)).toBeGreaterThan(170);
  });

  it("buchi NaN: nessun crash, appartenenza 0 sul buco", () => {
    const g = gridFromFunction((_e, n) => n * T(38), N, N, 10);
    for (let r = 28; r < 33; r++) for (let c = 28; c < 33; c++) g.z[r * N + c] = Number.NaN;
    const res = findReleaseAreas(g);
    expect(res.membership[30 * N + 30]).toBe(0);
    expect(res.labels[30 * N + 30]).toBe(0);
    expect(res.zones.length).toBeGreaterThanOrEqual(1);
    for (const v of res.membership) expect(Number.isNaN(v)).toBe(false);
  });

  it("zona sotto l'area minima scartata", () => {
    const g = gridFromFunction((_e, n) => n * T(38), N, N, 10);
    expect(findReleaseAreas(g).zones).toHaveLength(1);
    expect(findReleaseAreas(g, { minAreaM2: 1e7 }).zones).toHaveLength(0);
  });

  it("griglia 600x600 in tempi ragionevoli", () => {
    const g = gridFromFunction((e, n) => n * T(36) + 20 * Math.sin(e / 90), 600, 600, 5);
    const t0 = performance.now();
    const res = findReleaseAreas(g);
    const dt = performance.now() - t0;
    expect(res.membership.length).toBe(360000);
    expect(dt).toBeLessThan(3000);
  });
});
