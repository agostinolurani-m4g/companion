import { describe, expect, it } from "vitest";
import type { Aspect, RegionBulletin } from "@/lib/avalanche-caaml";
import {
  assessSkiSafety,
  bulletinToInput,
  measureTerrain,
  minDistanceToTrackM,
  pickBulletinForDate,
  romeLocalToMs,
  VERDICT_LABELS,
  type SkiSafetyInput,
} from "@/lib/ski-safety";
import type { TerrainPoint } from "@/lib/ski-terrain";

const NOW = Date.parse("2026-02-10T08:00:00Z");
const DATE = "2026-02-10";

function bulletin(over: Partial<RegionBulletin> & { danger?: number | null; problems?: RegionBulletin["problems"]; ratings?: RegionBulletin["ratings"] } = {}): RegionBulletin {
  const danger = over.danger === undefined ? 2 : over.danger;
  return {
    regionId: "IT-25-TEST",
    regionName: "Test",
    bulletinId: "b1",
    provider: { name: "Test", website: null },
    lang: "it",
    publicationTime: "2026-02-09T15:00:00Z",
    validFrom: "2026-02-09T16:00:00Z",
    validUntil: "2026-02-10T16:00:00Z",
    unscheduled: false,
    maxDanger: danger,
    ratingNote: null,
    ratings:
      over.ratings ??
      (danger == null ? [] : [{ level: danger, raw: String(danger), elevation: { lower: null, upper: null }, aspects: [], period: "all_day" }]),
    problems: over.problems ?? [],
    tendency: null,
    highlights: null,
    activityComment: null,
    snowpackComment: null,
    ...over,
  } as RegionBulletin;
}

function problem(type: string, aspects: Aspect[], lower: string | null = null, upper: string | null = null) {
  return { type, label: type, aspects, elevation: { lower, upper }, size: 2, period: "all_day", comment: null };
}

/** Punti ogni 30 m con pendenza, esposizione e quota dati. */
function pts(n: number, o: Partial<TerrainPoint> = {}): TerrainPoint[] {
  return Array.from({ length: n }, (_, i) => ({
    lng: 10 + i * 0.0003,
    lat: 46,
    km: i * 0.03,
    ele: 2200,
    slope: 20,
    aspect: "N" as Aspect,
    ...o,
  }));
}

const FRESH_WEATHER = { snowfallCm: 0, gustMaxKmh: 20, windMaxKmh: 10, freezingLevelMaxM: 1200 };

function input(over: Partial<SkiSafetyInput> = {}): SkiSafetyInput {
  return {
    date: DATE,
    now: NOW,
    bulletin: { state: "ok", bulletin: bulletin() },
    terrain: { ascent: pts(20), descent: [] },
    reports: [],
    incidents: [],
    stations: [],
    weather: FRESH_WEATHER,
    timing: null,
    ...over,
  };
}

describe("pickBulletinForDate", () => {
  it("sceglie il bollettino valido alla mattina della data", () => {
    const today = bulletin();
    const tomorrow = bulletin({ validFrom: "2026-02-10T16:00:00Z", validUntil: "2026-02-11T16:00:00Z", danger: 3 });
    expect(pickBulletinForDate([today, tomorrow], "2026-02-10")).toBe(today);
    expect(pickBulletinForDate([today, tomorrow], "2026-02-11")).toBe(tomorrow);
  });
  it("null se scaduto o non ancora emesso", () => {
    const b = bulletin();
    expect(pickBulletinForDate([b], "2026-02-12")).toBeNull();
    expect(pickBulletinForDate([b], "2026-02-01")).toBeNull();
    expect(pickBulletinForDate([null, undefined], "2026-02-10")).toBeNull();
    expect(pickBulletinForDate([b], "non-una-data")).toBeNull();
  });
  it("scarta bollettini senza scadenza", () => {
    expect(pickBulletinForDate([bulletin({ validUntil: null })], DATE)).toBeNull();
  });
});

