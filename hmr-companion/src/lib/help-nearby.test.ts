import { describe, expect, it } from "vitest";
import { BIKE_ON_TRAIN_IT } from "./bike-on-train";
import {
  HELP_GROUPS,
  bboxForRadius,
  buildHelpGroup,
  buildHelpItem,
  distanceBearing,
  groupRadiusM,
  helpNotes,
  isUsefulHelpRow,
  type HelpSourceRow,
} from "./help-nearby";

const FROM = { lat: 46.468, lng: 10.37 };
const NOW = new Date("2026-12-07T09:00:00Z");

function row(id: string, kind: string, dLat: number, dLng: number, tags: Record<string, string> = {}, name = ""): HelpSourceRow {
  return { id, kind, name, lat: FROM.lat + dLat, lng: FROM.lng + dLng, ele: null, tags_json: JSON.stringify(tags) };
}

describe("distanceBearing", () => {
  it("nord e est", () => {
    const n = distanceBearing(FROM, { lat: FROM.lat + 0.01, lng: FROM.lng });
    expect(n.bearingDeg).toBeCloseTo(0, 0);
    expect(n.distanceM).toBeGreaterThan(1100);
    expect(n.distanceM).toBeLessThan(1120);
    const e = distanceBearing(FROM, { lat: FROM.lat, lng: FROM.lng + 0.01 });
    expect(e.bearingDeg).toBeCloseTo(90, 0);
  });
  it("sud-ovest in [0,360)", () => {
    const b = distanceBearing(FROM, { lat: FROM.lat - 0.01, lng: FROM.lng - 0.01 }).bearingDeg;
    expect(b).toBeGreaterThan(180);
    expect(b).toBeLessThan(270);
  });
});

describe("bboxForRadius", () => {
  it("contiene il cerchio", () => {
    const [s, w, n, e] = bboxForRadius(46, 10, 10_000);
    expect(n - s).toBeCloseTo(0.1796, 2);
    expect(e - w).toBeGreaterThan(n - s);
  });
});

describe("helpNotes", () => {
  it("pronto soccorso", () => {
    expect(helpNotes("hospital", { emergency: "yes" })).toContain("Pronto soccorso");
    expect(helpNotes("hospital", {})).toEqual([]);
  });
  it("custodito / non custodito", () => {
    expect(helpNotes("alpine_hut", { staffed: "yes", beds: "40" })).toEqual(["Custodito", "40 posti"]);
    expect(helpNotes("wilderness_hut", {})).toContain("Non custodito");
    expect(helpNotes("alpine_hut", { guarded: "no" })).toContain("Non custodito");
  });
  it("defibrillatore 24 ore", () => {
    expect(helpNotes("defibrillator", { opening_hours: "24/7" })).toContain("Accesso 24 ore");
  });
  it("acqua non potabile", () => {
    expect(helpNotes("spring", { drinking_water: "no" })).toContain("Non potabile");
  });
});

describe("buildHelpItem", () => {
  it("estrae contatti, orari e note", () => {
    const it = buildHelpItem(
      row("a", "pharmacy", 0.01, 0, { "contact:phone": "+39 0342 1", website: "farmacia.it", opening_hours: "24/7" }, "Farmacia Centrale"),
      FROM,
      NOW,
    );
    expect(it.kindLabel).toBe("Farmacia");
    expect(it.phone).toBe("+39 0342 1");
    expect(it.website).toBe("https://farmacia.it");
    expect(it.open).toEqual({ state: "open", label: "Aperto 24 ore" });
    expect(it.name).toBe("Farmacia Centrale");
    expect(it.distanceM).toBeGreaterThan(1000);
  });
  it("senza orari -> sconosciuti; tag illeggibili ok", () => {
    const it = buildHelpItem({ id: "b", kind: "bus_stop", name: "", lat: FROM.lat, lng: FROM.lng, tags_json: "{rotto" }, FROM, NOW);
    expect(it.name).toBeNull();
    expect(it.open.state).toBe("unknown");
    expect(it.phone).toBeNull();
  });
});

