import { describe, expect, it } from "vitest";
import { reversePlaceFromNominatim } from "@/lib/geocoding";
import { ALONG_CELL_DEG, ALONG_MAX_POIS, alongCells, poisWithinRoute } from "@/lib/poi-along";

const route: [number, number][] = [
  [9.0, 45.0],
  [9.5, 45.0],
  [9.5, 45.5],
];

describe("poisWithinRoute", () => {
  it("tiene solo i punti nel raggio, in ordine di km", () => {
    const { items } = poisWithinRoute(
      route,
      [
        { id: "fine", lat: 45.4, lng: 9.505 },
        { id: "inizio", lat: 45.004, lng: 9.1 },
        { id: "lontano", lat: 45.2, lng: 9.2 },
      ],
      1000,
    );
    expect(items.map((p) => p.id)).toEqual(["inizio", "fine"]);
    expect(items[0].dist_m).toBeGreaterThan(430);
    expect(items[0].dist_m).toBeLessThan(460);
    expect(items[0].along_km).toBeCloseTo(7.9, 0);
    expect(items[1].along_km).toBeGreaterThan(80);
  });

  it("misura giusto anche lontano dalla latitudine di partenza", () => {
    const { items } = poisWithinRoute([[9, 38], [9, 46]], [{ lat: 46, lng: 9.01 }], 5000);
    expect(items[0].dist_m).toBeCloseTo(773, -1);
  });

  it("oltre il tetto tiene i più vicini", () => {
    const pts = Array.from({ length: ALONG_MAX_POIS + 10 }, (_, i) => ({ i, lat: 45 + i * 1e-6, lng: 9.2 }));
    const { items, truncated } = poisWithinRoute(route, pts, 1000);
    expect(truncated).toBe(true);
    expect(items).toHaveLength(ALONG_MAX_POIS);
    expect(Math.max(...items.map((p) => p.i))).toBe(ALONG_MAX_POIS - 1);
  });
});

describe("alongCells", () => {
  it("copre ogni punto della traccia con il suo raggio", () => {
    const cells = alongCells(route, 1000);
    for (const [lng, lat] of route) {
      expect(cells.some(([s, w, n, e]) => lat >= s && lat <= n && lng >= w && lng <= e)).toBe(true);
    }
    expect(cells.every(([s, , n]) => Math.abs(n - s - ALONG_CELL_DEG) < 1e-9)).toBe(true);
  });
});

describe("reversePlaceFromNominatim", () => {
  it("nome, località e strada", () => {
    const p = reversePlaceFromNominatim({
      name: "Via Roma",
      category: "highway",
      address: { village: "Bormio", county: "Sondrio", state: "Lombardia", country: "Italia" },
    });
    expect(p).toEqual({ name: "Via Roma", locality: "Bormio", area: "Bormio, Sondrio, Lombardia", isRoad: true });
  });
  it("in mare o fuori copertura: null", () => {
    expect(reversePlaceFromNominatim({ error: "Unable to geocode" })).toBeNull();
  });
});