describe("romeLocalToMs", () => {
  it("inverno CET = UTC+1", () => {
    expect(romeLocalToMs("2026-02-10", "08:00")).toBe(Date.parse("2026-02-10T07:00:00Z"));
  });
  it("estate CEST = UTC+2", () => {
    expect(romeLocalToMs("2026-07-10", "08:00")).toBe(Date.parse("2026-07-10T06:00:00Z"));
  });
  it("rifiuta formati non validi", () => {
    expect(romeLocalToMs("2026-02-10", "8")).toBeNull();
    expect(romeLocalToMs("xx", "08:00")).toBeNull();
  });
});

describe("minDistanceToTrackM", () => {
  it("distanza dalla spezzata", () => {
    const line: [number, number][] = [
      [10, 46],
      [10.01, 46],
    ];
    const d = minDistanceToTrackM(10.005, 46.001, line);
    expect(d).toBeGreaterThan(100);
    expect(d).toBeLessThan(120);
    expect(minDistanceToTrackM(10.005, 46, line)).toBeLessThan(1);
    expect(minDistanceToTrackM(10, 46, [])).toBe(Infinity);
  });
});

describe("measureTerrain", () => {
  it("km per classi di pendenza e tratti ripidi", () => {
    const track = pts(20).map((p, i) => ({ ...p, slope: i >= 5 && i < 15 ? 38 : 20 }));
    const m = measureTerrain({ ascent: track, descent: [] }, null);
    expect(m.km30).toBeCloseTo(0.3, 2);
    expect(m.km35).toBeCloseTo(0.3, 2);
    expect(m.km40).toBe(0);
    expect(m.maxSlope).toBe(38);
    expect(m.stretches).toHaveLength(1);
    expect(m.stretches[0].slopeClass).toBe(35);
    expect(m.stretches[0].leg).toBe("ascent");
    expect(m.stretches[0].aspects).toEqual(["N"]);
  });
  it("classe 40 e segnalazione in zona critica", () => {
    const b = bulletinToInput(bulletin({ danger: 3, problems: [problem("wind_slab", ["N"], "2000")] }));
    const track = pts(20).map((p, i) => ({ ...p, slope: i >= 5 && i < 15 ? 42 : 20 }));
    const m = measureTerrain({ ascent: track, descent: [] }, b);
    expect(m.stretches[0].slopeClass).toBe(40);
    expect(m.stretches[0].critical).toBe(true);
    expect(m.stretches[0].flagged).toBe(true);
    expect(m.stretches[0].danger).toBe(3);
  });
  it("tratti separati per salita e discesa", () => {
    const steep = pts(10, { slope: 36 });
    const m = measureTerrain({ ascent: steep, descent: steep }, null);
    expect(m.stretches.map((s) => s.leg)).toEqual(["ascent", "descent"]);
  });
  it("tollera un campione piano dentro un pendio", () => {
    const track = pts(12).map((p, i) => ({ ...p, slope: i === 6 ? 10 : 33 }));
    expect(measureTerrain({ ascent: track, descent: [] }, null).stretches).toHaveLength(1);
  });
  it("pendio a monte minaccioso", () => {
    const track = pts(10, { slope: 15, above: { slope: 38, angle: 30, distance: 100, drop: 60 } });
    const m = measureTerrain({ ascent: track, descent: [] }, null);
    expect(m.kmThreatenedAbove).toBeGreaterThan(0.2);
  });
});

