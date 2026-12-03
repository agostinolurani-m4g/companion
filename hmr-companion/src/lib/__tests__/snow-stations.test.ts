import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { parseLombardiaSeries, parseLombardiaStations, sensorIndex } from "@/lib/snow-stations/providers/arpa-lombardia";
import { parseBolzanoSeries, parseBolzanoStations } from "@/lib/snow-stations/providers/bolzano";
import { parseGeosphereMeta, parseGeosphereSeries } from "@/lib/snow-stations/providers/geosphere";
import { cleanHs, deriveNewSnow, summarizeSeries, type SeriesPoint } from "@/lib/snow-stations/providers/shared";
import { parseSlfSeries, parseSlfStations } from "@/lib/snow-stations/providers/slf";
import { migrateSnowStations, stationsNear, upsertSnowObservations, upsertSnowStations } from "@/lib/snow-stations/store";
import { fmtAge, fmtElevationDiff, haversineKm, isStale } from "@/lib/snow-stations/types";

const H = 3_600_000;

describe("parser SLF IMIS", () => {
  it("tiene solo le stazioni SNOW_FLAT", () => {
    const st = parseSlfStations([
      { code: "DAV2", label: "Bärentälli", lon: 9.8194, lat: 46.6989, elevation: 2558, country_code: "CH", type: "SNOW_FLAT" },
      { code: "VSC1", label: "Piz San Jon", lon: 10.339, lat: 46.753, elevation: 3092, country_code: "CH", type: "WIND" },
    ]);
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ provider: "slf", code: "DAV2", elevationM: 2558, license: "CC BY 4.0" });
  });
  it("serie: HS e temperatura per stazione", () => {
    const m = parseSlfSeries([
      { station_code: "SLF2", measure_date: "2026-12-02T13:00:00Z", HS: 16.22, TA_30MIN_MEAN: 0.233 },
      { station_code: "SLF2", measure_date: "2026-12-02T13:30:00Z", HS: 15.2, TA_30MIN_MEAN: null },
    ]);
    const s = m.get("SLF2")!;
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ t: Date.parse("2026-12-02T13:00:00Z"), hs: 16.22, ta: 0.233 });
  });
});

describe("parser GeoSphere", () => {
  const meta = {
    stations: [
      { type: "INDIVIDUAL", id: "11266", name: "ACHENKIRCH CAMPINGPLATZ", lat: 47.4994, lon: 11.7067, altitude: 931, is_active: true },
      { id: "99", name: "SPENTA", lat: 47, lon: 12, altitude: 500, is_active: false },
    ],
  };
  it("metadati: solo stazioni attive", () => {
    const st = parseGeosphereMeta(meta);
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ code: "11266", elevationM: 931, license: "CC BY 4.0" });
  });
  it("serie: timestamps condivisi, null scartati", () => {
    const m = parseGeosphereSeries({
      timestamps: ["2026-12-03T12:30+00:00", "2026-12-03T12:40+00:00"],
      features: [
        {
          properties: {
            station: "11266",
            parameters: { SCHNEE: { data: [null, 2.0] }, TL: { data: [1.4, 1.5] } },
          },
        },
      ],
    });
    const s = m.get("11266")!;
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ hs: null, ta: 1.4 });
    expect(s[1]).toMatchObject({ hs: 2, ta: 1.5, t: Date.parse("2026-12-03T12:40:00Z") });
  });
});

describe("parser ARPA Lombardia", () => {
  const sensors = [
    { idsensore: "8009", tipologia: "Altezza Neve", idstazione: "835", nomestazione: "Valdisotto Oga S. Colombano", quota: "2300", lat: "46.45356516", lng: "10.30596404", storico: "N" },
    { idsensore: "8010", tipologia: "Temperatura", idstazione: "835", nomestazione: "Valdisotto Oga S. Colombano", quota: "2300", lat: "46.45356516", lng: "10.30596404", storico: "N" },
    { idsensore: "1", tipologia: "Altezza Neve", idstazione: "7", nomestazione: "Dismessa", quota: "100", lat: "45", lng: "9", storico: "S" },
  ];
  it("anagrafica: solo sensori neve attivi", () => {
    const st = parseLombardiaStations(sensors);
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ code: "835", elevationM: 2300, license: "CC0 1.0" });
  });
  it("serie: ora solare UTC+1, stato VA, -9999 scartato", () => {
    const idx = sensorIndex(sensors);
    const m = parseLombardiaSeries(
      [
        { idsensore: "8009", data: "2026-12-03T12:40:00.000", valore: "31", stato: "VA" },
        { idsensore: "8010", data: "2026-12-03T12:40:00.000", valore: "0.4", stato: "VA" },
        { idsensore: "8009", data: "2026-12-03T12:50:00.000", valore: "-9999", stato: "VA" },
        { idsensore: "8009", data: "2026-12-03T13:00:00.000", valore: "33", stato: "NA" },
      ],
      idx,
    );
    const s = m.get("835")!;
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ t: Date.parse("2026-12-03T11:40:00Z"), hs: 31, ta: 0.4 });
  });
});

