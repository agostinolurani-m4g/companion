import { describe, expect, it } from "vitest";
import { estimateDurationMin } from "@/lib/route-time";
import {
  dedupeVariants,
  lengthDeviation,
  loopToWaypoints,
  polylineLengthM,
  sampleViaPoints,
  selfOverlapRatio,
  shareNear,
  targetLengthKmFromDuration,
  viaCountForLength,
} from "@/lib/roundtrip";

type Pt = [number, number];

/** Anello circolare di raggio `rM` metri attorno a (lng0, lat0). */
function circle(rM: number, n = 120, lng0 = 9.9, lat0 = 46.5, phase = 0): Pt[] {
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = phase + (i / n) * 2 * Math.PI;
    out.push([lng0 + (rM * Math.cos(a)) / kx, lat0 + (rM * Math.sin(a)) / 110_540]);
  }
  return out;
}

/** Andata e ritorno su una retta di `lenM` metri. */
function outAndBack(lenM: number): Pt[] {
  const kx = 111_320 * Math.cos((46.5 * Math.PI) / 180);
  const out: Pt[] = [];
  for (let i = 0; i <= 40; i++) out.push([9.9 + ((lenM * i) / 40) / kx, 46.5]);
  for (let i = 39; i >= 0; i--) out.push([9.9 + ((lenM * i) / 40) / kx, 46.5 + 0.000002]);
  return out;
}

describe("targetLengthKmFromDuration", () => {
  it("è coerente con il modello di tempo (andata e ritorno della stima)", () => {
    const km = targetLengthKmFromDuration("hike", 180);
    const back = estimateDurationMin("hike", km, km * 55, km * 55);
    expect(Math.abs(back - 180)).toBeLessThanOrEqual(2);
  });
  it("in bici da strada va più lontano che a piedi a parità di tempo", () => {
    expect(targetLengthKmFromDuration("road", 120)).toBeGreaterThan(targetLengthKmFromDuration("hike", 120) * 3);
  });
  it("la salita media accorcia il giro a piedi rispetto alla camminata in piano", () => {
    expect(targetLengthKmFromDuration("hike", 120)).toBeLessThan(120 / 60 * 4);
  });
  it("0 per durate non valide", () => {
    expect(targetLengthKmFromDuration("hike", 0)).toBe(0);
  });
});

describe("selfOverlapRatio", () => {
  it("anello pulito: quasi nessuna sovrapposizione", () => {
    expect(selfOverlapRatio(circle(800))).toBeLessThan(0.1);
  });
  it("andata e ritorno: sovrapposizione alta", () => {
    expect(selfOverlapRatio(outAndBack(3000))).toBeGreaterThan(0.8);
  });
  it("lollipop (asta + anello) ha sovrapposizione intermedia", () => {
    const stem = outAndBack(1500).slice(0, 41);
    const loop = circle(500, 80, 9.9 + 1500 / (111_320 * Math.cos((46.5 * Math.PI) / 180)) + 0.0045, 46.5, Math.PI);
    const r = selfOverlapRatio([...stem, ...loop, ...stem.slice().reverse()]);
    expect(r).toBeGreaterThan(0.2);
    expect(r).toBeLessThan(0.9);
  });
});

describe("dedupe", () => {
  it("elimina varianti quasi identiche e tiene quelle diverse", () => {
    const a = { coordinates: circle(800) };
    const b = { coordinates: circle(802, 100) };
    const c = { coordinates: circle(800, 120, 9.9 + 0.02) };
    const kept = dedupeVariants([a, b, c]);
    expect(kept).toHaveLength(2);
    expect(kept[0]).toBe(a);
    expect(kept[1]).toBe(c);
  });
  it("shareNear 1 con se stesso, 0 con linee lontane", () => {
    const a = circle(500);
    expect(shareNear(a, a)).toBeGreaterThan(0.99);
    expect(shareNear(a, circle(500, 120, 10.5, 47))).toBe(0);
  });
});

describe("lengthDeviation", () => {
  it("scarto relativo", () => {
    expect(lengthDeviation(12, 10)).toBeCloseTo(0.2);
    expect(lengthDeviation(7, 10)).toBeCloseTo(0.3);
  });
});

describe("sampleViaPoints / loopToWaypoints", () => {
  it("n punti distinti, ordinati lungo il giro, mai la partenza", () => {
    const loop = circle(1000, 200);
    const via = sampleViaPoints(loop, 4);
    expect(via).toHaveLength(4);
    const idx = via.map((p) => loop.findIndex((q) => q[0] === p[0] && q[1] === p[1]));
    expect(idx.every((i) => i > 0 && i < loop.length - 1)).toBe(true);
    expect([...idx].sort((x, y) => x - y)).toEqual(idx);
    expect(new Set(idx).size).toBe(4);
  });
  it("su un anello i punti sono circa a distanze regolari", () => {
    const loop = circle(1000, 400);
    const via = sampleViaPoints(loop, 4);
    const total = polylineLengthM(loop);
    const pos = via.map((p) => {
      const i = loop.findIndex((q) => q === p);
      return polylineLengthM(loop.slice(0, i + 1)) / total;
    });
    pos.forEach((p, k) => expect(Math.abs(p - (k + 1) / 5)).toBeLessThan(0.07));
  });
  it("sceglie la svolta vicino alla distanza regolare", () => {
    // Quadrato fitto: i vertici d'angolo hanno svolta 90 gradi.
    const sq: Pt[] = [];
    const pts: Pt[] = [[9.9, 46.5], [9.91, 46.5], [9.91, 46.51], [9.9, 46.51], [9.9, 46.5]];
    for (let s = 0; s < 4; s++) {
      for (let i = 0; i < 20; i++) {
        const a = pts[s]!;
        const b = pts[s + 1]!;
        sq.push([a[0] + ((b[0] - a[0]) * i) / 20, a[1] + ((b[1] - a[1]) * i) / 20]);
      }
    }
    sq.push(pts[4]!);
    const via = sampleViaPoints(sq, 3);
    const corners = [pts[1]!, pts[2]!, pts[3]!];
    for (const c of corners) expect(via.some((p) => p[0] === c[0] && p[1] === c[1])).toBe(true);
  });
  it("viaCountForLength tra 3 e 5", () => {
    expect(viaCountForLength(2)).toBe(3);
    expect(viaCountForLength(12)).toBe(4);
    expect(viaCountForLength(80)).toBe(5);
  });
  it("loopToWaypoints: partenza, 3-5 punti, ritorno alla partenza", () => {
    const loop = circle(1500, 300);
    const start = loop[0]!;
    const wps = loopToWaypoints(loop, start, 9.4);
    expect(wps[0]).toEqual(start);
    expect(wps[wps.length - 1]).toEqual(start);
    expect(wps.length).toBeGreaterThanOrEqual(5);
    expect(wps.length).toBeLessThanOrEqual(7);
  });
});