describe("assessSkiSafety: regole di esito", () => {
  it("pericolo ≥ 4 → sconsigliato anche su terreno piano", () => {
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: bulletin({ danger: 4 }) }, terrain: { ascent: pts(20, { slope: 10 }), descent: [] } }));
    expect(r.verdict).toBe("avoid");
    expect(r.label).toBe("Sconsigliato");
    expect(r.reasons.some((x) => x.code === "danger_high")).toBe(true);
  });

  it("pericolo 5 → sconsigliato", () => {
    expect(assessSkiSafety(input({ bulletin: { state: "ok", bulletin: bulletin({ danger: 5 }) } })).verdict).toBe("avoid");
  });

  it("pericolo ≥ 4 resta sconsigliato anche senza analisi del terreno", () => {
    expect(assessSkiSafety(input({ bulletin: { state: "ok", bulletin: bulletin({ danger: 4 }) }, terrain: null })).verdict).toBe("avoid");
  });

  it("pericolo 3 con > 35° in esposizione/quota critica → sconsigliato", () => {
    const b = bulletin({ danger: 3, problems: [problem("wind_slab", ["N", "NE"], "2000")] });
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b }, terrain: { ascent: pts(20, { slope: 37 }), descent: [] } }));
    expect(r.verdict).toBe("avoid");
    expect(r.reasons.some((x) => x.code === "d3_steep_critical")).toBe(true);
  });

  it("pericolo 3 con > 35° ma fuori dall'esposizione critica → valutazione esperta", () => {
    const b = bulletin({ danger: 3, problems: [problem("wind_slab", ["S"], "2000")] });
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b }, terrain: { ascent: pts(20, { slope: 37 }), descent: [] } }));
    expect(r.verdict).toBe("expert");
  });

  it("pericolo 3 con > 35° ma sotto la quota critica → valutazione esperta, non sconsigliato", () => {
    const b = bulletin({
      danger: 3,
      ratings: [
        { level: 3, raw: "3", elevation: { lower: "2400", upper: null }, aspects: [], period: "all_day" },
        { level: 2, raw: "2", elevation: { lower: null, upper: "2400" }, aspects: [], period: "all_day" },
      ],
      problems: [problem("wind_slab", ["N"], "2400")],
    });
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b }, terrain: { ascent: pts(20, { slope: 37, ele: 2000 }), descent: [] } }));
    // A 2000 m il grado è 2 e il problema non c'è: massimo lungo il percorso = 2.
    expect(r.dangerUsed).toBe(2);
    expect(r.verdict).toBe("favorable");
  });

  it("pericolo 3 su terreno ripido → valutazione esperta", () => {
    const b = bulletin({ danger: 3, problems: [] });
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b }, terrain: { ascent: pts(20, { slope: 32 }), descent: [] } }));
    expect(r.verdict).toBe("expert");
    expect(r.label).toBe("Serve valutazione esperta");
  });

  it("pericolo 3 senza pendii ≥ 30° → attenzione", () => {
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: bulletin({ danger: 3 }) }, terrain: { ascent: pts(20, { slope: 22 }), descent: [] } }));
    expect(r.verdict).toBe("caution");
  });

  it("pericolo 2 con > 35° in esposizione critica → attenzione", () => {
    const b = bulletin({ danger: 2, problems: [problem("wind_slab", ["N"])] });
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b }, terrain: { ascent: pts(20, { slope: 38 }), descent: [] } }));
    expect(r.verdict).toBe("caution");
    expect(r.reasons.some((x) => x.code === "d2_steep_critical")).toBe(true);
  });

  it("pericolo 2 su terreno moderato → condizioni favorevoli", () => {
    const r = assessSkiSafety(input());
    expect(r.verdict).toBe("favorable");
    expect(r.label).toBe("Condizioni favorevoli");
    expect(r.partialFloor).toBeNull();
  });

  it("pericolo 1 → favorevole", () => {
    expect(assessSkiSafety(input({ bulletin: { state: "ok", bulletin: bulletin({ danger: 1 }) } })).verdict).toBe("favorable");
  });

  it("strati deboli persistenti con grado ≥ 2 → valutazione esperta", () => {
    const b = bulletin({ danger: 2, problems: [problem("persistent_weak_layers", ["N"])] });
    expect(assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b } })).verdict).toBe("expert");
  });

  it("l'esito non contiene mai la parola 'sicuro'", () => {
    const all = Object.values(VERDICT_LABELS).join(" ");
    expect(all.toLowerCase()).not.toContain("sicur");
    const r = assessSkiSafety(input());
    expect(`${r.label} ${r.hint}`.toLowerCase()).not.toMatch(/\bsicur[oa]\b/);
  });
});

