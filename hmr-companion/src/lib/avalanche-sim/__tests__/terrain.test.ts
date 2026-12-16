import { describe, expect, it } from "vitest";
import { gridFromFunction } from "../grid";
import { curvatures, ruggedness, slopeAspect, smooth, tpi } from "../terrain";

const T = (deg: number) => Math.tan((deg * Math.PI) / 180);
const at = (a: Float32Array, w: number, c: number, r: number) => a[r * w + c];

describe("slopeAspect", () => {
  it("piano a 30 gradi inclinato verso sud", () => {
    const g = gridFromFunction((_e, n) => n * T(30), 20, 20, 10);
    const { slope, aspect } = slopeAspect(g);
    expect(at(slope, 20, 10, 10)).toBeCloseTo(30, 1);
    expect(Math.abs(at(aspect, 20, 10, 10) - 180)).toBeLessThan(0.1);
    expect(slope[0]).toBeNaN(); // bordo
  });
  it("esposizioni cardinali", () => {
    const east = gridFromFunction((e) => e * T(20), 20, 20, 10); // sale a est, scende a ovest
    expect(Math.abs(at(slopeAspect(east).aspect, 20, 10, 10) - 270)).toBeLessThan(0.1);
    const north = gridFromFunction((_e, n) => -n * T(20), 20, 20, 10); // scende a nord
    const a = at(slopeAspect(north).aspect, 20, 10, 10);
    expect(Math.min(a, 360 - a)).toBeLessThan(0.1);
    const west = gridFromFunction((e) => -e * T(20), 20, 20, 10);
    expect(Math.abs(at(slopeAspect(west).aspect, 20, 10, 10) - 90)).toBeLessThan(0.1);
  });
  it("NaN nel kernel propaga", () => {
    const g = gridFromFunction((_e, n) => n * T(30), 10, 10, 10);
    g.z[5 * 10 + 5] = Number.NaN;
    const { slope } = slopeAspect(g);
    expect(slope[5 * 10 + 5]).toBeNaN();
    expect(slope[5 * 10 + 6]).toBeNaN();
    expect(slope[5 * 10 + 8]).not.toBeNaN();
  });
});

describe("curvatures", () => {
  it("piano: curvature nulle", () => {
    const g = gridFromFunction((e, n) => 0.3 * e + 0.2 * n, 20, 20, 10);
    const { plan, profile } = curvatures(g);
    expect(Math.abs(at(plan, 20, 10, 10))).toBeLessThan(1e-4);
    expect(Math.abs(at(profile, 20, 10, 10))).toBeLessThan(1e-4);
  });
  it("canalone: plan negativa; dorsale: plan positiva", () => {
    const gully = gridFromFunction((e, n) => 0.002 * (e - 100) ** 2 + 0.5 * n, 21, 21, 10);
    expect(at(curvatures(gully).plan, 21, 10, 10)).toBeLessThan(-0.003);
    const ridge = gridFromFunction((e, n) => -0.002 * (e - 100) ** 2 + 0.5 * n, 21, 21, 10);
    expect(at(curvatures(ridge).plan, 21, 10, 10)).toBeGreaterThan(0.003);
  });
  it("rollio convesso: profile positiva; conca: negativa", () => {
    // z = -k n^2 + pendenza costante: la pendenza aumenta scendendo (a sud) = convesso
    const roll = gridFromFunction((_e, n) => -0.002 * (n - 100) ** 2 + 0.5 * n, 21, 21, 10);
    // a nord di 100 il terreno scende verso sud: scegli cella con n<100 -> pendenza dz/dn>0 e diminuisce -> usare n=60 (row 14)
    const pRoll = at(curvatures(roll).profile, 21, 10, 14);
    expect(pRoll).toBeGreaterThan(0.003);
    const hollow = gridFromFunction((_e, n) => 0.002 * (n - 100) ** 2 + 0.5 * n, 21, 21, 10);
    expect(at(curvatures(hollow).profile, 21, 10, 14)).toBeLessThan(-0.003);
  });
  it("paraboloide: plan e profile sono dello stesso segno in cima/in fondo", () => {
    const bowl = gridFromFunction((e, n) => 0.002 * ((e - 100) ** 2 + (n - 100) ** 2), 21, 21, 10);
    const { plan, profile } = curvatures(bowl);
    const i = 10 * 21 + 14; // fuori dal centro, pendenza non nulla
    expect(plan[i]).toBeLessThan(0);
    expect(profile[i]).toBeLessThan(0);
    const dome = gridFromFunction((e, n) => -0.002 * ((e - 100) ** 2 + (n - 100) ** 2), 21, 21, 10);
    const d = curvatures(dome);
    expect(d.plan[i]).toBeGreaterThan(0);
    expect(d.profile[i]).toBeGreaterThan(0);
  });
});

describe("tpi", () => {
  it("piano: 0; canalone: negativo; dorsale: positivo", () => {
    const plane = gridFromFunction((e, n) => 0.3 * e + 0.2 * n, 31, 31, 10);
    expect(Math.abs(at(tpi(plane, 30), 31, 15, 15))).toBeLessThan(1e-3);
    const gully = gridFromFunction((e) => 0.002 * (e - 150) ** 2, 31, 31, 10);
    expect(at(tpi(gully, 30), 31, 15, 15)).toBeLessThan(-0.5);
    const ridge = gridFromFunction((e) => -0.002 * (e - 150) ** 2, 31, 31, 10);
    expect(at(tpi(ridge, 30), 31, 15, 15)).toBeGreaterThan(0.5);
  });
  it("NaN: la cella nodata resta NaN e i vicini ignorano il buco", () => {
    const g = gridFromFunction(() => 100, 11, 11, 10);
    g.z[5 * 11 + 5] = Number.NaN;
    const t = tpi(g, 20);
    expect(t[5 * 11 + 5]).toBeNaN();
    expect(t[5 * 11 + 6]).toBeCloseTo(0, 5);
  });
});

describe("ruggedness", () => {
  it("piano inclinato: ~0", () => {
    const g = gridFromFunction((e, n) => 0.4 * e - 0.3 * n, 20, 20, 10);
    expect(at(ruggedness(g), 20, 10, 10)).toBeLessThan(1e-4);
  });
  it("rilievo irregolare: maggiore del piano", () => {
    const g = gridFromFunction((e, n) => 8 * Math.sin(e / 7) * Math.cos(n / 5), 30, 30, 10);
    const r = at(ruggedness(g, 5), 30, 15, 15);
    expect(r).toBeGreaterThan(0.01);
    expect(r).toBeLessThanOrEqual(1);
  });
  it("bordo NaN", () => {
    const g = gridFromFunction(() => 0, 10, 10, 10);
    expect(ruggedness(g)[0]).toBeNaN();
  });
});

describe("smooth", () => {
  it("conserva un piano all'interno e i NaN", () => {
    const g = gridFromFunction((e, n) => 0.3 * e + 0.2 * n, 21, 21, 10);
    g.z[3] = Number.NaN;
    const s = smooth(g, 1);
    expect(at(s.z, 21, 10, 10)).toBeCloseTo(at(g.z, 21, 10, 10), 3);
    expect(s.z[3]).toBeNaN();
  });
  it("riduce il rumore", () => {
    const g = gridFromFunction((e, n) => ((Math.floor(e / 10) + Math.floor(n / 10)) % 2 ? 1 : -1), 21, 21, 10);
    expect(Math.abs(at(smooth(g, 1.5).z, 21, 10, 10))).toBeLessThan(0.3);
  });
});
