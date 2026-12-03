import { describe, expect, it } from "vitest";
import {
  aspectSnowlineOffset,
  estimateSnowline,
  quantizeSnowline,
  seasonalSnowline,
  snowAlpha,
  snowShade,
  WINTER_SNOWLINE_M,
} from "@/lib/map/snow-cover";

const base = { slopeDeg: 20, aspectDeg: 90, curvature: 0, noise: 0, snowlineM: 1800 };

describe("quota neve", () => {
  it("stima la soglia dalla griglia, robusta a un outlier", () => {
    const cells = [500, 900, 1200, 1500, 1700, 1900, 2100, 2400, 2800].map((e) => ({
      elevM: e,
      depthCm: e > 1800 ? 40 : 0,
    }));
    cells.push({ elevM: 600, depthCm: 30 }); // outlier
    const s = estimateSnowline(cells);
    expect(s).not.toBeNull();
    expect(s!).toBeGreaterThan(1650);
    expect(s!).toBeLessThan(1950);
  });
  it("null con pochi dati", () => {
    expect(estimateSnowline([{ elevM: 1000, depthCm: 3 }])).toBeNull();
    expect(estimateSnowline([{ elevM: 1000, depthCm: null }])).toBeNull();
  });
  it("tutto senza neve: sopra la vetta; tutto innevato: sotto il minimo", () => {
    const mk = (d: number) => [800, 1200, 1600, 2000, 2400, 2800].map((e) => ({ elevM: e, depthCm: d }));
    expect(estimateSnowline(mk(0))!).toBeGreaterThan(2800);
    expect(estimateSnowline(mk(30))!).toBeLessThan(800);
  });
  it("quota stagionale: inverno bassa, agosto alta, nord piu bassa", () => {
    const jan = seasonalSnowline(new Date("2026-01-15T12:00:00Z"), 46);
    const aug = seasonalSnowline(new Date("2026-08-05T12:00:00Z"), 46);
    expect(jan).toBeGreaterThanOrEqual(900);
    expect(jan).toBeLessThanOrEqual(1300);
    expect(aug).toBeGreaterThan(2900);
    expect(seasonalSnowline(new Date("2026-01-15T12:00:00Z"), 49)).toBeLessThan(jan);
  });
  it("quantizza a 50 m", () => {
    expect(quantizeSnowline(1474)).toBe(1450);
    expect(quantizeSnowline(1476)).toBe(1500);
    expect(WINTER_SNOWLINE_M).toBe(700);
  });
});

describe("copertura nevosa", () => {
  it("niente neve sotto, neve piena molto sopra", () => {
    expect(snowAlpha({ ...base, elevM: 1000 })).toBe(0);
    expect(snowAlpha({ ...base, elevM: 2800 })).toBeGreaterThan(0.9);
  });
  it("pareti ripide mostrano la roccia", () => {
    expect(snowAlpha({ ...base, elevM: 2800, slopeDeg: 70 })).toBeLessThan(0.1);
  });
  it("creste convesse sono spazzate", () => {
    const flat = snowAlpha({ ...base, elevM: 2800 });
    const ridge = snowAlpha({ ...base, elevM: 2800, curvature: 1 });
    expect(ridge).toBeLessThan(flat * 0.6);
  });
  it("versanti nord hanno la neve piu in basso dei sud", () => {
    expect(aspectSnowlineOffset(0)).toBeLessThan(0);
    expect(aspectSnowlineOffset(180)).toBeGreaterThan(0);
    const e = 1750;
    expect(snowAlpha({ ...base, elevM: e, aspectDeg: 0 })).toBeGreaterThan(snowAlpha({ ...base, elevM: e, aspectDeg: 180 }));
  });
  it("alpha sempre in 0..1", () => {
    for (let e = 0; e < 4500; e += 250)
      for (let s = 0; s < 90; s += 10) {
        const a = snowAlpha({ elevM: e, slopeDeg: s, aspectDeg: s * 4, curvature: (s - 45) / 45, noise: 0.7, snowlineM: 2000 });
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThanOrEqual(1);
      }
  });
});

describe("ombreggiatura", () => {
  it("versante NW piu chiaro del SE, piano a meta", () => {
    expect(snowShade(35, 315)).toBeGreaterThan(snowShade(35, 135));
    expect(snowShade(0, 0)).toBeCloseTo(0.5, 1);
  });
});

describe("roccia a vista", () => {
  it("compare sulle pareti ripide in quota, non sul piano né in basso", async () => {
    const { rockAlpha } = await import("@/lib/map/snow-cover");
    expect(rockAlpha({ elevM: 2600, slopeDeg: 15, noise: 0, snow: 0 })).toBe(0);
    expect(rockAlpha({ elevM: 2600, slopeDeg: 60, noise: 0, snow: 0 })).toBeGreaterThan(0.8);
    expect(rockAlpha({ elevM: 500, slopeDeg: 60, noise: 0, snow: 0 })).toBe(0);
  });
  it("la neve copre la roccia", async () => {
    const { rockAlpha, compositeSnowRock } = await import("@/lib/map/snow-cover");
    expect(rockAlpha({ elevM: 2600, slopeDeg: 60, noise: 0, snow: 1 })).toBe(0);
    const px = compositeSnowRock([255, 255, 255], 0.5, [80, 80, 80], 0.8);
    expect(px.a).toBeCloseTo(0.9, 5);
    expect(px.rgb[0]).toBeGreaterThan(80);
    expect(px.rgb[0]).toBeLessThan(255);
    expect(compositeSnowRock([255, 255, 255], 0, [80, 80, 80], 0).a).toBe(0);
  });
});

describe("roccia 2D", () => {
  it("non disegna nulla sui pendii moderati e su quote basse", async () => {
    const { rockAlpha } = await import("@/lib/map/snow-cover");
    expect(rockAlpha({ elevM: 2200, slopeDeg: 30, noise: 0, snow: 0 })).toBe(0);
    expect(rockAlpha({ elevM: 2200, slopeDeg: 37, noise: 0, snow: 0 })).toBe(0);
    expect(rockAlpha({ elevM: 600, slopeDeg: 70, noise: 0, snow: 0 })).toBe(0);
  });
  it("rockContrast: luce NW piu chiara dell'ombra, creste piu chiare dei canali, sempre in 0..1", async () => {
    const { rockContrast } = await import("@/lib/map/snow-cover");
    expect(rockContrast(0.9, 0, 0)).toBeGreaterThan(rockContrast(0.2, 0, 0));
    expect(rockContrast(0.5, 1, 0)).toBeGreaterThan(rockContrast(0.5, -1, 0));
    for (const sh of [0, 0.5, 1]) for (const c of [-1, 1]) for (const g of [-1, 1]) {
      const v = rockContrast(sh, c, g);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
  it("NO_SNOW_LINE_M non produce neve", async () => {
    const { snowAlpha, NO_SNOW_LINE_M } = await import("@/lib/map/snow-cover");
    expect(snowAlpha({ elevM: 4500, slopeDeg: 10, aspectDeg: 0, curvature: 0, noise: 0, snowlineM: NO_SNOW_LINE_M })).toBe(0);
  });
});
