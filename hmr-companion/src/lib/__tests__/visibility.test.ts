import { describe, expect, it } from "vitest";
import {
  analyzeRouteVisibility,
  assessVisibility,
  cloudLayersFromLevels,
  cloudRhThreshold,
  hourlyAtElevation,
  resampleProfile,
  romeHourKey,
  summarizeRouteVisibility,
  type VisHour,
} from "@/lib/visibility";
import { parseRadarFrames, radarAgeText, isRadarStale, radarTilesUrl } from "@/lib/map/rainviewer";
import { assessSkiSafety } from "@/lib/ski-safety";

const L = (heightM: number, rhPct: number, tempC: number | null = 5) => ({ heightM, rhPct, tempC });

describe("cloudLayersFromLevels", () => {
  it("interpola base e cima dove l'umidità attraversa la soglia", () => {
    // soglia 95% a +5 °C; 850 hPa (1500 m) secco, 800 hPa (2000 m) e 700 (3000 m) saturi, 600 (4200 m) secco
    const layers = cloudLayersFromLevels([L(800, 70), L(1500, 85), L(2000, 100), L(3000, 100), L(4200, 70)]);
    expect(layers).toHaveLength(1);
    expect(layers[0].baseM).toBe(1830); // 1500 + (10/15)*500
    expect(layers[0].topM).toBe(3200); // 3000 + (5/30)*1200
  });

  it("nube dal livello più basso e strati vicini fusi", () => {
    const layers = cloudLayersFromLevels([L(800, 99), L(1500, 99), L(2000, 99), L(3000, 60)]);
    expect(layers[0].baseM).toBe(800);
    expect(layers[0].topM).toBeGreaterThan(2000);
  });

  it("cielo secco: nessuno strato", () => {
    expect(cloudLayersFromLevels([L(800, 50), L(1500, 40), L(3000, 30)])).toEqual([]);
  });

  it("sotto zero la soglia scende (saturazione sul ghiaccio)", () => {
    expect(cloudRhThreshold(5)).toBe(95);
    expect(cloudRhThreshold(-10)).toBe(90);
    expect(cloudRhThreshold(-40)).toBe(85);
    // 91% a -10 °C è nube, a +5 °C no
    expect(cloudLayersFromLevels([L(1500, 60, -2), L(2000, 91, -10), L(3000, 91, -10), L(4200, 50, -25)])).toHaveLength(1);
    expect(cloudLayersFromLevels([L(1500, 60), L(2000, 91), L(3000, 91), L(4200, 50)])).toHaveLength(0);
  });
});

const hour = (over: Partial<VisHour> = {}): VisHour => ({
  time: "2026-12-20T10:00",
  visibility_m: 20000,
  cloud_pct: 20,
  cloud_layers: [],
  snowfall_cm: 0,
  wind_kmh: 10,
  gust_kmh: 20,
  ...over,
});

describe("assessVisibility", () => {
  it("buona con cielo sereno", () => {
    expect(assessVisibility(hour(), 2500).level).toBe("good");
  });
  it("whiteout dentro la nube, ridotta con base appena sopra", () => {
    const h = hour({ cloud_layers: [{ baseM: 2400, topM: 3200 }], cloud_pct: 100 });
    expect(assessVisibility(h, 2600)).toMatchObject({ level: "poor", factors: ["in_cloud"] });
    expect(assessVisibility(h, 2300).factors).toContain("cloud_base_near");
    expect(assessVisibility(h, 2300).level).toBe("reduced");
    // molto sotto la base: luce piatta (coperto) ma non nebbia
    expect(assessVisibility(h, 1500).factors).toEqual(["flat_light"]);
  });
  it("neve con vento forte = scaccianeve", () => {
    const a = assessVisibility(hour({ snowfall_cm: 0.3, gust_kmh: 60 }), 2000);
    expect(a.level).toBe("poor");
    expect(a.factors).toEqual(expect.arrayContaining(["snow", "blowing_snow"]));
  });
  it("la visibilità al suolo conta solo vicino al punto di previsione", () => {
    expect(assessVisibility(hour({ visibility_m: 150 }), 2000, true).level).toBe("poor");
    expect(assessVisibility(hour({ visibility_m: 150 }), 2000, false).level).toBe("good");
  });
});

