import { describe, expect, it } from "vitest";
import {
  SECTION_IDS,
  SECTIONS,
  exploreHref,
  plannerHref,
  routeHref,
  sectionForSport,
  sectionSports,
} from "@/lib/sections";
import { isUserRouteActivity } from "@/lib/sports";

describe("sections", () => {
  it("ha tre sezioni con href coerenti", () => {
    expect(SECTION_IDS).toEqual(["ski", "bike", "trek"]);
    expect(SECTIONS.bike.href).toBe("/v2/bike");
    expect(SECTIONS.trek.href).toBe("/v2/trekking");
    expect(SECTIONS.ski.href).toBe("/v2/scialpinismo");
  });

  it("usa solo sport validi e senza duplicati tra sezioni", () => {
    const all = SECTION_IDS.flatMap((id) => sectionSports(id));
    expect(all.every((s) => isUserRouteActivity(s))).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });

  it("bike: gravel, mtb, bikepacking primari, road secondario", () => {
    expect(SECTIONS.bike.primary).toEqual(["gravel", "mtb", "bikepacking"]);
    expect(SECTIONS.bike.secondary).toEqual(["road"]);
  });

  it("sectionForSport", () => {
    expect(sectionForSport("gravel")).toBe("bike");
    expect(sectionForSport("road")).toBe("bike");
    expect(sectionForSport("hike")).toBe("trek");
    expect(sectionForSport("ski")).toBe("ski");
    expect(sectionForSport("run")).toBeNull();
  });

  it("costruisce i link al pianificatore", () => {
    expect(plannerHref("gravel")).toBe("/v2/plan?activity=gravel");
    expect(exploreHref("hike")).toBe("/v2/plan?mode=explore&activity=hike");
    expect(routeHref("a b")).toBe("/v2/plan?route=a%20b");
  });

  it("link con sezione, più giorni e filtri POI", () => {
    expect(plannerHref("gravel", { section: "bike" })).toBe("/v2/plan?activity=gravel&section=bike");
    expect(plannerHref("hike", { section: "trek", multiday: true })).toBe(
      "/v2/plan?activity=hike&section=trek&tab=outing",
    );
    expect(exploreHref("hike", { poi: ["alpine_hut", "wilderness_hut"] })).toBe(
      "/v2/plan?mode=explore&activity=hike&poi=alpine_hut,wilderness_hut",
    );
    expect(exploreHref("hike", { poi: [] })).toBe("/v2/plan?mode=explore&activity=hike");
  });
});
