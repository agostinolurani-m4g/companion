import { describe, expect, it } from "vitest";
import {
  SUPPLY_KINDS,
  categoryMaxCorridorM,
  chunkBboxes,
  dedupeCandidates,
  hitsToCandidates,
  isUsableSupplyRow,
  mergeOverpass,
  overpassKind,
  rowToCandidate,
  supplyKindLabel,
  type SupplyRow,
} from "./supply-candidates";
import type { SupplyCandidate } from "./supply-types";

function row(kind: string, tags: Record<string, string> = {}, over: Partial<SupplyRow> = {}): SupplyRow {
  return { id: `x-${kind}`, kind, name: null, lat: 46, lng: 11, ele: null, tags_json: JSON.stringify(tags), ...over };
}
const hit = { distM: 120.4, alongKm: 3.2 };

describe("rowToCandidate", () => {
  it("mappa i tag nei campi", () => {
    const c = rowToCandidate(
      row("cafe", { opening_hours: "Mo-Su 08:00-20:00", "contact:phone": "+39 0471", website: "bar.it", "check_date:opening_hours": "2025-06-12", seasonal: "summer" }, { name: "Bar Sole", ele: 1200 }),
      "food",
      hit,
      "local",
    );
    expect(c).toMatchObject({
      name: "Bar Sole",
      openingHours: "Mo-Su 08:00-20:00",
      phone: "+39 0471",
      website: "https://bar.it",
      checkDate: "2025-06-12",
      seasonal: true,
      offRouteM: 120,
      alongKm: 3.2,
      ele: 1200,
      kindLabel: "Bar / caffè",
      source: "local",
    });
  });

  it("valida checkDate e tags_json rotto", () => {
    expect(rowToCandidate(row("cafe", { check_date: "ieri" }), "food", hit, "local").checkDate).toBeNull();
    expect(rowToCandidate(row("cafe", { "survey:date": "2024-09" }), "food", hit, "local").checkDate).toBe("2024-09");
    const broken = rowToCandidate({ ...row("cafe"), tags_json: "{nope" }, "food", hit, "local");
    expect(broken.openingHours).toBeNull();
    expect(broken.seasonal).toBe(false);
  });

  it("avvertenze acqua", () => {
    const w = (kind: string, tags: Record<string, string>) => rowToCandidate(row(kind, tags), "water", hit, "local").waterCaveat;
    expect(w("spring", {})).toBe("Sorgente: portata e potabilità da verificare");
    expect(w("fountain", {})).toBe("Potabilità non indicata");
    expect(w("fountain", { drinking_water: "yes" })).toBeNull();
    expect(w("drinking_water", { "drinking_water:legal": "no" })).toBe("Non potabile per legge: trattala");
    expect(w("drinking_water", {})).toBeNull();
  });

  it("hasShop solo per i distributori con shop", () => {
    expect(rowToCandidate(row("fuel", { shop: "convenience" }), "food", hit, "local").hasShop).toBe(true);
    expect(rowToCandidate(row("fuel", { shop: "no" }), "food", hit, "local").hasShop).toBe(false);
    expect(rowToCandidate(row("fuel"), "food", hit, "local").hasShop).toBe(false);
    expect(rowToCandidate(row("cafe", { shop: "yes" }), "food", hit, "local").hasShop).toBe(false);
  });

  it("etichette dei kind sintetici", () => {
    expect(supplyKindLabel("shop_bakery")).toBe("Panificio");
    expect(supplyKindLabel("shop_convenience")).toBe("Alimentari");
    expect(supplyKindLabel("fast_food")).toBe("Fast food");
    expect(supplyKindLabel("bar")).toBe("Bar");
  });
});

