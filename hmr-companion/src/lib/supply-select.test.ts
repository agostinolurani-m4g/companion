import { describe, expect, it } from "vitest";
import { filterSupplyStops, pickInlineStops } from "./supply-select";
import type { PlannedStop, SupplyCategory } from "./supply-types";

function stop(km: number, category: SupplyCategory, onRoute = true, name = `p${km}`): PlannedStop {
  return {
    candidate: { id: `${category}-${km}`, kind: "x", kindLabel: "Fontana", category, name, lat: 0, lng: 0, alongKm: km, offRouteM: onRoute ? 10 : 800 },
    onRoute,
    open: { state: "unknown", label: "" },
    day: 1,
  } as unknown as PlannedStop;
}

describe("pickInlineStops", () => {
  it("non supera il massimo anche con migliaia di candidati", () => {
    const all: PlannedStop[] = [];
    for (let i = 0; i < 2300; i++) all.push(stop(i * 0.06, i % 2 ? "water" : "food"));
    const out = pickInlineStops(all, [], { max: 40 });
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.length).toBeGreaterThan(0);
  });
  it("un punto per categoria per fascia, preferendo il sul-percorso", () => {
    const out = pickInlineStops([stop(1, "water", false), stop(2, "water", true), stop(3, "food", true)], []);
    expect(out.map((s) => s.candidate.alongKm)).toEqual([2, 3]);
  });
  it("con troppi candidati privilegia i tratti scoperti", () => {
    const all = [stop(5, "water"), stop(15, "water"), stop(25, "water")];
    const out = pickInlineStops(all, [{ fromKm: 20, toKm: 30 } as never], { max: 1 });
    expect(out[0].candidate.alongKm).toBe(25);
  });
});

describe("filterSupplyStops", () => {
  const all = [stop(1, "water", true, "Fontana Rossa"), stop(2, "food", true), stop(3, "water", false)];
  it("filtra per categoria, deviazione e testo", () => {
    const cats = new Set<SupplyCategory>(["water"]);
    expect(filterSupplyStops(all, { cats, detours: false, query: "" })).toHaveLength(1);
    expect(filterSupplyStops(all, { cats, detours: true, query: "" })).toHaveLength(2);
    expect(filterSupplyStops(all, { cats, detours: true, query: "rossa" })).toHaveLength(1);
  });
});