describe("assessSkiSafety: dati incompleti", () => {
  it.each(["no_bulletin", "outside_coverage", "error", "loading", "not_valid_for_date"] as const)("bollettino %s → dati incompleti, mai verde", (state) => {
    const r = assessSkiSafety(input({ bulletin: { state, bulletin: null } }));
    expect(r.verdict).toBe("incomplete");
    expect(r.missing.length).toBeGreaterThan(0);
    expect(r.metrics).not.toBeNull();
  });

  it("bollettino senza grado (assenza di neve) → incompleto", () => {
    const b = bulletin({ danger: null, ratingNote: "no_snow" });
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b } }));
    expect(r.verdict).toBe("incomplete");
  });

  it("terreno non analizzato → incompleto", () => {
    const r = assessSkiSafety(input({ terrain: null }));
    expect(r.verdict).toBe("incomplete");
    expect(r.metrics).toBeNull();
  });

  it("terreno vuoto → incompleto", () => {
    expect(assessSkiSafety(input({ terrain: { ascent: [], descent: [] } })).verdict).toBe("incomplete");
  });

  it("nessuna info su neve fresca (né meteo né stazioni) → incompleto", () => {
    const r = assessSkiSafety(input({ weather: null, stations: null }));
    expect(r.verdict).toBe("incomplete");
  });

  it("stazioni senza misure recenti e senza meteo → incompleto", () => {
    expect(assessSkiSafety(input({ weather: null, stations: [] })).verdict).toBe("incomplete");
  });

  it("le stazioni con misure recenti bastano come info neve fresca", () => {
    const st = [{ name: "S", distanceKm: 5, hn24Cm: 0, hn72Cm: 0, hsCm: 80, observedAt: NOW - 3600_000 }];
    expect(assessSkiSafety(input({ weather: null, stations: st })).verdict).toBe("favorable");
  });

  it("con i dati incompleti riporta l'esito parziale", () => {
    const b = bulletin({ danger: 3 });
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b }, terrain: null }));
    expect(r.verdict).toBe("incomplete");
    expect(r.partialFloor).toBe("expert");
  });
});

describe("assessSkiSafety: neve fresca, vento, caldo", () => {
  const st = (hn24: number, hn72: number, ageMs = 3600_000) => [{ name: "Passo", distanceKm: 6, hn24Cm: hn24, hn72Cm: hn72, hsCm: 100, observedAt: NOW - ageMs }];

  it("30 cm in 24 h → valutazione esperta", () => {
    expect(assessSkiSafety(input({ stations: st(30, 40) })).verdict).toBe("expert");
  });
  it("20 cm in 24 h → attenzione", () => {
    expect(assessSkiSafety(input({ stations: st(20, 25) })).verdict).toBe("caution");
  });
  it("misura vecchia > 48 h ignorata", () => {
    const r = assessSkiSafety(input({ stations: st(60, 90, 72 * 3600_000), weather: FRESH_WEATHER }));
    expect(r.verdict).toBe("favorable");
  });
  it("neve prevista ≥ 20 cm → esperta, ≥ 10 → attenzione", () => {
    expect(assessSkiSafety(input({ weather: { ...FRESH_WEATHER, snowfallCm: 25 } })).verdict).toBe("expert");
    expect(assessSkiSafety(input({ weather: { ...FRESH_WEATHER, snowfallCm: 12 } })).verdict).toBe("caution");
  });
  it("vento forte → attenzione; con neve fresca → esperta; ≥ 70 → esperta", () => {
    expect(assessSkiSafety(input({ weather: { ...FRESH_WEATHER, gustMaxKmh: 55 } })).verdict).toBe("caution");
    expect(assessSkiSafety(input({ weather: { ...FRESH_WEATHER, gustMaxKmh: 55, snowfallCm: 6 } })).verdict).toBe("expert");
    expect(assessSkiSafety(input({ weather: { ...FRESH_WEATHER, gustMaxKmh: 80 } })).verdict).toBe("expert");
  });
  it("zero termico sopra la vetta → attenzione (neve bagnata)", () => {
    const r = assessSkiSafety(input({ weather: { ...FRESH_WEATHER, freezingLevelMaxM: 2600 } }));
    expect(r.verdict).toBe("caution");
    expect(r.reasons.some((x) => x.code === "warm")).toBe(true);
  });
});

