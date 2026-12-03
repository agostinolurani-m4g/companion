import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { tileBbox, splitBbox4, type C2cOutingDetail, type C2cOutingSummary } from "@/lib/camptocamp";
import {
  migrateC2cOutings,
  outingsByIds,
  outingsForRoute,
  outingTrack,
  recentOutingsInBbox,
  upsertOutingDetail,
  upsertOutingSummary,
} from "@/lib/c2c-outings/store";
import { c2cRouteIdFromUrl, hasAvalancheWarning, ratingTone } from "@/lib/c2c-outings/types";

const summary: C2cOutingSummary = {
  document_id: 1968568,
  locales: [{ lang: "fr", title: "Poudreuse au dessus de Chandolin" }],
  geometry: { geom: '{"type":"Point","coordinates":[848128.118829,5820709.071066]}', has_geom_detail: true },
  activities: ["skitouring"],
  condition_rating: "good",
  date_start: "2026-11-22",
  date_end: "2026-11-22",
  elevation_max: 2550,
  height_diff_up: 550,
  ski_rating: "1.2",
  img_count: 1,
  author: { name: "Sonja" },
  license: { id: "CC-BY-NC-ND-3.0", url: "https://creativecommons.org/licenses/by-nc-nd/3.0/" },
};

const detail: C2cOutingDetail = {
  ...summary,
  author: null,
  locales: [{ lang: "fr", title: "Poudreuse au dessus de Chandolin", conditions: "  Super neige.  ", weather: "Jour blanc", avalanches: "" }],
  geometry: {
    geom: summary.geometry!.geom,
    geom_detail: '{"type":"MultiLineString","coordinates":[[[848000,5820700,0],[848100,5820800,0]],[[848200,5820900],[848300,5821000]]]}',
  },
  snow_quality: "excellent",
  snow_quantity: "good",
  avalanche_signs: ["no"],
  elevation_up_snow: 2000,
  elevation_down_snow: 2000,
  frequentation: "some",
  associations: { routes: [{ document_id: 55734 }], users: [{ document_id: 7897, name: "Sonja" }] },
};

describe("c2c outings store", () => {
  function setup() {
    const db = new Database(":memory:");
    migrateC2cOutings(db);
    return db;
  }

  it("salva l'elenco, poi il dettaglio con itinerari, testi originali e traccia", () => {
    const db = setup();
    upsertOutingSummary(db, summary, 1);
    let [o] = outingsByIds(db, [1968568]);
    expect(o.title).toBe("Poudreuse au dessus de Chandolin");
    expect(o.conditions).toBeNull();
    expect(outingsForRoute(db, 55734)).toHaveLength(0);

    upsertOutingDetail(db, detail, 2);
    [o] = outingsForRoute(db, 55734);
    expect(o.author).toBe("Sonja");
    expect(o.conditions).toBe("Super neige.");
    expect(o.avalanches).toBeNull();
    expect(o.avalanche_signs).toEqual(["no"]);
    expect(o.snow_up_m).toBe(2000);
    expect(o.license).toBe("CC-BY-NC-ND-3.0");
    expect(o.url).toBe("https://www.camptocamp.org/outings/1968568");

    const track = outingTrack(db, 1968568)!;
    expect(track.type).toBe("MultiLineString");
    const [lng, lat] = (track as GeoJSON.MultiLineString).coordinates[0][0];
    expect(lng).toBeCloseTo(7.618, 2);
    expect(lat).toBeCloseTo(46.24, 1);

    // Un nuovo passaggio dall'elenco non cancella il dettaglio.
    upsertOutingSummary(db, { ...summary, condition_rating: "average" }, 3);
    [o] = outingsByIds(db, [1968568]);
    expect(o.condition_rating).toBe("average");
    expect(o.conditions).toBe("Super neige.");

    expect(recentOutingsInBbox(db, { west: 7, south: 46, east: 8, north: 47 }, "2026-11-01")).toHaveLength(1);
    expect(recentOutingsInBbox(db, { west: 7, south: 46, east: 8, north: 47 }, "2026-11-23")).toHaveLength(0);
  });

  it("etichette e helper", () => {
    expect(c2cRouteIdFromUrl("https://www.camptocamp.org/routes/55734/fr/illhorn")).toBe(55734);
    expect(c2cRouteIdFromUrl("https://example.org/routes/1")).toBeNull();
    expect(hasAvalancheWarning(["no"])).toBe(false);
    expect(hasAvalancheWarning(["no", "recent_avalanche"])).toBe(true);
    expect(ratingTone("good")).toBe("ok");
    expect(ratingTone("awful")).toBe("bad");
  });
});

describe("tileBbox", () => {
  it("divide finché ogni riquadro sta sotto la soglia", async () => {
    // Densità uniforme: 1 documento per unità² → bbox 100×100 = 10 000.
    const count = async (b: { west: number; south: number; east: number; north: number }) =>
      (b.east - b.west) * (b.north - b.south);
    const tiles = await tileBbox({ west: 0, south: 0, east: 100, north: 100 }, count, 3000);
    expect(tiles).toHaveLength(4);
    expect(tiles.every((t) => t.total <= 3000)).toBe(true);
    expect(tiles.reduce((n, t) => n + t.total, 0)).toBe(10_000);
    expect(splitBbox4({ west: 0, south: 0, east: 2, north: 2 })[3]).toEqual({ west: 1, south: 1, east: 2, north: 2 });
  });
});