describe("analyzeRouteVisibility", () => {
  // salita da 1600 a 2800 m in 6 km: dalle 11 la nube scende a 2200 m
  const profile = Array.from({ length: 61 }, (_, i) => [10 + i * 0.001, 46, 1600 + i * 20, i * 0.1] as const);
  const date = "2026-12-20";
  const hours: VisHour[] = Array.from({ length: 24 }, (_, h) =>
    hour({
      time: `${date}T${String(h).padStart(2, "0")}:00`,
      cloud_layers: h >= 11 ? [{ baseM: 2200, topM: 3500 }] : [],
      cloud_pct: h >= 11 ? 100 : 10,
    }),
  );
  const t0 = Date.parse(`${date}T08:00:00+01:00`);
  const samples = resampleProfile(profile, 0.1, (km) => (km > 5 ? "cresta (cornici)" : null));

  it("trova il tratto in nube in base all'ora di passaggio", () => {
    // 1 km ogni 30 min: alle 11 si è al km 6 → solo la fine è in nube… con 1 km/h il km 3 alle 11
    const rv = analyzeRouteVisibility({ samples, etaMsAtKm: (km) => t0 + km * 3_600_000, sources: [{ ele: 2800, hours }] });
    const poor = rv.stretches.find((s) => s.level === "poor");
    expect(poor).toBeDefined();
    expect(poor!.fromKm).toBeGreaterThanOrEqual(3);
    expect(poor!.eleMin).toBeGreaterThanOrEqual(2200);
    expect(rv.poorKm).toBeGreaterThan(2);
    expect(rv.poorCriticalKm).toBeGreaterThan(0.5);
    expect(rv.bands.length).toBeGreaterThan(1);
    const sum = summarizeRouteVisibility(rv, "08:00");
    expect(sum.criticalLabels).toEqual(["cresta (cornici)"]);
    expect(romeHourKey(sum.firstPoorMs!)).toBe(`${date}T11:00`);
  });

  it("partenza presto: si arriva in cima prima della nube", () => {
    const rv = analyzeRouteVisibility({ samples, etaMsAtKm: (km) => t0 - 3 * 3_600_000 + km * 1_200_000, sources: [{ ele: 2800, hours }] });
    expect(rv.poorKm).toBe(0);
  });

  it("ore fuori previsione contano come mancanti", () => {
    const rv = analyzeRouteVisibility({ samples, etaMsAtKm: () => Date.parse("2027-01-30T10:00:00Z"), sources: [{ ele: 2800, hours }] });
    expect(rv.points).toHaveLength(0);
    expect(rv.missingKm).toBeGreaterThan(5);
  });

  it("striscia oraria alla quota massima", () => {
    const strip = hourlyAtElevation(hours, date, 2800, 6, 19);
    expect(strip).toHaveLength(13);
    expect(strip.find((h) => h.hour === 10)!.a.level).toBe("good");
    expect(strip.find((h) => h.hour === 12)!.a.level).toBe("poor");
  });
});

describe("ski-safety: motivi di visibilità", () => {
  const base = {
    date: "2026-12-20",
    now: Date.parse("2026-12-19T12:00:00Z"),
    bulletin: { state: "outside_coverage" as const, bulletin: null },
    terrain: null,
    reports: [],
    incidents: [],
    stations: [],
    timing: null,
  };
  it("whiteout probabile → attenzione con ora e quota", () => {
    const r = assessSkiSafety({
      ...base,
      weather: {
        snowfallCm: 0,
        gustMaxKmh: 20,
        windMaxKmh: 10,
        freezingLevelMaxM: 1500,
        visibility: {
          poorKm: 2.4,
          poorCriticalKm: 0.8,
          reducedKm: 0.5,
          firstPoorMs: Date.parse("2026-12-20T10:00:00Z"),
          lastPoorMs: Date.parse("2026-12-20T12:30:00Z"),
          poorEleMin: 2200,
          poorFactors: ["in_cloud"],
          criticalLabels: ["cresta (cornici)"],
          flatLightOnly: false,
          assumedStart: null,
        },
      },
    });
    const reason = r.reasons.find((x) => x.code === "whiteout");
    expect(reason?.severity).toBe("caution");
    expect(reason?.text).toContain("tra le 11:00 e le 13:30");
    expect(reason?.text).toContain("sopra circa 2200 m");
    expect(reason?.text).toContain("cresta (cornici)");
  });
});

describe("rainviewer", () => {
  it("ordina i fotogrammi, toglie duplicati e scarta voci non valide", () => {
    const r = parseRadarFrames({
      host: "https://tilecache.rainviewer.com",
      radar: { past: [{ time: 200, path: "/v2/radar/b" }, { time: 100, path: "/v2/radar/a" }, { time: 200, path: "/v2/radar/b" }, { nope: 1 }], nowcast: [] },
    });
    expect(r?.frames.map((f) => f.time)).toEqual([100, 200]);
    expect(radarTilesUrl(r!.host, r!.frames[0].path)).toBe("https://tilecache.rainviewer.com/v2/radar/a/256/{z}/{x}/{y}/2/1_1.png");
    expect(parseRadarFrames({ radar: { past: [] } })).toBeNull();
    expect(parseRadarFrames(null)).toBeNull();
  });
  it("età e fotogrammi vecchi", () => {
    const now = 1_000_000_000_000;
    expect(radarAgeText(now / 1000 - 12 * 60, now)).toBe("12 min fa");
    expect(radarAgeText(now / 1000 - 75 * 60, now)).toBe("1 h 15 min fa");
    expect(isRadarStale({ host: "", frames: [{ time: now / 1000 - 10 * 60, path: "/a" }] }, now)).toBe(false);
    expect(isRadarStale({ host: "", frames: [{ time: now / 1000 - 45 * 60, path: "/a" }] }, now)).toBe(true);
  });
});
