import { describe, expect, it } from "vitest";
import type { ProfilePoint } from "@/lib/multiday";
import { buildEtaModel, defaultStart, zonedDateTime } from "@/lib/route-eta";

function flat(km: number, step = 5,ele: number | null = 100): ProfilePoint[] {
  const out: ProfilePoint[] = [];
  for (let k = 0; k <= km; k += step) out.push([9 + k * 0.001, 45, ele, k]);
  return out;
}

describe("zonedDateTime", () => {
  it("inverno: CET = UTC+1", () => {
    expect(zonedDateTime("2026-12-14", "07:00").toISOString()).toBe("2026-12-14T06:00:00.000Z");
  });
  it("estate: CEST = UTC+2", () => {
    expect(zonedDateTime("2026-07-14", "07:00").toISOString()).toBe("2026-07-14T05:00:00.000Z");
  });
  it("passaggio all'ora legale (2026-03-29)", () => {
    expect(zonedDateTime("2026-03-29", "01:30").toISOString()).toBe("2026-03-29T00:30:00.000Z");
    expect(zonedDateTime("2026-03-29", "07:00").toISOString()).toBe("2026-03-29T05:00:00.000Z");
  });
  it("passaggio all'ora solare (2026-10-25)", () => {
    expect(zonedDateTime("2026-10-25", "01:30").toISOString()).toBe("2026-10-24T23:30:00.000Z");
    expect(zonedDateTime("2026-10-25", "07:00").toISOString()).toBe("2026-10-25T06:00:00.000Z");
  });
  it("altro fuso", () => {
    expect(zonedDateTime("2026-12-14", "12:00", "UTC").toISOString()).toBe("2026-12-14T12:00:00.000Z");
  });
});

describe("defaultStart", () => {
  it("prima delle 06:30 locali: oggi alle 07:00", () => {
    expect(defaultStart(new Date("2026-12-10T05:00:00Z"))).toEqual({ date: "2026-12-10", time: "07:00" }); // 06:00 locali
  });
  it("dopo le 06:30: domani", () => {
    expect(defaultStart(new Date("2026-12-10T05:45:00Z"))).toEqual({ date: "2026-12-11", time: "07:00" }); // 06:45 locali
    expect(defaultStart(new Date("2026-12-10T15:00:00Z"))).toEqual({ date: "2026-12-11", time: "07:00" });
  });
  it("usa la data locale, non UTC", () => {
    expect(defaultStart(new Date("2026-12-10T23:30:00Z"))).toEqual({ date: "2026-12-11", time: "07:00" }); // 00:30 dell'11 locale: oggi
  });
});

describe("buildEtaModel", () => {
  const opts = { startDate: "2026-12-14", startTime: "07:00" };

  it("ETA monotone, partenza all'ora indicata", () => {
    const m = buildEtaModel(flat(40), "hike", opts);
    expect(m.etaAtKm(0).toISOString()).toBe("2026-12-14T06:00:00.000Z");
    let prev = 0;
    for (let k = 0; k <= 40; k += 2.5) {
      const t = m.etaAtKm(k).getTime();
      expect(t).toBeGreaterThanOrEqual(prev);
      prev = t;
    }
    expect(m.finish.getTime()).toBe(m.etaAtKm(40).getTime());
  });

  it("hike piano: 4 km/h in movimento, soste x1.15 sul tempo di orologio", () => {
    const m = buildEtaModel(flat(20), "hike", opts);
    expect(m.movingHoursBetween(0, 20)).toBeCloseTo(5, 1);
    const clockH = (m.etaAtKm(20).getTime() - m.etaAtKm(0).getTime()) / 3600000;
    expect(clockH).toBeCloseTo(5 * 1.15, 1);
  });

  it("bici: stopFactor 1.10, paceFactor rallenta", () => {
    const a = buildEtaModel(flat(50), "road", opts);
    const b = buildEtaModel(flat(50), "road", { ...opts, paceFactor: 1.25 });
    const ha = (a.finish.getTime() - a.etaAtKm(0).getTime()) / 3600000;
    const hb = (b.finish.getTime() - b.etaAtKm(0).getTime()) / 3600000;
    expect(ha).toBeCloseTo(2 * 1.1, 1);
    expect(hb / ha).toBeCloseTo(1.25, 2);
    expect(b.movingHoursBetween(0, 50)).toBeCloseTo(2.5, 1);
  });

  it("senza pernotti si continua nella notte", () => {
    const m = buildEtaModel(flat(150), "road", opts);
    expect(m.dayAtKm(150)).toBe(1);
    expect(m.finish.getTime() - m.etaAtKm(0).getTime()).toBeGreaterThan(4 * 3600000);
  });

  it("pernotti: giorno successivo riparte all'ora di partenza", () => {
    const m = buildEtaModel(flat(40), "hike", { ...opts, overnightKms: [20] });
    expect(m.dayAtKm(10)).toBe(1);
    expect(m.dayAtKm(20)).toBe(1);
    expect(m.dayAtKm(20.5)).toBe(2);
    expect(m.etaAtKm(20.5).getTime()).toBeGreaterThan(zonedDateTime("2026-12-15", "07:00").getTime());
    expect(m.etaAtKm(20.5).getTime()).toBeLessThan(zonedDateTime("2026-12-15", "09:00").getTime());
    expect(m.etaAtKm(20).getTime()).toBeLessThan(zonedDateTime("2026-12-15", "00:00").getTime());
  });

  it("quote null trattate come piano, km fuori range clampati", () => {
    const m = buildEtaModel(flat(10, 1, null), "hike", opts);
    expect(m.movingHoursBetween(0, 10)).toBeCloseTo(2.5, 1);
    expect(m.etaAtKm(-5).getTime()).toBe(m.etaAtKm(0).getTime());
    expect(m.etaAtKm(999).getTime()).toBe(m.finish.getTime());
    expect(m.dayAtKm(-1)).toBe(1);
  });

  it("la salita allunga il tempo", () => {
    const climb: ProfilePoint[] = [];
    for (let k = 0; k <= 10; k++) climb.push([9, 45, 100 + k * 100, k]);
    const m = buildEtaModel(climb, "hike", opts);
    expect(m.movingHoursBetween(0, 10)).toBeGreaterThan(3.5);
  });

  it("profilo vuoto o con un punto non esplode", () => {
    expect(buildEtaModel([], "hike", opts).finish.getTime()).toBe(zonedDateTime("2026-12-14", "07:00").getTime());
    expect(buildEtaModel([[9, 45, 1, 0]], "hike", opts).movingHoursBetween(0, 5)).toBe(0);
  });
});
