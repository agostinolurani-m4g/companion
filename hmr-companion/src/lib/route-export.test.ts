import { describe, expect, it } from "vitest";
import type { ProfilePoint } from "./multiday";
import type { PlannedStop, SupplyCandidate, SupplyPlan } from "./supply-types";
import {
  MAX_COURSE_POINTS_WATCH,
  TCX_COURSE_POINT_NAME_MAX,
  buildGpx,
  buildTcxCourse,
  exportFileName,
  sliceProfile,
  waypointsFromPlan,
  type ExportWaypoint,
} from "./route-export";

// Traccia dritta verso est lungo l'equatore-ish: 0.01 deg lng ~ 1.11 km a lat 0; usiamo km dichiarati.
const profile: ProfilePoint[] = [
  [10.0, 46.0, 1000, 0],
  [10.01, 46.0, 1100, 10],
  [10.02, 46.0, 1200, 20],
  [10.03, 46.0, null, 30],
];

const wp = (over: Partial<ExportWaypoint> = {}): ExportWaypoint => ({
  name: "Fontana",
  lat: 46.0,
  lng: 10.005,
  km: 5,
  kind: "water",
  ...over,
});

describe("buildGpx", () => {
  const xml = buildGpx({
    name: "Giro <A&B>",
    profile,
    waypoints: [wp({ desc: 'Sempre "disponibile"' }), wp({ name: "Rif. Città", km: 15, kind: "sleep", lng: 10.015 })],
    desc: "Note",
  });

  it("struttura e ordine GPX 1.1", () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<gpx version="1.1" creator="HMR Companion" xmlns="http://www.topografix.com/GPX/1/1">');
    expect((xml.match(/<trkseg>/g) ?? []).length).toBe(1);
    expect((xml.match(/<trk>/g) ?? []).length).toBe(1);
    expect((xml.match(/<wpt /g) ?? []).length).toBe(2);
    expect((xml.match(/<trkpt /g) ?? []).length).toBe(4);
    expect(xml.indexOf("<metadata>")).toBeLessThan(xml.indexOf("<wpt "));
    expect(xml.lastIndexOf("</wpt>")).toBeLessThan(xml.indexOf("<trk>"));
    expect((xml.match(/<ele>/g) ?? []).length).toBe(3);
    expect(xml).toContain("<ele>1100.0</ele>");
  });

  it("sym, type, desc con km", () => {
    expect(xml).toContain("<sym>Drinking Water</sym>");
    expect(xml).toContain("<type>Acqua</type>");
    expect(xml).toContain("<sym>Lodging</sym>");
    expect(xml).toContain("km 5,0 · Sempre &quot;disponibile&quot;");
  });

  it("escape e caratteri di controllo", () => {
    expect(xml).toContain("Giro &lt;A&amp;B&gt;");
    const x2 = buildGpx({ name: "a\u0001b'c", profile, waypoints: [] });
    expect(x2).toContain("<name>ab&apos;c</name>");
  });

  it("nome waypoint tagliato a 30", () => {
    const x = buildGpx({ name: "t", profile, waypoints: [wp({ name: "x".repeat(50) })] });
    expect(x).toContain(`<name>${"x".repeat(30)}</name>`);
  });

  it("coordinate a 6 decimali", () => {
    expect(xml).toContain('lat="46.000000" lon="10.010000"');
  });

  it("slice per km con interpolazione ai bordi", () => {
    const s = sliceProfile(profile, 5, 25);
    expect(s.map((p) => p[3])).toEqual([5, 10, 20, 25]);
    expect(s[0][0]).toBeCloseTo(10.005, 6);
    expect(s[0][2]).toBe(1050);
    expect(s[3][2]).toBeNull();
    const x = buildGpx({
      name: "d1",
      profile,
      fromKm: 5,
      toKm: 25,
      waypoints: [wp({ km: 5 }), wp({ km: 30, name: "Fuori" }), wp({ km: null, name: "Nullo" })],
    });
    expect((x.match(/<trkpt /g) ?? []).length).toBe(4);
    expect(x).toContain("<name>Fontana</name>");
    expect(x).not.toContain("Fuori");
    expect(x).not.toContain("Nullo");
  });

  it("waypoint con km null presenti nell'export completo", () => {
    const x = buildGpx({ name: "d", profile, waypoints: [wp({ km: null, name: "Nullo" })] });
    expect(x).toContain("<name>Nullo</name>");
  });
});