describe("isUsableSupplyRow", () => {
  const u = (kind: string, tags: Record<string, string>) => isUsableSupplyRow({ kind, tags_json: JSON.stringify(tags) });
  it("esclude non potabile, dismesso, privato", () => {
    expect(u("drinking_water", { drinking_water: "no" })).toBe(false);
    expect(u("fountain", { drinking_water: "not" })).toBe(false);
    expect(u("cafe", { "disused:amenity": "cafe" })).toBe(false);
    expect(u("cafe", { abandoned: "yes" })).toBe(false);
    expect(u("camp_site", { access: "private" })).toBe(false);
    expect(u("train_station", { railway: "disused" })).toBe(false);
  });
  it("tiene il resto", () => {
    expect(u("train_station", { usage: "tourism" })).toBe(true);
    expect(u("bus_stop", {})).toBe(true);
    expect(u("drinking_water", { drinking_water: "yes" })).toBe(true);
  });
});

describe("categorie", () => {
  it("alpine_hut in food e sleep", () => {
    expect("alpine_hut" in SUPPLY_KINDS.food).toBe(true);
    expect("alpine_hut" in SUPPLY_KINDS.sleep).toBe(true);
  });
  it("corridoi", () => {
    expect(categoryMaxCorridorM("water")).toBe(1000);
    expect(categoryMaxCorridorM("food")).toBe(1500);
    expect(categoryMaxCorridorM("bike")).toBe(3000);
    expect(categoryMaxCorridorM("bailout")).toBe(10000);
  });
  it("shop_outdoor solo se negozio bici", () => {
    const hits = (tags: Record<string, string>) =>
      hitsToCandidates("bike", [{ item: row("shop_outdoor", tags), distM: 100, alongKm: 1 }], "local");
    expect(hits({})).toHaveLength(0);
    expect(hits({ shop: "bicycle" })).toHaveLength(1);
    expect(hits({ "service:bicycle:repair": "yes" })).toHaveLength(1);
  });
  it("rispetta il corridoio per kind e scarta kind non della categoria", () => {
    const far = hitsToCandidates("bailout", [{ item: row("bus_stop"), distM: 2000, alongKm: 1 }], "local");
    expect(far).toHaveLength(0);
    const train = hitsToCandidates("bailout", [{ item: row("train_station"), distM: 8000, alongKm: 1 }], "local");
    expect(train).toHaveLength(1);
    expect(hitsToCandidates("water", [{ item: row("waterfall"), distM: 10, alongKm: 1 }], "local")).toHaveLength(0);
  });
  it("overpassKind", () => {
    expect(overpassKind({ shop: "deli" })?.kind).toBe("shop_convenience");
    expect(overpassKind({ amenity: "drinking_water" })?.category).toBe("water");
    expect(overpassKind({ amenity: "bench" })).toBeNull();
  });
});

function cand(id: string, over: Partial<SupplyCandidate>): SupplyCandidate {
  return {
    id,
    kind: "cafe",
    kindLabel: "Bar / caffè",
    category: "food",
    name: null,
    lat: 46,
    lng: 11,
    alongKm: 1,
    offRouteM: 100,
    ele: null,
    openingHours: null,
    checkDate: null,
    seasonal: false,
    phone: null,
    website: null,
    waterCaveat: null,
    hasShop: false,
    source: "local",
    ...over,
  };
}

