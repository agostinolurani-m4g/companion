import { describe, expect, it } from "vitest";
import type { ProfilePoint } from "@/lib/multiday";
import type { UserRouteActivity } from "@/lib/sports";
import {
  FOOD_GAP_HOURS,
  HOT_WATER_FACTOR,
  ON_ROUTE_M,
  PLAN_B_MAX,
  WATER_GAP_HOURS,
  buildSupplyPlan,
} from "@/lib/supply-plan";
import type { SupplyCandidate } from "@/lib/supply-types";

/** Linea retta piana, un punto ogni 5 km (tempi esatti: hike 75 min / 5 km). */
function line(km: number, step = 5): ProfilePoint[] {
  const out: ProfilePoint[] = [];
  for (let k = 0; k <= km; k += step) out.push([9 + k * 0.001, 45, 100, k]);
  return out;
}

const NOW = new Date("2026-12-10T15:00:00Z"); // giovedì
const MON = "2026-12-14"; // lunedì
const SUN = "2026-12-13";
const XMAS = "2026-12-25"; // venerdì, festivo

let seq = 0;
function cand(p: Partial<SupplyCandidate> & Pick<SupplyCandidate, "kind" | "category" | "alongKm">): SupplyCandidate {
  seq++;
  return {
    id: `c${seq}`,
    kindLabel: p.kind,
    name: `n${seq}`,
    lat: 45,
    lng: 9,
    offRouteM: 0,
    ele: null,
    openingHours: null,
    checkDate: null,
    seasonal: false,
    phone: null,
    website: null,
    waterCaveat: null,
    hasShop: false,
    source: "local",
    ...p,
  };
}

const fountain = (km: number, p: Partial<SupplyCandidate> = {}) =>
  cand({ kind: "drinking_water", category: "water", alongKm: km, ...p });
const bakery = (km: number, p: Partial<SupplyCandidate> = {}) =>
  cand({ kind: "shop_bakery", category: "food", alongKm: km, openingHours: "Mo-Sa 08:00-20:00", ...p });

function plan(
  activity: UserRouteActivity,
  km: number,
  candidates: SupplyCandidate[],
  extra: Partial<Parameters<typeof buildSupplyPlan>[0]> = {},
) {
  return buildSupplyPlan({
    profile: line(km),
    activity,
    candidates,
    startDate: MON,
    startTime: "07:00",
    now: NOW,
    ...extra,
  });
}

describe("partenza", () => {
  it("senza data: default e assumed", () => {
    const p = plan("hike", 10, [], { startDate: null, startTime: null });
    expect(p.start.assumed).toBe(true);
    expect(p.start.iso).toBe("2026-12-11T06:00:00.000Z");
  });
  it("data senza ora: 07:00 e assumed", () => {
    const p = plan("hike", 10, [], { startDate: SUN, startTime: null });
    expect(p.start.assumed).toBe(true);
    expect(p.start.iso).toBe("2026-12-13T06:00:00.000Z");
  });
  it("data e ora date: non assumed", () => {
    const p = plan("hike", 10, []);
    expect(p.start.assumed).toBe(false);
    expect(p.finish.iso).toBe("2026-12-14T08:52:30.000Z"); // 2.5 h * 1.15 dopo le 06:00Z
  });
});

describe("soglie", () => {
  it("per attivita", () => {
    expect(plan("hike", 10, []).thresholds).toEqual({ waterHours: 3, foodHours: 9 });
    expect(plan("trail_run", 10, []).thresholds).toEqual({ waterHours: 1.5, foodHours: 4 });
    expect(plan("road", 10, []).thresholds).toEqual({ waterHours: 2.5, foodHours: 4.5 });
    expect(plan("ski", 10, []).thresholds).toEqual({ waterHours: 3, foodHours: 9 });
    expect(plan("nordic", 10, []).thresholds.waterHours).toBe(WATER_GAP_HOURS.foot);
    expect(plan("bikepacking", 10, []).thresholds.foodHours).toBe(FOOD_GAP_HOURS.bike);
  });
  it("estate: acqua x0.75", () => {
    expect(plan("hike", 10, [], { startDate: "2026-07-14" }).thresholds.waterHours).toBeCloseTo(3 * HOT_WATER_FACTOR);
  });
  it("estate: fontane ogni 10 km passano d'inverno, non d'estate", () => {
    const f = [fountain(10), fountain(20), fountain(30)];
    expect(plan("hike", 40, f).gaps.filter((g) => g.category === "water")).toHaveLength(0);
    const summer = plan("hike", 40, f, { startDate: "2026-07-14" }).gaps.filter((g) => g.category === "water");
    expect(summer).toHaveLength(4);
    expect(summer[0]!.severity).toBe("warn");
  });
});