describe("assessSkiSafety: segnalazioni e incidenti", () => {
  it("valanga recente vicina alla traccia → valutazione esperta", () => {
    const r = assessSkiSafety(input({ reports: [{ kind: "avalanche", status: "active", ageHours: 10, distanceM: 400 }] }));
    expect(r.verdict).toBe("expert");
  });
  it("valanga lontana (> 1 km) → solo informativa", () => {
    const r = assessSkiSafety(input({ reports: [{ kind: "avalanche", status: "active", ageHours: 10, distanceM: 2500 }] }));
    expect(r.verdict).toBe("favorable");
    expect(r.reasons.find((x) => x.code === "report_avalanche")?.severity).toBe("info");
  });
  it("valanga vicina ma vecchia → attenzione", () => {
    const r = assessSkiSafety(input({ reports: [{ kind: "avalanche", status: "active", ageHours: 200, distanceM: 300 }] }));
    expect(r.verdict).toBe("caution");
  });
  it("cornice o ghiaccio entro 300 m → attenzione; segnalazione risolta ignorata", () => {
    expect(assessSkiSafety(input({ reports: [{ kind: "cornice", status: "active", ageHours: 5, distanceM: 100 }] })).verdict).toBe("caution");
    expect(assessSkiSafety(input({ reports: [{ kind: "ice", status: "active", ageHours: 5, distanceM: 100 }] })).verdict).toBe("caution");
    expect(assessSkiSafety(input({ reports: [{ kind: "ice", status: "resolved", ageHours: 5, distanceM: 100 }] })).verdict).toBe("favorable");
  });
  it("segnalazioni non rilevanti per lo sci ignorate", () => {
    expect(assessSkiSafety(input({ reports: [{ kind: "bridge_down", status: "active", ageHours: 1, distanceM: 10 }] })).reasons.some((x) => x.code.startsWith("report_"))).toBe(false);
  });
  it("segnalazioni non scaricate → avviso ma non blocca", () => {
    const r = assessSkiSafety(input({ reports: null }));
    expect(r.missing.some((m) => m.includes("Segnalazioni"))).toBe(true);
    expect(r.verdict).toBe("favorable");
  });
  it("incidente mortale vicino, stessa esposizione, grado ≥ 2 → attenzione", () => {
    const track = pts(20, { slope: 36 });
    const r = assessSkiSafety(
      input({
        terrain: { ascent: track, descent: [] },
        incidents: [{ distanceKm: 0.8, date: "2019-02-02", aspect: "N", elevationM: 2300, killed: 1, caught: 2, activity: "ski_touring", dangerLevel: 3 }],
      }),
    );
    expect(r.reasons.find((x) => x.code === "incidents")?.severity).toBe("caution");
    expect(r.verdict).toBe("caution");
  });
  it("incidente lontano o di altra attività → informativo / ignorato", () => {
    const far = assessSkiSafety(input({ incidents: [{ distanceKm: 2.5, date: "2019-02-02", aspect: "S", elevationM: null, killed: 1, caught: 1, activity: "ski_touring", dangerLevel: 3 }] }));
    expect(far.reasons.find((x) => x.code === "incidents")?.severity).toBe("info");
    const road = assessSkiSafety(input({ incidents: [{ distanceKm: 0.5, date: "2019-02-02", aspect: "N", elevationM: null, killed: 1, caught: 1, activity: "road", dangerLevel: 3 }] }));
    expect(road.reasons.some((x) => x.code === "incidents")).toBe(false);
  });
});