describe("dedupe", () => {
  it("stesso nome entro 150 m: tiene il più vicino al percorso", () => {
    const out = dedupeCandidates([
      cand("a", { name: "Bar Sole", offRouteM: 200 }),
      cand("b", { name: "bar  sole", lat: 46.0005, offRouteM: 50 }),
    ]);
    expect(out.map((c) => c.id)).toEqual(["b"]);
  });
  it("senza nome entro 30 m, ma non oltre", () => {
    const near = dedupeCandidates([cand("a", {}), cand("b", { lat: 46.0001 })]);
    expect(near).toHaveLength(1);
    const far = dedupeCandidates([cand("a", {}), cand("b", { lat: 46.001 })]);
    expect(far).toHaveLength(2);
  });
  it("categorie diverse restano", () => {
    expect(dedupeCandidates([cand("a", { name: "X" }), cand("b", { name: "X", category: "sleep" })])).toHaveLength(2);
  });
  it("kind diversi, stesso nome a pochi metri: stesso posto, completa i dati", () => {
    const out = dedupeCandidates([
      cand("hut", { name: "Morteratsch", kind: "alpine_hut", offRouteM: 14 }),
      cand("rest", { name: "Morteratsch", kind: "restaurant", lat: 46.00008, offRouteM: 16, openingHours: "Mo-Su 08:00-18:00", phone: "+41 81 000 00 00" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("hut");
    expect(out[0].openingHours).toBe("Mo-Su 08:00-18:00");
    expect(out[0].phone).toBe("+41 81 000 00 00");
  });
  it("kind diversi restano se lontani, senza nome o vie d'uscita", () => {
    expect(dedupeCandidates([cand("a", { name: "X" }), cand("b", { name: "X", kind: "restaurant", lat: 46.001 })])).toHaveLength(2);
    expect(dedupeCandidates([cand("a", {}), cand("b", { kind: "restaurant" })])).toHaveLength(2);
    expect(
      dedupeCandidates([
        cand("t", { name: "Morteratsch", kind: "train_station", category: "bailout" }),
        cand("b", { name: "Morteratsch", kind: "bus_stop", category: "bailout" }),
      ]),
    ).toHaveLength(2);
  });
  it("mergeOverpass scarta i doppioni dei locali", () => {
    const local = [cand("a", { name: "Panetteria Rossi", kind: "shop_supermarket" })];
    const extra = [
      cand("osm:node/1", { name: "Panetteria Rossi", kind: "shop_bakery", source: "overpass" }),
      cand("osm:node/2", { name: "Altro", kind: "bar", lat: 46.01, alongKm: 2, source: "overpass" }),
    ];
    expect(mergeOverpass(local, extra).map((c) => c.id)).toEqual(["a", "osm:node/2"]);
  });
});

describe("chunkBboxes", () => {
  // ~400 km verso nord lungo lng 11, un punto ogni ~1 km
  const route: [number, number][] = Array.from({ length: 401 }, (_, i) => [11, 44 + (i * 1) / 111.32]);
  it("spezza i percorsi lunghi in pezzi da ~10 km", () => {
    const boxes = chunkBboxes(route, 1500);
    expect(boxes.length).toBeGreaterThanOrEqual(38);
    expect(boxes.length).toBeLessThanOrEqual(42);
    for (const [s, w, n, e] of boxes) {
      expect((n - s) * 111.32).toBeLessThan(10 + 2 * 1.5 + 1.2);
      expect(w).toBeLessThan(11);
      expect(e).toBeGreaterThan(11);
    }
  });
  it("copre tutta la traccia con pad", () => {
    const boxes = chunkBboxes(route, 1500);
    expect(Math.min(...boxes.map((b) => b[0]))).toBeLessThan(44);
    expect(Math.max(...boxes.map((b) => b[2]))).toBeGreaterThan(route[400][1]);
  });
  it("percorso breve = un solo bbox", () => {
    expect(chunkBboxes(route.slice(0, 5), 1000)).toHaveLength(1);
    expect(chunkBboxes([[11, 46]], 1000)).toHaveLength(0);
  });
});

describe("overpassKind fuori dal DB locale", () => {
  it("stazioni, rifugi, bici e acqua", () => {
    expect(overpassKind({ railway: "station", name: "Madulain" })).toEqual({ kind: "train_station", category: "bailout" });
    expect(overpassKind({ railway: "halt" })?.kind).toBe("train_station");
    expect(overpassKind({ railway: "station", station: "subway" })).toBeNull();
    expect(overpassKind({ tourism: "alpine_hut" })).toEqual({ kind: "alpine_hut", category: "sleep" });
    expect(overpassKind({ tourism: "wilderness_hut" })?.kind).toBe("wilderness_hut");
    expect(overpassKind({ shop: "bicycle" })).toEqual({ kind: "bicycle_repair", category: "bike" });
    expect(overpassKind({ aerialway: "station" })?.category).toBe("bailout");
    expect(overpassKind({ natural: "spring" })?.kind).toBe("spring");
    expect(overpassKind({ natural: "spring", drinking_water: "no" })).toBeNull();
    expect(overpassKind({ amenity: "fountain" })).toBeNull();
    expect(overpassKind({ amenity: "fountain", drinking_water: "yes" })?.kind).toBe("fountain");
  });
});
