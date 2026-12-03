import { describe, expect, it } from "vitest";
import {
  formatDMS,
  formatMapHash,
  inSwitzerland,
  parseMapHash,
  toDMS,
  toLV95,
  toUTM,
} from "../coords-format";

describe("coords-format", () => {
  it("DMS", () => {
    expect(toDMS(46.952406, "lat")).toBe(`46°57'08.7"N`);
    expect(toDMS(-7.5, "lng")).toBe(`7°30'00.0"W`);
    expect(formatDMS(0, 0)).toBe(`0°00'00.0"N 0°00'00.0"E`);
  });

  it("LV95: vecchio osservatorio di Berna (coordinate WGS84) = 2600000 / 1200000", () => {
    const { e, n } = toLV95(46.95108, 7.43864);
    expect(Math.abs(e - 2600000)).toBeLessThan(2);
    expect(Math.abs(n - 1200000)).toBeLessThan(2);
  });

  it("Svizzera: dentro e fuori", () => {
    expect(inSwitzerland(46.95, 7.44)).toBe(true);
    expect(inSwitzerland(45.46, 9.19)).toBe(false);
  });

  it("UTM: meridiano centrale e equatore", () => {
    const u = toUTM(0, 9)!;
    expect(u.zone).toBe(32);
    expect(u.easting).toBeCloseTo(500000, 0);
    expect(u.northing).toBeCloseTo(0, 0);
    const m = toUTM(46.952406, 9)!;
    expect(m.band).toBe("T");
    expect(m.easting).toBeCloseTo(500000, 0);
    // 46.952406° N sul meridiano centrale: N ≈ 5 200 100 m (k0 = 0.9996)
    expect(m.northing).toBeGreaterThan(5_199_000);
    expect(m.northing).toBeLessThan(5_201_500);
  });

  it("UTM: sud emisfero con falso nord", () => {
    expect(toUTM(-1, 9)!.northing).toBeGreaterThan(9_880_000);
  });

  it("hash: parse e format", () => {
    const h = parseMapHash("#map=12.50/46.95000/7.44000/30/45&pin=46.9,7.4");
    expect(h.view).toEqual({ zoom: 12.5, lat: 46.95, lng: 7.44, bearing: 30, pitch: 45 });
    expect(h.pin).toEqual({ lat: 46.9, lng: 7.4 });
    expect(formatMapHash(h)).toBe("#map=12.50/46.95000/7.44000/30/45&pin=46.90000,7.40000");
    expect(formatMapHash({ view: { zoom: 5, lat: 1, lng: 2 } })).toBe("#map=5.00/1.00000/2.00000");
  });

  it("hash: valori non validi ignorati", () => {
    expect(parseMapHash("#map=99/200/3")).toEqual({});
    expect(parseMapHash("")).toEqual({});
    expect(parseMapHash("#pin=abc")).toEqual({});
  });
});