describe("buchi", () => {
  it("acqua e cibo senza punti: due buchi con severita", () => {
    const p = plan("hike", 40, []);
    const w = p.gaps.find((g) => g.category === "water")!;
    const f = p.gaps.find((g) => g.category === "food")!;
    expect([w.fromKm, w.toKm, w.hours, w.severity]).toEqual([0, 40, 10, "danger"]);
    expect([f.fromKm, f.toKm, f.hours, f.severity]).toEqual([0, 40, 10, "warn"]);
  });
  it("bici: soglie piu corte, cibo", () => {
    const p = plan("road", 150, []); // 6 h
    expect(p.gaps.find((g) => g.category === "food")?.severity).toBe("warn");
    expect(plan("road", 100, []).gaps.find((g) => g.category === "food")).toBeUndefined(); // 4 h
  });
  it("corsa: acqua 1.5 h", () => {
    const p = plan("trail_run", 15, []); // 1.75 h > 1.5, < 2.25
    expect(p.gaps.find((g) => g.category === "water")?.severity).toBe("warn");
  });
  it("fontane coprono l'acqua, non il cibo", () => {
    const p = plan("hike", 40, [fountain(10), fountain(20), fountain(30)]);
    expect(p.gaps.some((g) => g.category === "water")).toBe(false);
    expect(p.gaps.some((g) => g.category === "food")).toBe(true);
  });
  it("locale aperto copre cibo e acqua", () => {
    const p = plan("hike", 40, [bakery(20)]);
    expect(p.gaps.some((g) => g.category === "food")).toBe(false);
    expect(p.gaps.filter((g) => g.category === "water")).toHaveLength(2); // 5 h per tratto > 3 h
    const stop = p.stops[0]!;
    expect(stop.foodSure).toBe(true);
    expect(stop.waterSure).toBe(true);
    expect(stop.open.state).toBe("open");
  });
  it("distributore senza negozio non conta", () => {
    const fuel = cand({ kind: "fuel", category: "food", alongKm: 20, openingHours: "24/7" });
    expect(plan("hike", 40, [fuel]).gaps.some((g) => g.category === "food")).toBe(true);
    const fuelShop = cand({ kind: "fuel", category: "food", alongKm: 20, openingHours: "24/7", hasShop: true });
    expect(plan("hike", 40, [fuelShop]).gaps.some((g) => g.category === "food")).toBe(false);
  });
  it("fuori percorso: mai sicuro, finisce nel piano B", () => {
    const far = fountain(20, { offRouteM: ON_ROUTE_M.foot + 100 });
    const p = plan("hike", 40, [far]);
    expect(p.stops[0]!.onRoute).toBe(false);
    expect(p.stops[0]!.waterSure).toBe(false);
    const g = p.gaps.find((x) => x.category === "water")!;
    expect(g.toKm).toBe(40);
    expect(g.planB.map((s) => s.candidate.id)).toEqual([far.id]);
  });
  it("soglia fuori percorso dipende dall'attivita", () => {
    const f = fountain(20, { offRouteM: 400 });
    expect(plan("hike", 40, [f]).stops[0]!.onRoute).toBe(false);
    expect(plan("road", 40, [f]).stops[0]!.onRoute).toBe(true);
  });
  it("notte: partenza al pomeriggio", () => {
    expect(plan("hike", 40, []).gaps[0]!.night).toBe(false);
    expect(plan("hike", 40, [], { startTime: "15:00" }).gaps[0]!.night).toBe(true);
  });
  it("festivo: domenica e Natale si, lunedi no", () => {
    expect(plan("hike", 40, []).gaps[0]!.holiday).toBe(false);
    expect(plan("hike", 40, [], { startDate: SUN }).gaps[0]!.holiday).toBe(true);
    expect(plan("hike", 40, [], { startDate: XMAS }).gaps[0]!.holiday).toBe(true);
  });
  it("domenica: panetteria chiusa lascia il buco e finisce nel piano B", () => {
    const b = bakery(20);
    const p = plan("hike", 40, [b], { startDate: SUN });
    expect(p.stops[0]!.open.state).toBe("closed");
    const f = p.gaps.find((g) => g.category === "food")!;
    expect(f.holiday).toBe(true);
    expect(f.planB[0]!.candidate.id).toBe(b.id);
  });
  it("piano B: max 4, preferisce non chiusi e vicini, ordinato per km", () => {
    const unknown = [5, 10, 15, 25, 30].map((k, i) =>
      cand({ kind: "bar", category: "food", alongKm: k, offRouteM: 10 * (i + 1) }),
    );
    const closed = bakery(20, { offRouteM: 1 });
    const p = plan("hike", 40, [...unknown, closed], { startDate: SUN });
    const f = p.gaps.find((g) => g.category === "food")!;
    expect(f.planB).toHaveLength(PLAN_B_MAX);
    expect(f.planB.map((s) => s.candidate.alongKm)).toEqual([5, 10, 15, 25]);
    expect(f.planB.every((s) => s.open.state === "unknown")).toBe(true);
  });
  it("piano B acqua accetta locali di cibo, non pernotti", () => {
    const bar = cand({ kind: "bar", category: "food", alongKm: 20 });
    const hotel = cand({ kind: "hotel", category: "sleep", alongKm: 21 });
    const g = plan("hike", 40, [bar, hotel]).gaps.find((x) => x.category === "water")!;
    expect(g.planB.map((s) => s.candidate.id)).toEqual([bar.id]);
  });
});

