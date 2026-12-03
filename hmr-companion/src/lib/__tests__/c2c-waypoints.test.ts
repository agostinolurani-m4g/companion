import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import type { C2cWaypointDetail, C2cWaypointSummary } from "@/lib/camptocamp";
import {
  accessPointsForRoute,
  migrateC2cWaypoints,
  waypointsForRoute,
} from "@/lib/outdoor/c2c-waypoints-store";
import { c2cWaypointFeatureId, importC2cWaypoints } from "@/lib/outdoor/enrich";
import {
  c2cWaypointKind,
  nameSimilarity,
  parseC2cWaypoint,
} from "@/lib/outdoor/sources/camptocamp-waypoints";
import { getFeatureLinks, migrateOutdoorStore, upsertOutdoorFeature } from "@/lib/outdoor/store";

// Frammenti reali ridotti dall'API camptocamp (12/2026).
const accessSummary: C2cWaypointSummary = {
  document_id: 104226,
  locales: [{ lang: "fr", title: "Bessans - La Bessannaise", summary: "Centre sportif" }],
  geometry: { geom: '{"type": "Point", "coordinates": [780479.874265075, 5673471.6997526]}' },
  waypoint_type: "access",
  elevation: 1737,
  public_transportation_rating: "good service",
  license: {
    id: "CC-BY-SA-3.0",
    url: "https://creativecommons.org/licenses/by-sa/3.0/",
    attribution_url: "https://www.camptocamp.org/waypoints/history/104226/fr",
  },
};

const hutDetail: C2cWaypointDetail = {
  document_id: 1688175,
  locales: [
    {
      lang: "fr",
      title: "Ferme refuge du Vallon d'en Haut",
      summary: "Ferme d'alpage qui offre restauration et couchage",
      access: "Bessans/Le Villaron par le GR5 - 2h30",
    },
  ],
  geometry: { geom: '{"type": "Point", "coordinates": [779825.381984, 5677677.10022]}' },
  waypoint_type: "hut",
  elevation: 2290,
  capacity: null,
  capacity_staffed: 20,
  url: "https://www.ecuriedepanino.com/notre-alpage-l-alpage-du-vallon/",
  phone: "+33 6 69 00 43 21",
  custodianship: "accessible_when_wardened",
  associations: { all_routes: { total: 2, documents: [{ document_id: 1688190, activities: ["skitouring"] }, { document_id: 55, activities: ["hiking"] }] } },
  license: { id: "CC-BY-SA-3.0", attribution_url: "https://www.camptocamp.org/waypoints/history/1688175/fr" },
};

function memDb() {
  const db = new Database(":memory:");
  migrateOutdoorStore(db);
  migrateC2cWaypoints(db);
  return db;
}

describe("parseC2cWaypoint", () => {
  it("legge un accesso dalla lista", () => {
    const w = parseC2cWaypoint(accessSummary)!;
    expect(w.id).toBe(104226);
    expect(w.type).toBe("access");
    expect(w.name).toBe("Bessans - La Bessannaise");
    expect(w.ele).toBe(1737);
    expect(w.lat).toBeCloseTo(45.0, 0);
    expect(w.lng).toBeCloseTo(7.0, 0);
    expect(w.license).toBe("CC BY-SA 3.0");
    expect(w.detailed).toBe(false);
    expect(w.routeIds).toEqual([]);
  });

  it("legge contatti, capienza e itinerari dal dettaglio", () => {
    const w = parseC2cWaypoint(hutDetail)!;
    expect(w.capacityStaffed).toBe(20);
    expect(w.phone).toBe("+33 6 69 00 43 21");
    expect(w.website).toContain("ecuriedepanino");
    expect(w.routeIds).toEqual([1688190, 55]);
    expect(w.access).toContain("GR5");
    expect(w.detailed).toBe(true);
  });

  it("scarta waypoint senza coordinate", () => {
    expect(parseC2cWaypoint({ document_id: 1, waypoint_type: "hut" })).toBeNull();
  });

  it("mappa i tipi sulla taxonomy", () => {
    expect(c2cWaypointKind("hut")).toEqual({ grp: "shelter", kind: "alpine_hut" });
    expect(c2cWaypointKind("shelter")?.kind).toBe("wilderness_hut");
    expect(c2cWaypointKind("access")?.kind).toBe("parking");
    expect(c2cWaypointKind("webcam")).toBeNull();
  });

  it("similarità dei nomi ignora le parole generiche", () => {
    expect(nameSimilarity("Rifugio Sellières", "Refuge Selliéres")).toBe(1);
    expect(nameSimilarity("Rifugio Sella", "Rifugio Quintino")).toBe(0);
    expect(nameSimilarity("", "Rifugio Sella")).toBe(0);
  });
});

