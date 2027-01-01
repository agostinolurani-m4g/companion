import { afterEach, describe, expect, it, vi } from "vitest";
import { readFieldFeatures, selectFieldFeatures } from "@/lib/offline/field-features";
import { OUTDOOR_KIND_META } from "@/lib/outdoor/kinds";

const peak = OUTDOOR_KIND_META.peak!;
const VIEW = { south: 46.2, west: 9.3, north: 46.4, east: 9.5 };

const feature = (id: string, geometry: GeoJSON.Geometry, kind = "peak", grp: string = peak.group): GeoJSON.Feature => ({
  type: "Feature",
  geometry,
  properties: { id, kind, grp, name: id, ele: null, color: "#000" },
});
const point = (lng: number, lat: number): GeoJSON.Geometry => ({ type: "Point", coordinates: [lng, lat] });
const fc = (...features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const ids = (r: ReturnType<typeof selectFieldFeatures>) => r.geojson.features.map((f) => f.properties!.id);

/** CacheStorage con un solo pacchetto, salvato come fa downloadFieldBundle. */
function stubBundle(features: GeoJSON.FeatureCollection) {
  const url = "https://app.test/api/v2/features?south=46.2&west=9.3&north=46.4&east=9.5&zoom=18&fill=0";
  vi.stubGlobal("caches", {
    has: async () => true,
    open: async () => ({
      keys: async () => [{ url: "https://tiles.mapterhorn.com/12/1/1.webp" }, { url }],
      match: async () => new Response(JSON.stringify({ geojson: features })),
    }),
  });
}

describe("POI dei pacchetti offline", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rilegge il pacchetto per una vista diversa da quella scaricata, null se non la tocca", async () => {
    stubBundle(fc(feature("x", point(9.4, 46.3))));
    const near = await readFieldFeatures({ bbox: { south: 46.29, west: 9.39, north: 46.31, east: 9.41 }, zoom: 14 });
    expect(near && ids(near)).toEqual(["x"]);
    expect(await readFieldFeatures({ bbox: { south: 45, west: 7, north: 45.1, east: 7.1 }, zoom: 14 })).toBeNull();
  });

  it("tiene solo gli elementi nella vista, comprese le linee che la attraversano", () => {
    const line: GeoJSON.Geometry = { type: "LineString", coordinates: [[9.0, 46.3], [9.8, 46.3]] };
    const r = selectFieldFeatures([fc(feature("dentro", point(9.4, 46.3)), feature("fuori", point(10.5, 46.3)), feature("linea", line))], {
      bbox: VIEW,
      zoom: 18,
    });
    expect(ids(r)).toEqual(["dentro", "linea"]);
  });

  it("un elemento presente in due pacchetti compare una volta", () => {
    const a = fc(feature("x", point(9.4, 46.3)));
    const r = selectFieldFeatures([a, a], { bbox: VIEW, zoom: 18 });
    expect(ids(r)).toEqual(["x"]);
    expect(r.counts).toEqual([{ grp: peak.group, n: 1 }]);
  });

  it("applica zoom e gruppi come il server", () => {
    const all = [fc(feature("x", point(9.4, 46.3)), feature("y", point(9.4, 46.3), "peak", "altro"))];
    expect(ids(selectFieldFeatures(all, { bbox: VIEW, zoom: peak.minZoom - 1 }))).toEqual([]);
    const r = selectFieldFeatures(all, { bbox: VIEW, zoom: 18, groups: [peak.group] });
    expect(ids(r)).toEqual(["x"]);
    expect(r.counts.map((c) => c.grp).sort()).toEqual([peak.group, "altro"].sort());
  });
});
