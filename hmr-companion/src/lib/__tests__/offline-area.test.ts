import { describe, expect, it } from "vitest";
import { bboxFromCoords, bestMaxZoom, estimateArea, OFFLINE_MAX_TILES, offlineUrls, tileRange } from "@/lib/offline/area";
import { extraFieldBundleUrls } from "@/lib/offline/field-bundle";

// Valchiavenna, ~20 × 20 km.
const AREA = { south: 46.25, west: 9.3, north: 46.43, east: 9.56 };

describe("aree offline", () => {
  it("intervallo di tile coerente con lo zoom", () => {
    const z10 = tileRange(AREA, 10);
    const z14 = tileRange(AREA, 14);
    expect(z10.count).toBeGreaterThanOrEqual(1);
    expect(z14.count).toBeGreaterThan(z10.count * 20);
  });

  it("stima e zoom massimo dentro il limite", () => {
    const est = estimateArea(AREA);
    expect(est.tiles).toBeGreaterThan(100);
    expect(est.bytes).toBeGreaterThan(1_000_000);
    expect(bestMaxZoom(AREA)).toBe(14);
    const alps = { south: 45.5, west: 6.5, north: 47.5, east: 11.5 };
    const z = bestMaxZoom(alps);
    expect(z).toBeLessThan(14);
    expect(estimateArea(alps, z).tiles).toBeLessThanOrEqual(OFFLINE_MAX_TILES);
  });

  it("URL: tilejson, vettoriali, DEM e font", () => {
    const urls = offlineUrls(AREA, 12, "https://tiles.openfreemap.org/planet/v1/{z}/{x}/{y}.pbf");
    expect(urls[0]).toBe("https://tiles.openfreemap.org/planet");
    expect(urls.some((u) => u.startsWith("https://tiles.openfreemap.org/planet/v1/12/"))).toBe(true);
    expect(urls.some((u) => u.startsWith("https://tiles.mapterhorn.com/12/"))).toBe(true);
    expect(urls.some((u) => u.includes("/fonts/Noto%20Sans%20Regular/0-255.pbf"))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
    // Vista d'apertura della mappa (z5) e i caratteri che usa: senza, offline si vede solo il rilievo.
    expect(urls.some((u) => u.startsWith("https://tiles.openfreemap.org/planet/v1/5/"))).toBe(true);
    expect(urls.some((u) => u.includes("/fonts/Noto%20Sans%20Bold/512-767.pbf"))).toBe(true);
  });

  it("calcola bbox con buffer attorno alla traccia e URL campo (POI + EAWS)", () => {
    const b = bboxFromCoords([[10.0, 46.2], [10.1, 46.25]], 2);
    expect(b).not.toBeNull();
    expect(b!.north).toBeGreaterThan(46.25);
    expect(b!.south).toBeLessThan(46.2);
    const extras = extraFieldBundleUrls(b!, { includePois: true, includeAvalanche: true });
    expect(extras.some((u) => u.startsWith("/api/v2/features?"))).toBe(true);
    expect(extras).toContain("/api/v2/ski/avalanche");
  });
});