describe("importC2cWaypoints", () => {
  let db: Database.Database;
  beforeEach(() => {
    db = memDb();
  });

  it("crea un punto quando non c'è corrispondenza e salva link + associazioni", () => {
    const w = parseC2cWaypoint(hutDetail)!;
    const stats = importC2cWaypoints(db, [w]);
    expect(stats.hut).toMatchObject({ fetched: 1, linked: 0, created: 1 });
    const id = c2cWaypointFeatureId(1688175);
    const row = db.prepare(`SELECT * FROM outdoor_features WHERE id = ?`).get(id) as { source: string; kind: string; ele: number };
    expect(row).toMatchObject({ source: "camptocamp-wp", kind: "alpine_hut", ele: 2290 });
    const links = getFeatureLinks(db, id);
    expect(links).toHaveLength(1);
    expect(JSON.parse(links[0].payload_json).license).toBe("CC BY-SA 3.0");
    expect(waypointsForRoute(1688190, db)).toHaveLength(1);
  });

  it("collega alla feature OSM vicina con nome simile e non crea duplicati", () => {
    const w = parseC2cWaypoint(hutDetail)!;
    upsertOutdoorFeature(db, {
      osmType: "node",
      osmId: 42,
      grp: "shelter",
      kind: "alpine_hut",
      name: "Refuge du Vallon d'en Haut",
      lat: w.lat + 0.0015,
      lng: w.lng,
      tags: { name: "Refuge du Vallon d'en Haut" },
    });
    const stats = importC2cWaypoints(db, [w]);
    expect(stats.hut).toMatchObject({ linked: 1, created: 0 });
    expect(getFeatureLinks(db, "n42")[0].source).toBe("camptocamp-wp");
    expect((db.prepare(`SELECT COUNT(*) n FROM outdoor_features`).get() as { n: number }).n).toBe(1);
  });

  it("non collega feature di tipo incompatibile o lontane senza nome", () => {
    const w = parseC2cWaypoint(hutDetail)!;
    upsertOutdoorFeature(db, { osmType: "node", osmId: 1, grp: "transport", kind: "parking", name: "", lat: w.lat, lng: w.lng, tags: {} });
    upsertOutdoorFeature(db, { osmType: "node", osmId: 2, grp: "shelter", kind: "alpine_hut", name: "Altro", lat: w.lat + 0.002, lng: w.lng, tags: { name: "Altro" } });
    expect(importC2cWaypoints(db, [w]).hut).toMatchObject({ linked: 0, created: 1 });
  });

  it("è idempotente", () => {
    const w = parseC2cWaypoint(hutDetail)!;
    importC2cWaypoints(db, [w]);
    importC2cWaypoints(db, [w]);
    expect((db.prepare(`SELECT COUNT(*) n FROM outdoor_features`).get() as { n: number }).n).toBe(1);
    expect((db.prepare(`SELECT COUNT(*) n FROM c2c_route_waypoints`).get() as { n: number }).n).toBe(2);
    expect((db.prepare(`SELECT COUNT(*) n FROM feature_links`).get() as { n: number }).n).toBe(1);
  });

  it("l'import da lista non cancella le associazioni già note", () => {
    const d = parseC2cWaypoint(hutDetail)!;
    importC2cWaypoints(db, [d]);
    importC2cWaypoints(db, [parseC2cWaypoint({ ...hutDetail, associations: undefined, phone: undefined, url: undefined, capacity_staffed: undefined })!]);
    expect(waypointsForRoute(55, db)).toHaveLength(1);
    expect(waypointsForRoute(55, db)[0].phone).toBe("+33 6 69 00 43 21");
  });
});

describe("accessPointsForRoute", () => {
  it("restituisce solo i punti di accesso con coordinate e quota", () => {
    const db = memDb();
    const access = parseC2cWaypoint({ ...accessSummary, associations: { all_routes: { total: 1, documents: [{ document_id: 1688190 }] } } } as C2cWaypointDetail)!;
    importC2cWaypoints(db, [access, parseC2cWaypoint(hutDetail)!]);
    const pts = accessPointsForRoute(1688190, db);
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ id: 104226, type: "access", ele: 1737 });
    expect(pts[0].lat).toBeGreaterThan(40);
    expect(accessPointsForRoute(999, db)).toEqual([]);
  });
});
