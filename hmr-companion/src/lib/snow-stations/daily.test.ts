import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { archiveBulletins, bulletinHistory, migrateAvalancheArchive } from "@/lib/avalanche-archive";
import { aggregateDaily, dailyForStation, migrateSnowDaily, romeDay, seasonStartDay, upsertDaily } from "@/lib/snow-stations/daily";
import { stationLabel } from "@/lib/snow-stations/map-query";
import type { RegionBulletin } from "@/lib/avalanche-caaml";

const H = 3_600_000;

describe("aggregateDaily", () => {
  it("raggruppa per giorno Rome e calcola media, max, risalita e T", () => {
    const t0 = Date.parse("2026-12-10T05:00:00Z"); // 06:00 Rome
    const pts = Array.from({ length: 6 }, (_, i) => ({ t: t0 + i * H, hs: 40 + i * 2, ta: -5 + i }));
    const [d] = aggregateDaily(pts);
    expect(d.day).toBe("2026-12-10");
    expect(d.hsCm).toBe(45);
    expect(d.hsMax).toBe(50);
    expect(d.hn24Cm).toBe(10);
    expect(d.taMin).toBe(-5);
    expect(d.taMax).toBe(0);
    expect(d.samples).toBe(6);
  });
  it("la mezzanotte locale separa i giorni", () => {
    const rows = aggregateDaily([
      { t: Date.parse("2026-12-10T22:30:00Z"), hs: 10, ta: null },
      { t: Date.parse("2026-12-10T23:30:00Z"), hs: 12, ta: null },
    ]);
    expect(rows.map((r) => r.day)).toEqual(["2026-12-10", "2026-12-11"]);
  });
  it("romeDay e seasonStartDay", () => {
    expect(romeDay(Date.parse("2026-12-10T23:30:00Z"))).toBe("2026-12-11");
    expect(seasonStartDay(Date.parse("2027-02-01T10:00:00Z"))).toBe("2026-10-01");
    expect(seasonStartDay(Date.parse("2026-11-01T10:00:00Z"))).toBe("2026-10-01");
  });
});

describe("snow_station_daily", () => {
  it("upsert idempotente e giorno parziale non peggiora quello completo", () => {
    const db = new Database(":memory:");
    migrateSnowDaily(db);
    migrateSnowDaily(db);
    const full = { day: "2026-12-10", hsCm: 50, hsMax: 55, hn24Cm: 3, taMin: -4, taMax: 1, samples: 48, hsKind: "mean" as const };
    upsertDaily(db, "slf", "DAV2", [full]);
    upsertDaily(db, "slf", "DAV2", [{ ...full, hsCm: 10, samples: 5 }]);
    upsertDaily(db, "slf", "DAV2", [full]);
    const rows = dailyForStation(db, "slf:DAV2", "2026-12-01", "2026-12-31");
    expect(rows).toHaveLength(1);
    expect(rows[0].hs_cm).toBe(50);
  });
});

describe("avalanche archive", () => {
  const b = (id: string, danger: number, pub: string): RegionBulletin => ({
    regionId: id, regionName: "Test", bulletinId: null, provider: { name: "ARPA", website: null }, lang: "it",
    publicationTime: pub, validFrom: null, validUntil: null, unscheduled: false, maxDanger: danger, ratingNote: null,
    ratings: [{ level: danger, raw: String(danger), elevation: { lower: null, upper: null }, aspects: [], period: "all_day" }],
    problems: [{ type: "wind_slab", label: "x", aspects: ["N"], elevation: { lower: "2000", upper: null }, size: 2, period: "all_day", comment: "testo" }],
    tendency: null, highlights: null, activityComment: null, snowpackComment: null,
  });
  it("archivia solo fornitori con licenza nota, idempotente, vince la pubblicazione più recente", () => {
    const db = new Database(":memory:");
    migrateAvalancheArchive(db);
    expect(archiveBulletins(db, "FR", "2026-12-10", [b("FR-1", 3, "2026-12-09T16:00:00Z")])).toBe(0);
    archiveBulletins(db, "IT-25", "2026-12-10", [b("IT-25-LO-01", 2, "2026-12-09T16:00:00Z")]);
    archiveBulletins(db, "IT-25", "2026-12-10", [b("IT-25-LO-01", 3, "2026-12-09T17:00:00Z")]);
    archiveBulletins(db, "IT-25", "2026-12-10", [b("IT-25-LO-01", 1, "2026-12-09T10:00:00Z")]);
    const h = bulletinHistory(db, "IT-25-LO-01", "2026-12-01", "2026-12-31");
    expect(h).toHaveLength(1);
    expect(h[0].max_danger).toBe(3);
    expect(h[0].license).toBe("CC BY 4.0");
    expect(h[0].problems[0].type).toBe("wind_slab");
  });
});

describe("stationLabel", () => {
  it("formatta HS e neve fresca", () => {
    expect(stationLabel(120, 15)).toBe("120 cm · +15");
    expect(stationLabel(80, 0)).toBe("80 cm");
    expect(stationLabel(null, 3)).toBe("");
  });
});
