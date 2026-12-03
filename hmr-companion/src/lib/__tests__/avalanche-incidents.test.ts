import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrateAvalancheIncidents, upsertIncidents } from "@/lib/avalanche-incidents/store";
import { incidentAggregates, incidentsInBbox, incidentsNear } from "@/lib/avalanche-incidents/query";
import { parseSlfCsv } from "@/lib/avalanche-incidents/sources/slf";
import { parseC2cXreport, type C2cXreport } from "@/lib/avalanche-incidents/sources/c2c-xreports";

// Estratto reale del CSV SLF (preambolo, intestazione e riga con campo quotato avvolti come nell'originale).
const SLF = [
  "WSL Institute for Snow and Avalanche Research SLF",
  "Avalanche accidents in Switzerland since 1970-1971",
  "Update: 2025-02-10 08:56 (UTC)",
  '"avalanche.id,date,date.quality,hydrological.year,canton,municipality,""start.zone.coordinates.latitude"",""start.zone.coordinates.longitude"",coordinates.quality,start.zone.elevation,start.zone.slope.aspect,start.zone.inclination,""forecasted.dangerlevel.rating1"",""forecasted.dangerlevel.rating1.subdivision"",""forecasted.dangerlevel.rating2"",""forecasted.dangerlevel.rating2.subdivision"",""forecasted.most.dangerous.aspect.and.elevation"",number.dead,number.caught,number.fully.buried,activity"',
  "094f1b42-4a6f-4388-911e-6d2f85437099,1970-12-27,0,1970/71,SG,Mels,46.95853095,9.38751935,0,2770,NE,,,,,,,0,1,1,tour",
  "d248b0f6-70f5-49b1-bf5f-0147fcc05555,1971-01-03,0,1970/71,GR,Davos,46.69935397,9.92359508,0,2470,NW,,3,,,,,1,1,1,tour",
  '"ce05dcd8-6f01-45cb-82ee-990f7637530a,2024-06-27,0,2023/24,VS,""St. Niklaus"",46.12193704,7.84862752,,3736,NE,,,,,,,0,2,0,"',
  "9a72293a-3b2f-46a6-91b6-7bfd7100ec90,1971-01-29,0,1970/71,BE,Adelboden,,,,2230,SE,,,,,,,0,1,0,offpiste",
].join("\n");

const XR: C2cXreport = {
  document_id: 1892920,
  locales: [{ lang: "fr", title: "Avalanche Chablais, secteur Chalets de MENS" }],
  geometry: { geom: '{"type": "Point", "coordinates": [753284.170928, 5831786.341598]}' },
  elevation: 1645,
  date: "2026-02-20",
  event_type: "avalanche",
  event_activity: "skitouring",
  nb_participants: 2,
  nb_impacted: 2,
  avalanche_level: "level_4",
  avalanche_slope: "slope_gt_45",
  license: {
    id: "CC-BY-NC-ND-3.0",
    url: "https://creativecommons.org/licenses/by-nc-nd/3.0/",
    attribution_url: "https://www.camptocamp.org/xreports/history/1892920/fr",
  },
};

describe("parseSlfCsv", () => {
  const rows = parseSlfCsv(SLF);
  it("legge righe normali e avvolte, scartando quelle senza coordinate", () => {
    expect(rows.map((r) => r.extId)).toEqual([
      "094f1b42-4a6f-4388-911e-6d2f85437099",
      "d248b0f6-70f5-49b1-bf5f-0147fcc05555",
      "ce05dcd8-6f01-45cb-82ee-990f7637530a",
    ]);
  });
  it("mappa campi, attività, licenza", () => {
    const r = rows[1];
    expect(r).toMatchObject({
      date: "1971-01-03",
      elevation: 2470,
      aspect: "NW",
      danger_level: 3,
      caught: 1,
      buried: 1,
      killed: 1,
      activity: "ski_touring",
      place: "Davos (GR)",
      license: "CC-BY-4.0",
      non_commercial: false,
      description: null,
    });
    expect(rows[2].place).toBe("St. Niklaus (VS)");
    expect(rows[2].activity).toBeNull();
  });
});

describe("parseC2cXreport", () => {
  it("converte un xreport di valanga, marcandolo non commerciale", () => {
    const r = parseC2cXreport(XR, { ...XR, author: { name: "Mario" }, locales: [{ lang: "fr", title: "T", description: "Testo originale" }] });
    expect(r).toMatchObject({
      source: "c2c",
      extId: "1892920",
      danger_level: 4,
      caught: 2,
      activity: "ski_touring",
      place: "T",
      description: "Testo originale",
      non_commercial: true,
      license: "CC-BY-NC-ND-3.0",
      url: "https://www.camptocamp.org/xreports/history/1892920/fr",
    });
    expect(r!.attribution).toContain("Mario");
    expect(r!.lat).toBeGreaterThan(46);
    expect(r!.lng).toBeGreaterThan(6);
  });
  it("ignora tipi diversi da valanga", () => {
    expect(parseC2cXreport({ ...XR, event_type: "person_fall" })).toBeNull();
  });
});

describe("store e query", () => {
  const db = new Database(":memory:");
  migrateAvalancheIncidents(db);
  migrateAvalancheIncidents(db); // idempotente
  const slf = parseSlfCsv(SLF);
  const c2c = parseC2cXreport(XR)!;
  upsertIncidents(db, [...slf, c2c], 1);
  upsertIncidents(db, [...slf, c2c], 2);

  it("upsert idempotente", () => {
    expect((db.prepare("SELECT COUNT(*) AS n FROM avalanche_incidents").get() as { n: number }).n).toBe(4);
  });
  it("incidentsNear ordina per distanza e rispetta il raggio", () => {
    const near = incidentsNear(db, 46.7, 9.92, 10, { includeNonCommercial: false });
    expect(near.map((i) => i.place)).toEqual(["Davos (GR)"]);
    expect(near[0].distance_km).toBeLessThan(2);
    const wide = incidentsNear(db, 46.8, 9.7, 60, { includeNonCommercial: false });
    expect(wide.length).toBe(2);
    expect(wide[0].distance_km!).toBeLessThanOrEqual(wide[1].distance_km!);
  });
  it("le fonti non commerciali sono escluse salvo abilitazione", () => {
    const box = [4.5, 45.5, 8.5, 47];
    expect(incidentsInBbox(db, ...(box as [number, number, number, number]), { includeNonCommercial: false }).some((i) => i.source === "c2c")).toBe(false);
    expect(incidentsInBbox(db, ...(box as [number, number, number, number]), { includeNonCommercial: true }).some((i) => i.source === "c2c")).toBe(true);
  });
  it("aggregati per esposizione e quota", () => {
    const s = incidentAggregates(incidentsInBbox(db, 5, 45, 11, 48, { includeNonCommercial: false }));
    expect(s.total).toBe(3);
    expect(s.killed).toBe(1);
    expect(s.byAspect).toMatchObject({ NE: 2, NW: 1 });
    expect(s.byElevationBand).toMatchObject({ "2500-3000": 1, "2000-2500": 1, ">=3000": 1 });
  });
});