describe("parser Bolzano (Open Data Hub)", () => {
  const latest = {
    data: [
      { scode: "15000SF", sname: "Senales Teufelsegg", mvalidtime: "2026-12-03 11:00:00.000+0000", mvalue: 33.7, scoordinate: { srid: 4326, x: 10.7647, y: 46.7847 } },
      { scode: "90000SF", sname: "Lauregno Clozner Loch", mvalidtime: "2021-06-10 21:30:00.000+0000", mvalue: -3.7, scoordinate: { srid: 4326, x: 11.0283, y: 46.5134 } },
    ],
  };
  it("anagrafica: filtra le stazioni mute", () => {
    expect(parseBolzanoStations(latest)).toHaveLength(2);
    const st = parseBolzanoStations(latest, Date.parse("2025-01-01T00:00:00Z"));
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ code: "15000SF", lat: 46.7847, lng: 10.7647, elevationM: null, license: "CC0 1.0" });
  });
  it("serie: snow-level e air-temperature uniti per istante", () => {
    const m = parseBolzanoSeries({
      data: [
        { scode: "15000SF", tname: "snow-level", mvalue: 32.9, mvalidtime: "2026-12-01 00:00:00.000+0000" },
        { scode: "15000SF", tname: "air-temperature", mvalue: -9.2, mvalidtime: "2026-12-01 00:00:00.000+0000" },
      ],
    });
    expect(m.get("15000SF")).toEqual([{ t: Date.parse("2026-12-01T00:00:00Z"), hs: 32.9, ta: -9.2 }]);
  });
});

function series(hsByHourAgo: Array<[number, number]>, end = Date.parse("2026-12-03T12:00:00Z")): SeriesPoint[] {
  return hsByHourAgo.map(([h, hs]) => ({ t: end - h * H, hs, ta: null }));
}

describe("neve fresca derivata", () => {
  it("HS in crescita: HN = salita sul minimo", () => {
    const s = series([
      [24, 10],
      [18, 10],
      [12, 22],
      [6, 30],
      [0, 34],
    ]);
    expect(deriveNewSnow(s, 24)).toBe(24);
  });
  it("assestamento e rumore sotto 1 cm: zero", () => {
    const s = series([
      [24, 40],
      [12, 38],
      [0, 37.5],
    ]);
    expect(deriveNewSnow(s, 24)).toBe(0);
  });
  it("serie troppo corta per la finestra: null", () => {
    const s = series([
      [22, 10],
      [10, 15],
      [0, 20],
    ]);
    expect(deriveNewSnow(s, 72)).toBeNull();
    expect(deriveNewSnow(s, 24)).toBe(10);
  });
  it("nevicata dopo uno scioglimento non viene persa", () => {
    const s = series([
      [72, 50],
      [48, 50],
      [36, 42],
      [24, 40],
      [12, 52],
      [0, 55],
    ]);
    expect(deriveNewSnow(s, 72)).toBe(15);
  });
  it("summarizeSeries: ultima lettura e temperatura recente", () => {
    const base = Date.parse("2026-12-03T12:00:00Z");
    const o = summarizeSeries("slf", "X", [
      { t: base - 24 * H, hs: 10, ta: null },
      { t: base, hs: 20, ta: null },
      { t: base - 0.5 * H, hs: null, ta: -3 },
    ])!;
    expect(o).toMatchObject({ observedAt: base, hsCm: 20, hn24Cm: 10, taC: -3 });
  });
  it("cleanHs: rumore negativo a 0, assurdi scartati", () => {
    expect(cleanHs(-1.2)).toBe(0);
    expect(cleanHs(-50)).toBeNull();
    expect(cleanHs("12.5")).toBe(12.5);
    expect(cleanHs(null)).toBeNull();
  });
});