describe("buildTcxCourse", () => {
  const tcx = buildTcxCourse({
    name: "Un nome di percorso molto lungo",
    profile,
    waypoints: [
      wp({ name: "Rif. Città alta", km: 12, lat: 46.002, lng: 10.012, kind: "sleep", desc: "Dormire" }),
      wp(),
    ],
  });

  it("ordine degli elementi", () => {
    const idx = (s: string) => tcx.indexOf(s);
    expect(idx("<Name>")).toBeLessThan(idx("<Lap>"));
    expect(idx("<Lap>")).toBeLessThan(idx("<Track>"));
    expect(idx("</Track>")).toBeLessThan(idx("<CoursePoint>"));
    expect(idx("<TotalTimeSeconds>")).toBeLessThan(idx("<DistanceMeters>"));
    expect(idx("<BeginPosition>")).toBeLessThan(idx("<EndPosition>"));
    expect(idx("<EndPosition>")).toBeLessThan(idx("<Intensity>Active</Intensity>"));
    expect(tcx).toContain('xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"');
    expect((tcx.match(/<Trackpoint>/g) ?? []).length).toBe(4);
    expect((tcx.match(/<AltitudeMeters>/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it("nome corso <= 15 e nomi course point <= 10 ASCII", () => {
    const course = /<Course>\s*<Name>([^<]*)<\/Name>/.exec(tcx)![1];
    expect(course.length).toBeLessThanOrEqual(15);
    const names = [...tcx.matchAll(/<CoursePoint>\s*<Name>([^<]*)<\/Name>/g)].map((m) => m[1]);
    expect(names.length).toBe(2);
    for (const n of names) {
      expect(n.length).toBeLessThanOrEqual(TCX_COURSE_POINT_NAME_MAX);
      expect(/^[\x20-\x7E]+$/.test(n)).toBe(true);
    }
    expect(names).toContain("Fontana");
    expect(names).toContain("Rif. Citta");
  });

  it("proietta il waypoint fuori traccia sulla traccia", () => {
    const cp = /<CoursePoint>[\s\S]*?<Name>Rif\. Citta<\/Name>[\s\S]*?<LatitudeDegrees>([^<]+)<\/LatitudeDegrees><LongitudeDegrees>([^<]+)</.exec(tcx)!;
    expect(parseFloat(cp[1])).toBeCloseTo(46.0, 5);
    expect(parseFloat(cp[2])).toBeCloseTo(10.012, 5);
    expect(tcx).toContain("<PointType>Generic</PointType>");
    expect(tcx).toContain("<PointType>Water</PointType>");
  });

  it("tempi monotoni crescenti e distanze cumulative dallo slice", () => {
    const t = buildTcxCourse({
      name: "x",
      profile,
      startIso: "2026-05-01T06:00:00Z",
      speedKmh: 10,
      fromKm: 10,
      toKm: 30,
      waypoints: [wp({ km: 12, lng: 10.012 }), wp({ km: 25, lng: 10.025, name: "B" }), wp({ km: 15, lng: 10.015, name: "A" })],
    });
    const times = [...t.matchAll(/<Time>([^<]+)<\/Time>/g)].map((m) => Date.parse(m[1]));
    const trackTimes = times.slice(0, 3);
    expect(trackTimes[0]).toBe(Date.parse("2026-05-01T06:00:00Z"));
    expect(trackTimes[2] - trackTimes[0]).toBe(2 * 3600 * 1000);
    const cpTimes = times.slice(3);
    expect(cpTimes.length).toBe(3);
    for (let i = 1; i < cpTimes.length; i++) expect(cpTimes[i]).toBeGreaterThan(cpTimes[i - 1]);
    expect(t).toContain("<DistanceMeters>20000</DistanceMeters>");
    expect(t).toContain("<DistanceMeters>0</DistanceMeters>");
  });

  it("tetto maxCoursePoints con priorità e ordine per km", () => {
    const wps: ExportWaypoint[] = [
      wp({ name: "Gen1", kind: "generic", km: 2, lng: 10.002 }),
      wp({ name: "Gen2", kind: "generic", km: 4, lng: 10.004 }),
      wp({ name: "Acqua", kind: "water", km: 8, lng: 10.008 }),
      wp({ name: "Partenza", kind: "start", km: 0, lng: 10.0 }),
      wp({ name: "Arrivo", kind: "finish", km: 30, lng: 10.03 }),
    ];
    const t = buildTcxCourse({ name: "x", profile, waypoints: wps, maxCoursePoints: 3 });
    const names = [...t.matchAll(/<CoursePoint>\s*<Name>([^<]*)<\/Name>/g)].map((m) => m[1]);
    expect(names).toEqual(["Partenza", "Acqua", "Arrivo"]);
    expect(MAX_COURSE_POINTS_WATCH).toBe(50);
  });
});

function cand(over: Partial<SupplyCandidate> & { id: string }): SupplyCandidate {
  return {
    kind: "drinking_water",
    kindLabel: "Fontana",
    category: "water",
    name: null,
    lat: 46,
    lng: 10,
    alongKm: 0,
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
    ...over,
  };
}

function stop(c: SupplyCandidate, over: Partial<PlannedStop> = {}): PlannedStop {
  return {
    candidate: c,
    eta: "2026-05-01T08:00:00Z",
    etaLabel: "ven 1 mag, 08:00",
    day: 1,
    open: { state: "open", label: "Sempre disponibile" },
    reliability: "high",
    reliabilityLabel: "Orari verificati",
    waterSure: false,
    foodSure: false,
    onRoute: true,
    ...over,
  };
}

describe("waypointsFromPlan", () => {
  const plan: SupplyPlan = {
    start: { iso: "2026-05-01T07:00:00Z", assumed: true },
    finish: { iso: "2026-05-01T18:00:00Z" },
    thresholds: { waterHours: 3, foodHours: 5 },
    stops: [
      stop(cand({ id: "w1", alongKm: 10 }), { waterSure: true }),
      stop(cand({ id: "w2", alongKm: 11 }), { waterSure: true }), // dedupe < 2 km
      stop(cand({ id: "w3", alongKm: 14, name: "Sorgente" }), { waterSure: true }),
      stop(cand({ id: "w4", alongKm: 20 }), { waterSure: false }), // non affidabile
      stop(cand({ id: "f1", alongKm: 12, category: "food", kind: "shop_bakery", kindLabel: "Panificio", name: "Forno", phone: "+39 0123" }), { foodSure: true }),
      stop(cand({ id: "f2", alongKm: 16, category: "food", kind: "bar", kindLabel: "Bar" }), { open: { state: "unknown", label: "Orari sconosciuti" } }),
    ],
    gaps: [],
    bailouts: [
      {
        day: 1,
        fromKm: 0,
        toKm: 30,
        train: stop(cand({ id: "t1", alongKm: 25, category: "bailout", kind: "train_station", kindLabel: "Stazione", name: "Stazione X" })),
        bus: stop(cand({ id: "b1", alongKm: 26, category: "bailout", kind: "bus_stop", kindLabel: "Fermata bus" })),
        lift: null,
      },
    ],
    sleepNearStageEnd: [
      {
        day: 1,
        km: 28,
        options: [
          stop(cand({ id: "s1", alongKm: 28, category: "sleep", kind: "alpine_hut", kindLabel: "Rifugio", name: "Rifugio A" })),
          stop(cand({ id: "s2", alongKm: 28.5, category: "sleep", kind: "hotel", kindLabel: "Hotel" })),
        ],
      },
    ],
  };
  const extra = [
    { name: "Start", lat: 46, lng: 10, km: 0, kind: "start" as const },
    { name: "Finish", lat: 46, lng: 10.03, km: 30, kind: "finish" as const },
    { name: "Passo", lat: 46, lng: 10.02, km: 20, kind: "summit" as const },
  ];

  it("mappa kind e costruisce la descrizione", () => {
    const out = waypointsFromPlan(plan, extra);
    const by = (n: string) => out.find((w) => w.name === n)!;
    expect(by("Forno").kind).toBe("shop");
    expect(by("Forno").desc).toContain("km 12,0");
    expect(by("Forno").desc).toContain("Panificio");
    expect(by("Forno").desc).toContain("Sempre disponibile");
    expect(by("Forno").desc).toContain("+39 0123");
    expect(by("Bar").kind).toBe("food");
    expect(by("Stazione X").kind).toBe("train");
    expect(by("Fermata bus").kind).toBe("bus");
    expect(by("Rifugio A").kind).toBe("sleep");
    // solo la prima opzione sonno
    expect(out.find((w) => w.name === "Rifugio A")).toBeTruthy();
    expect(out.find((w) => w.name === "Hotel")).toBeFalsy();
  });

  it("dedupe acqua entro 2 km, esclude acqua non affidabile", () => {
    const out = waypointsFromPlan(plan, extra);
    const water = out.filter((w) => w.kind === "water");
    expect(water.map((w) => w.km)).toEqual([10, 14]);
  });

  it("ordine per km", () => {
    const out = waypointsFromPlan(plan, extra);
    const kms = out.map((w) => w.km as number);
    expect(kms).toEqual([...kms].sort((a, b) => a - b));
  });

  it("tetto max: tiene prima start/finish/summit, poi acqua", () => {
    const out = waypointsFromPlan(plan, extra, { max: 5 });
    expect(out.length).toBe(5);
    const names = out.map((w) => w.name);
    expect(names).toEqual(expect.arrayContaining(["Start", "Finish", "Passo"]));
    expect(out.filter((w) => w.kind === "water").length).toBe(2);
  });

  it("filtro fromKm/toKm", () => {
    const out = waypointsFromPlan(plan, extra, { fromKm: 10, toKm: 20 });
    expect(out.every((w) => (w.km as number) >= 10 && (w.km as number) <= 20)).toBe(true);
    expect(out.find((w) => w.name === "Start")).toBeUndefined();
  });

  it("senza piano usa solo gli extra", () => {
    expect(waypointsFromPlan(null, extra).length).toBe(3);
  });
});

describe("exportFileName", () => {
  it("slug ascii", () => {
    expect(exportFileName("Giro dell'Adamello — Città!", "gpx")).toBe("giro-dell-adamello-citta.gpx");
  });
  it("suffisso giorno", () => {
    expect(exportFileName("Alta Via", "tcx", 2)).toBe("alta-via-giorno-2.tcx");
  });
  it("fallback vuoto", () => {
    expect(exportFileName("???", "gpx")).toBe("percorso.gpx");
  });
});