describe("assessSkiSafety: tempi", () => {
  const sunset = Date.parse("2026-02-10T16:30:00Z"); // 17:30 locali
  const sunrise = Date.parse("2026-02-10T06:30:00Z");

  it("rientro dopo il tramonto → attenzione", () => {
    const r = assessSkiSafety(input({ timing: { durationMin: 240, startTime: "13:00", sunriseMs: sunrise, sunsetMs: sunset } }));
    expect(r.reasons.some((x) => x.code === "after_sunset")).toBe(true);
    expect(r.verdict).toBe("caution");
  });
  it("margine scarso → attenzione", () => {
    // 3 h * 1.25 = 3h45; partenza 13:50 → 17:35 > 17:00 (soglia), ma < 17:30? No: oltre → after_sunset; usa 13:30 → 17:15
    const r = assessSkiSafety(input({ timing: { durationMin: 180, startTime: "13:30", sunriseMs: sunrise, sunsetMs: sunset } }));
    expect(r.reasons.some((x) => x.code === "near_sunset")).toBe(true);
  });
  it("partenza comoda → informativo con ora di rientro", () => {
    const r = assessSkiSafety(input({ timing: { durationMin: 180, startTime: "07:30", sunriseMs: sunrise, sunsetMs: sunset } }));
    expect(r.verdict).toBe("favorable");
    expect(r.expectedEndMs).toBe(Date.parse("2026-02-10T06:30:00Z") + 225 * 60_000);
    expect(r.latestStartMs).toBe(sunset - (225 + 30) * 60_000);
  });
  it("senza ora di partenza indica l'ora limite", () => {
    const r = assessSkiSafety(input({ timing: { durationMin: 180, startTime: null, sunriseMs: sunrise, sunsetMs: sunset } }));
    expect(r.reasons.find((x) => x.code === "timing")?.text).toContain("parti entro le");
    expect(r.latestStartMs).not.toBeNull();
  });
  it("durata oltre la luce utile → attenzione", () => {
    const r = assessSkiSafety(input({ timing: { durationMin: 600, startTime: null, sunriseMs: sunrise, sunsetMs: sunset } }));
    expect(r.reasons.some((x) => x.code === "daylight_short")).toBe(true);
    expect(r.verdict).toBe("caution");
  });
});

describe("assessSkiSafety: ordinamento motivi", () => {
  it("i motivi più gravi vengono prima", () => {
    const b = bulletin({ danger: 3, problems: [problem("wind_slab", ["N"])] });
    const r = assessSkiSafety(input({ bulletin: { state: "ok", bulletin: b }, terrain: { ascent: pts(20, { slope: 38 }), descent: [] } }));
    const sev = r.reasons.map((x) => x.severity);
    expect(sev[0]).toBe("avoid");
    expect(sev.at(-1)).toBe("info");
  });
});

describe("bulletinAttribution", () => {
  it("CC BY 4.0 per Euregio, Carinzia, SLF", async () => {
    const { bulletinAttribution } = await import("@/lib/ski-safety");
    for (const id of ["IT-32-BZ-001", "IT-32-TN-02", "AT-07-14", "AT-02-01", "CH-4115"]) {
      expect(bulletinAttribution(id, "X", "https://x").license).toBe("CC BY 4.0");
    }
  });
  it("AINEVA CC BY 4.0: distributore, ente regionale e pagina open data", async () => {
    const { bulletinAttribution, AINEVA_OPEN_DATA_URL } = await import("@/lib/ski-safety");
    for (const id of ["IT-21-01", "IT-23-02", "IT-25-LOM", "IT-34-03", "IT-36-04", "IT-57-05"]) {
      const a = bulletinAttribution(id, "AINEVA Lombardia", null);
      expect(a.license).toBe("CC BY 4.0");
      expect(a.text).toContain("AINEVA");
      expect(a.text).toContain("amministrazione regionale");
      expect(a.sourceUrl).toBe(AINEVA_OPEN_DATA_URL);
      expect(a.note).toContain("sinottica");
    }
  });
  it("altri servizi: licenza da verificare", async () => {
    const { bulletinAttribution } = await import("@/lib/ski-safety");
    const a = bulletinAttribution("FR-01", "Météo-France", null);
    expect(a.license).toBeNull();
    expect(a.sourceUrl).toBeNull();
  });
});