describe("pernotto custodito", () => {
  const hut = (open: string | null) =>
    cand({ kind: "alpine_hut", category: "sleep", alongKm: 20.5, openingHours: open });
  it("senza rifugio il pernotto non rifornisce", () => {
    const p = plan("hike", 40, [], { overnightKms: [20] });
    expect(p.gaps.some((g) => g.category === "food")).toBe(true);
  });
  it("rifugio aperto entro 1 km: rifornimento per acqua e cibo", () => {
    const p = plan("hike", 40, [hut("24/7")], { overnightKms: [20] });
    expect(p.gaps.some((g) => g.category === "food")).toBe(false);
    const w = p.gaps.filter((g) => g.category === "water");
    expect(w.map((g) => [g.fromKm, g.toKm])).toEqual([
      [0, 20],
      [20.5, 40], // il rifugio stesso e' anche acqua sicura
    ]);
  });
  it("hotel chiuso (domenica) non conta", () => {
    const hotel = cand({
      kind: "hotel",
      category: "sleep",
      alongKm: 20,
      openingHours: "Mo-Fr 07:00-19:00; Sa,Su off",
    });
    const p = plan("hike", 40, [hotel], { overnightKms: [20], startDate: SUN });
    expect(p.gaps.some((g) => g.category === "food")).toBe(true);
  });
  it("rifugio oltre 1 km non conta", () => {
    const far = cand({ kind: "alpine_hut", category: "sleep", alongKm: 22, openingHours: "24/7" });
    expect(plan("hike", 40, [far], { overnightKms: [20] }).gaps.some((g) => g.category === "food")).toBe(true);
  });
});

describe("giorni e ETA", () => {
  it("giorno e salto di data con pernotti", () => {
    const a = cand({ kind: "bar", category: "food", alongKm: 10 });
    const b = cand({ kind: "bar", category: "food", alongKm: 30 });
    const p = plan("hike", 40, [a, b], { overnightKms: [20] });
    expect(p.stops.map((s) => s.day)).toEqual([1, 2]);
    expect(new Date(p.stops[1]!.eta).getTime()).toBeGreaterThan(new Date("2026-12-15T06:00:00Z").getTime());
    expect(p.stops[1]!.etaLabel).toMatch(/^mar 15 dic, \d{2}:\d{2}$/);
  });
  it("etichetta italiana e stops ordinati per km", () => {
    const p = plan("hike", 40, [bakery(30), fountain(0), bakery(10)]);
    expect(p.stops.map((s) => s.candidate.alongKm)).toEqual([0, 10, 30]);
    expect(p.stops[0]!.etaLabel).toBe("lun 14 dic, 07:00");
  });
  it("la deviazione aggiunge tempo", () => {
    const on = plan("hike", 40, [fountain(20)]).stops[0]!;
    const off = plan("hike", 40, [fountain(20, { offRouteM: 600 })]).stops[0]!;
    expect(new Date(off.eta).getTime()).toBeGreaterThan(new Date(on.eta).getTime());
  });
});

