import { describe, expect, it } from "vitest";
import {
  filterFeaturesByKinds,
  parsePlanSection,
  parsePoiKinds,
  poiKindGroups,
  resolvePlanActivity,
  sectionOverlays,
} from "@/lib/plan-url-params";

describe("plan-url-params", () => {
  it("parsePlanSection accetta solo bike e trek", () => {
    expect(parsePlanSection("bike")).toBe("bike");
    expect(parsePlanSection("trek")).toBe("trek");
    expect(parsePlanSection("ski")).toBeNull();
    expect(parsePlanSection(null)).toBeNull();
  });

  it("resolvePlanActivity: activity valida, poi default di sezione, poi hike", () => {
    expect(resolvePlanActivity("mtb", "bike")).toBe("mtb");
    expect(resolvePlanActivity(null, "bike")).toBe("gravel");
    expect(resolvePlanActivity("boh", "trek")).toBe("hike");
    expect(resolvePlanActivity(null, null)).toBe("hike");
  });

  it("sectionOverlays riusa i livelli degli sport e non ha duplicati", () => {
    const bike = sectionOverlays("bike");
    expect(bike).toEqual(expect.arrayContaining(["waymarked_cycling", "waymarked_mtb", "road_surface"]));
    expect(new Set(bike).size).toBe(bike.length);
    expect(sectionOverlays("trek")).toContain("waymarked_hiking");
    expect(sectionOverlays("bike")).toBe(bike);
  });

  it("parsePoiKinds: alias, id reali, scarti e duplicati", () => {
    expect(parsePoiKinds("rifugio,bivacco")).toEqual(["alpine_hut", "wilderness_hut"]);
    expect(parsePoiKinds("drinking_water, shop_supermarket,bicycle_repair")).toEqual([
      "drinking_water",
      "shop_supermarket",
      "bicycle_repair",
    ]);
    expect(parsePoiKinds("rifugi,alpine_hut,xxx,,")).toEqual(["alpine_hut"]);
    expect(parsePoiKinds(null)).toEqual([]);
  });

  it("poiKindGroups e filterFeaturesByKinds", () => {
    expect(poiKindGroups(["alpine_hut", "wilderness_hut", "drinking_water"])).toEqual(["shelter", "water"]);
    const fc: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { kind: "alpine_hut" } },
        { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { kind: "bench" } },
      ],
    };
    expect(filterFeaturesByKinds(fc, ["alpine_hut"])?.features).toHaveLength(1);
    expect(filterFeaturesByKinds(fc, [])).toBe(fc);
  });
});