describe("store e ricerca per distanza", () => {
  function mkDb() {
    const db = new Database(":memory:");
    migrateSnowStations(db);
    return db;
  }
  const meta = (code: string, lat: number, lng: number, elevationM: number | null = 2000) => ({
    provider: "slf" as const,
    code,
    name: `Stazione ${code}`,
    lat,
    lng,
    elevationM,
    license: "CC BY 4.0",
    attribution: "SLF",
    sourceUrl: "https://www.slf.ch",
  });

  it("migrate idempotente e upsert senza duplicati", () => {
    const db = mkDb();
    migrateSnowStations(db);
    upsertSnowStations(db, [meta("A", 46.8, 9.8)]);
    upsertSnowStations(db, [{ ...meta("A", 46.8, 9.8), name: "Nuovo nome" }]);
    const rows = db.prepare("SELECT id, name FROM snow_stations").all() as { id: string; name: string }[];
    expect(rows).toEqual([{ id: "slf:A", name: "Nuovo nome" }]);
  });

  it("ordina per distanza, rispetta raggio e limite, usa l'ultima lettura", () => {
    const db = mkDb();
    upsertSnowStations(db, [meta("FAR", 46.95, 9.8), meta("NEAR", 46.81, 9.8), meta("MID", 46.87, 9.8), meta("OUT", 48, 9.8)]);
    const t = Date.parse("2026-12-03T12:00:00Z");
    upsertSnowObservations(db, [
      { provider: "slf", code: "NEAR", observedAt: t - H, hsCm: 20, hn24Cm: 1, hn72Cm: 2, taC: -2 },
      { provider: "slf", code: "NEAR", observedAt: t, hsCm: 25, hn24Cm: 5, hn72Cm: 6, taC: -3 },
    ]);
    const res = stationsNear(db, 46.8, 9.8, 25, 5);
    expect(res.map((s) => s.code)).toEqual(["NEAR", "MID", "FAR"]);
    expect(res[0]).toMatchObject({ hs_cm: 25, hn24_cm: 5, observed_at: t });
    expect(res[1].hs_cm).toBeNull();
    expect(stationsNear(db, 46.8, 9.8, 25, 2).map((s) => s.code)).toEqual(["NEAR", "MID"]);
    expect(stationsNear(db, 46.8, 9.8, 5, 5).map((s) => s.code)).toEqual(["NEAR"]);
  });

  it("le letture oltre 7 giorni vengono potate", () => {
    const db = mkDb();
    upsertSnowStations(db, [meta("A", 46.8, 9.8)]);
    const t = Date.parse("2026-12-03T12:00:00Z");
    upsertSnowObservations(db, [{ provider: "slf", code: "A", observedAt: t - 8 * 86_400_000, hsCm: 1, hn24Cm: null, hn72Cm: null, taC: null }]);
    upsertSnowObservations(db, [{ provider: "slf", code: "A", observedAt: t, hsCm: 2, hn24Cm: null, hn72Cm: null, taC: null }]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM snow_observations").get() as { n: number }).n).toBe(1);
  });
});

describe("helper di formattazione", () => {
  it("haversine ~111 km per grado di latitudine", () => {
    expect(haversineKm(46, 9, 47, 9)).toBeGreaterThan(110);
    expect(haversineKm(46, 9, 47, 9)).toBeLessThan(112);
  });
  it("stale oltre 48 h", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(isStale(now - 47 * H, now)).toBe(false);
    expect(isStale(now - 49 * H, now)).toBe(true);
    expect(isStale(null, now)).toBe(true);
    expect(fmtAge(now - 3 * H, now)).toBe("3 h fa");
  });
  it("differenza di quota", () => {
    expect(fmtElevationDiff(2200, 2000)).toBe("+200 m");
    expect(fmtElevationDiff(1900, 2000)).toBe("−100 m");
    expect(fmtElevationDiff(null, 2000)).toBeNull();
  });
});