describe("buildHelpGroup", () => {
  const emergency = HELP_GROUPS.find((g) => g.id === "emergency")!;

  it("raggio del gruppo = massimo dei tipi", () => {
    expect(groupRadiusM(emergency)).toBe(60_000);
  });

  it("limita per tipo, ordina per distanza, scarta fuori raggio", () => {
    const rows: HelpSourceRow[] = [
      row("d1", "defibrillator", 0.001, 0),
      row("d2", "defibrillator", 0.002, 0),
      row("d3", "defibrillator", 0.003, 0),
      row("d4", "defibrillator", 0.004, 0),
      row("dfar", "defibrillator", 0.1, 0), // ~11 km: oltre 3 km
      row("h1", "hospital", 0.2, 0), // ~22 km
      row("p1", "pharmacy", 0.0005, 0),
    ];
    const g = buildHelpGroup(emergency, rows, FROM, NOW);
    expect(g.items.map((i) => i.id)).toEqual(["p1", "d1", "d2", "d3", "h1"]);
    expect(g.label).toBe("Emergenza");
  });

  it("gruppo vuoto se nulla nel raggio", () => {
    const g = buildHelpGroup(emergency, [row("x", "hospital", 1, 0)], FROM, NOW);
    expect(g.items).toEqual([]);
  });

  it("nessun id duplicato", () => {
    const g = buildHelpGroup(emergency, [row("d1", "defibrillator", 0.001, 0), row("d1", "defibrillator", 0.001, 0)], FROM, NOW);
    expect(g.items).toHaveLength(1);
  });
});

describe("BIKE_ON_TRAIN_IT", () => {
  it("ogni regola ha data e fonte https", () => {
    expect(BIKE_ON_TRAIN_IT.length).toBeGreaterThanOrEqual(3);
    for (const r of BIKE_ON_TRAIN_IT) {
      expect(r.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.sourceUrl).toMatch(/^https:\/\/www\.trenitalia\.com\//);
      expect(r.rule.length).toBeGreaterThan(10);
    }
  });
});

describe("qualita dei dati", () => {
  const bailout = HELP_GROUPS.find((g) => g.id === "bailout")!;
  const emergency = HELP_GROUPS.find((g) => g.id === "emergency")!;

  it("una stazione mappata con tre nodi vicini compare una volta sola", () => {
    const rows = [
      row("s1", "train_station", 0.1, 0.1, {}, "Spondinig - Spondigna"),
      row("s2", "train_station", 0.10004, 0.1, {}, "Spondinig - Spondigna"),
      row("s3", "train_station", 0.1, 0.10003, {}, "Spondinig - Spondigna"),
      row("s4", "train_station", 0.15, 0.1, {}, "Malles"),
    ];
    const names = buildHelpGroup(bailout, rows, FROM, NOW).items.filter((i) => i.kind === "train_station").map((i) => i.name);
    expect(names).toEqual(["Spondinig - Spondigna", "Malles"]);
  });

  it("scarta studi dentistici e simili classificati come ospedale", () => {
    expect(isUsefulHelpRow(row("h1", "hospital", 0, 0, { amenity: "hospital", healthcare: "dentist" }))).toBe(false);
    expect(isUsefulHelpRow(row("h2", "hospital", 0, 0, { amenity: "hospital", healthcare: "hospital" }))).toBe(true);
  });

  it("note per pronto soccorso, senza pronto soccorso e guardia medica", () => {
    expect(helpNotes("hospital", { emergency: "emergency_ward_entrance" })).toContain("Pronto soccorso");
    expect(helpNotes("hospital", { emergency: "no" })).toContain("Senza pronto soccorso");
    expect(helpNotes("hospital", { name: "Continuità Assistenziale (Ex Guardia Medica)" })).toContain("Guardia medica");
  });

  it("aggiunge l'ospedale con pronto soccorso se i più vicini non ce l'hanno", () => {
    const rows = [
      row("a", "hospital", 0.01, 0, { emergency: "no" }, "Ambulatorio A"),
      row("b", "hospital", 0.02, 0, { emergency: "no" }, "Ambulatorio B"),
      row("c", "hospital", 0.03, 0, { emergency: "no" }, "Ambulatorio C"),
      row("d", "hospital", 0.2, 0, { emergency: "yes" }, "Ospedale con PS"),
    ];
    const hosp = buildHelpGroup(emergency, rows, FROM, NOW).items.filter((i) => i.kind === "hospital");
    expect(hosp.map((h) => h.name)).toContain("Ospedale con PS");
  });
});