describe("affidabilita", () => {
  it("orari verificati di recente: high", () => {
    const s = plan("hike", 40, [bakery(20, { checkDate: "2026-06" })]).stops[0]!;
    expect([s.reliability, s.reliabilityLabel]).toEqual(["high", "Orari verificati (2026-06)"]);
  });
  it("verifica vecchia: medium", () => {
    const s = plan("hike", 40, [bakery(20, { checkDate: "2020-01-05" })]).stops[0]!;
    expect([s.reliability, s.reliabilityLabel]).toEqual(["medium", "Orari da OpenStreetMap"]);
  });
  it("senza verifica: medium; senza orari: low", () => {
    expect(plan("hike", 40, [bakery(20)]).stops[0]!.reliability).toBe("medium");
    const s = plan("hike", 40, [cand({ kind: "bar", category: "food", alongKm: 20 })]).stops[0]!;
    expect([s.reliability, s.reliabilityLabel, s.open.state]).toEqual(["low", "Orari sconosciuti", "unknown"]);
  });
  it("acqua: fontana, con avvertenza, sorgente", () => {
    const p = plan("hike", 40, [
      fountain(5),
      fountain(10, { waterCaveat: "Non potabile" }),
      cand({ kind: "spring", category: "water", alongKm: 15 }),
    ]);
    const [a, b, c] = p.stops;
    expect([a!.reliability, a!.reliabilityLabel, a!.open.label]).toEqual(["high", "Fontana", "Sempre disponibile"]);
    expect([b!.reliability, b!.reliabilityLabel]).toEqual(["medium", "Non potabile"]);
    expect([c!.reliability, c!.open.state, c!.open.label]).toEqual(["low", "unknown", "Sorgente: da verificare"]);
    expect(c!.waterSure).toBe(false);
  });
  it("fontana stagionale: d'inverno incerta, d'estate sicura", () => {
    const f = fountain(20, { seasonal: true });
    const w = plan("hike", 40, [f]).stops[0]!;
    expect(w.open.state).toBe("unknown");
    expect(w.waterSure).toBe(false);
    const s = plan("hike", 40, [f], { startDate: "2026-07-14" }).stops[0]!;
    expect(s.open.state).toBe("open");
    expect(s.waterSure).toBe(true);
  });
});

describe("vie d'uscita e pernotti", () => {
  const train = (km: number, off: number) =>
    cand({ kind: "train_station", category: "bailout", alongKm: km, offRouteM: off });
  it("una per tappa, scelta migliore", () => {
    const t1 = train(5, 800);
    const t2 = train(8, 200);
    const t3 = train(10, 200); // pari distanza: vince il km piu alto
    const busNamed = cand({ kind: "bus_stop", category: "bailout", alongKm: 25, offRouteM: 300, name: "Fermata A" });
    const busAnon = cand({ kind: "bus_stop", category: "bailout", alongKm: 26, offRouteM: 20, name: null });
    const lift = cand({ kind: "aerialway_station", category: "bailout", alongKm: 30 });
    const p = plan("hike", 40, [t1, t2, t3, busNamed, busAnon, lift], { overnightKms: [20] });
    expect(p.bailouts).toHaveLength(2);
    const [d1, d2] = p.bailouts;
    expect([d1!.day, d1!.fromKm, d1!.toKm]).toEqual([1, 0, 20]);
    expect(d1!.train?.candidate.id).toBe(t3.id);
    expect(d1!.bus).toBeNull();
    expect(d1!.lift).toBeNull();
    expect([d2!.day, d2!.fromKm, d2!.toKm]).toEqual([2, 20, 40]);
    expect(d2!.train).toBeNull();
    expect(d2!.bus?.candidate.id).toBe(busNamed.id);
    expect(d2!.lift?.candidate.id).toBe(lift.id);
  });
  it("senza pernotti una sola tappa", () => {
    expect(plan("hike", 40, [train(5, 10)]).bailouts).toHaveLength(1);
  });
  it("pernotto vicino a fine tappa: entro max(3 km, 10%), max 4, ordinati", () => {
    const sl = (km: number) => cand({ kind: "hotel", category: "sleep", alongKm: km });
    const near = [sl(21), sl(18.5), sl(19.8), sl(22.5), sl(17.2), sl(30)];
    const p = plan("hike", 40, near, { overnightKms: [20] });
    expect(p.sleepNearStageEnd).toHaveLength(1);
    const o = p.sleepNearStageEnd[0]!;
    expect([o.day, o.km]).toEqual([1, 20]);
    expect(o.options.map((s) => s.candidate.alongKm)).toEqual([19.8, 21, 18.5, 22.5]);
  });
  it("tappa lunga: raggio 10%", () => {
    const far = cand({ kind: "hotel", category: "sleep", alongKm: 36 });
    const p = plan("hike", 100, [far], { overnightKms: [40] });
    expect(p.sleepNearStageEnd[0]!.options).toHaveLength(1); // 4 km <= 10% di 40
  });
});
