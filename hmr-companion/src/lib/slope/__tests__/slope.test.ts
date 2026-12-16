import { describe, expect, it } from "vitest";
import { analyzeSlopeAlongTrack, classifySamples, findSteepSections, resampleTrack, type SlopeSample } from "@/lib/slope/track-slope";
import { renderSlopeTile } from "@/lib/slope/slope-tile";
import { hornGradient, metersPerPixel, slopeDeg, aspectDeg } from "@/lib/slope/horn";
import { demOf, line, ORIGIN, plane } from "./helpers";
import { HIRES_TILE, lngLatToPx } from "@/lib/slope/dem-hires";

describe("Horn", () => {
  it("piano 35° verso est", () => {
    const g = Math.tan((35 * Math.PI) / 180);
    // x cresce a est, la quota scende verso est
    const { dzdx, dzdy } = hornGradient(0, 0, 0, 0, 0, 0, 0, 0, 1);
    expect(slopeDeg(dzdx, dzdy)).toBe(0);
    const k = hornGradient(2, 1, 0, 2, 0, 2, 1, 0, 1); // scende verso est: -g in dz/dx con passo 1 → ovest alto
    expect(aspectDeg(k.dzdx, k.dzdy)).toBeCloseTo(90, 5);
    expect(g).toBeGreaterThan(0);
  });
  it("scala Mercatore: a 46,5°N z14 ≈ 3,3 m/px", () => {
    expect(metersPerPixel(46.5, 14)).toBeCloseTo(3.3, 1);
  });
});

describe("pendenza del terreno = linea di caduta, non direzione della traccia", () => {
  const dem = demOf(plane(35, 30));
  it("pendio di 35° con azimut arbitrario", () => {
    const r = dem.slopeAspectAt(ORIGIN.lng, ORIGIN.lat)!;
    expect(r.slope).toBeCloseTo(35, 0);
    expect(r.aspect).toBeCloseTo(30, 0);
  });
  it("traccia lungo la curva di livello: ~35°", () => {
    const s = analyzeSlopeAlongTrack(dem, line(30 + 90, 200, [-100, 0]));
    for (const p of s) {
      expect(p.slope).not.toBeNull();
      expect(p.slope!).toBeGreaterThan(34.5);
      expect(p.slope!).toBeLessThan(35.5);
    }
    // la quota lungo la traccia è invece (quasi) costante: la pendenza lungo la traccia sarebbe ~0
    expect(Math.abs(s[0].ele! - s[s.length - 1].ele!)).toBeLessThan(2);
  });
  it("traccia lungo la linea di caduta: ~35°", () => {
    const s = analyzeSlopeAlongTrack(dem, line(30, 200));
    for (const p of s) expect(p.slope!).toBeCloseTo(35, 0);
    expect(Math.abs(s[0].ele! - s[s.length - 1].ele!)).toBeGreaterThan(100);
  });
  it("traccia obliqua: stesso valore", () => {
    const s = analyzeSlopeAlongTrack(dem, line(77, 150));
    expect(s.every((p) => Math.abs(p.slope! - 35) < 0.5)).toBe(true);
  });
});

describe("forme", () => {
  it("cono: pendenza costante, esposizione radiale", () => {
    const k = Math.tan((38 * Math.PI) / 180);
    const dem = demOf((e, n) => 3000 - k * Math.hypot(e, n));
    const [lng, lat] = line(90, 120)[2]; // 120 m a est del vertice
    const r = dem.slopeAspectAt(lng, lat)!;
    expect(r.slope).toBeCloseTo(38, 0);
    expect(r.aspect).toBeCloseTo(90, 0);
  });
  it("valle a V: la linea in fondo vede ~0°, il corridoio ±10 m vede le pareti", () => {
    const k = Math.tan((40 * Math.PI) / 180);
    const dem = demOf((e) => 2000 + k * Math.abs(e));
    const s = analyzeSlopeAlongTrack(dem, line(0, 120, [0, -60]));
    const mid = s[Math.floor(s.length / 2)];
    expect(mid.slope!).toBeLessThan(10);
    expect(mid.slopeMax!).toBeGreaterThan(39);
    const solo = analyzeSlopeAlongTrack(dem, line(0, 120, [0, -60]), { lateralM: 0 });
    expect(solo[10].slopeMax!).toBeLessThan(10);
  });
});

describe("bordi dei tile", () => {
  it("un pendio che attraversa il confine tra tile non ha cuciture", () => {
    const dem = demOf(plane(35, 120));
    const o = lngLatToPx(ORIGIN.lng, ORIGIN.lat, 14);
    // punti a cavallo del bordo verticale del tile che contiene l'origine
    const bx = Math.ceil(o.px / HIRES_TILE) * HIRES_TILE;
    const lngAt = (px: number) => ((px / (HIRES_TILE * 2 ** 14)) * 360 - 180);
    for (const dpx of [-3, -1.2, -0.4, 0, 0.4, 1.2, 3]) {
      const r = dem.slopeAspectAt(lngAt(bx + dpx), ORIGIN.lat)!;
      expect(r.slope).toBeCloseTo(35, 0);
    }
  });
  it("tile mancante: scende allo zoom inferiore, senza inventare dati", () => {
    const fn = plane(35, 120);
    const o = lngLatToPx(ORIGIN.lng, ORIGIN.lat, 14);
    const tx = Math.floor(o.px / HIRES_TILE);
    const ty = Math.floor(o.py / HIRES_TILE);
    // z14: solo il tile centrale; z12: tutto
    const dem = demOf(fn, [14, 12], 1, (z, x, y) => z === 14 && !(x === tx && y === ty));
    const near = line(120, 5)[1];
    expect(dem.zoomAt(near[0], near[1])).toBe(14);
    // 3000 m a est sta fuori dal tile z14: usa z12
    const far = line(90, 3000)[2];
    expect(dem.zoomAt(far[0], far[1])).toBe(12);
    expect(dem.slopeAspectAt(far[0], far[1])!.slope).toBeCloseTo(35, 0);
    // senza z12 nessun dato
    const solo = demOf(fn, [14], 1, (z, x, y) => !(x === tx && y === ty));
    expect(solo.slopeAspectAt(far[0], far[1])).toBeNull();
  });
});

describe("rendering tile pendenza", () => {
  const S = 512;
  const win = (deg: number) => {
    const W = S + 2;
    const g = Math.tan((deg * Math.PI) / 180);
    const mpp = metersPerPixel(46.5, 12, S);
    const out = new Float32Array(W * W);
    for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) out[r * W + c] = 1000 - g * c * mpp;
    return out;
  };
  it("36° → classe arancio, 20° → trasparente, bordi inclusi", () => {
    const y = 1;
    const a = renderSlopeTile(win(36), 0, y, S); // z0: nessun cos(lat) sensato, test di classe sotto
    expect(a.rgba.length).toBe(S * S * 4);
    // a z12 lat ~46,5
    const ytile = lngLatToPx(10, 46.5, 12).py / S;
    const b = renderSlopeTile(win(36), 12, Math.floor(ytile), S);
    const px = (r: number, c: number) => Array.from(b.rgba.slice((r * S + c) * 4, (r * S + c) * 4 + 4));
    expect(px(0, 0)).toEqual([249, 115, 22, 255]);
    expect(px(S - 1, S - 1)).toEqual([249, 115, 22, 255]);
    expect(px(200, 0)[3]).toBe(255);
    const c = renderSlopeTile(win(20), 12, Math.floor(ytile), S);
    expect(c.any).toBe(false);
  });
});

describe("campionamento", () => {
  it("ricampiona ogni 5 m e include l'ultimo punto", () => {
    const pts = resampleTrack(line(0, 103), 5);
    expect(pts.length).toBe(22); // 0,5,...,100 + fine a 103
    expect(pts[1].km * 1000).toBeCloseTo(5, 0);
    expect(pts[pts.length - 1].km * 1000).toBeCloseTo(103, 0);
  });
  it("passo minimo 2 m", () => {
    const dem = demOf(plane(30, 0));
    const s = analyzeSlopeAlongTrack(dem, line(0, 100), { stepM: 0.5 });
    expect((s[1].km - s[0].km) * 1000).toBeCloseTo(2, 1);
  });
});

function mk(vals: Array<number | null>, stepM = 5): SlopeSample[] {
  return vals.map((v, i) => ({
    km: (i * stepM) / 1000, lng: 10, lat: 46, ele: 2000, slope: v, slopeMax: v, aspectDeg: 0, maxLng: 10, maxLat: 46,
  }));
}

describe("tratti ripidi", () => {
  it("scarta i tratti sotto la lunghezza minima", () => {
    // 2 campioni = 10 m < 12 m
    expect(findSteepSections(mk([10, 31, 32, 10, 10]))).toHaveLength(0);
    // 3 campioni = 15 m
    expect(findSteepSections(mk([10, 31, 32, 33, 10]))).toHaveLength(1);
  });
  it("unisce i buchi < 10 m", () => {
    const m = findSteepSections(mk([32, 32, 32, 20, 32, 32, 32]));
    expect(m).toHaveLength(1);
    expect(m[0].lengthM).toBeCloseTo(30, 3); // 7 campioni, estremi della traccia tagliati
    // buco di 2 campioni = 10 m: non unito
    expect(findSteepSections(mk([32, 32, 32, 20, 20, 32, 32, 32]))).toHaveLength(2);
  });
  it("statistiche e classe", () => {
    const s = findSteepSections(mk([20, 36, 41, 38, 20]))[0];
    expect(s.maxSlope).toBe(41);
    expect(s.cls).toBe(40);
    expect(s.meanSlope).toBeCloseTo((36 + 41 + 38) / 3, 5);
    expect(s.kmStart * 1000).toBeCloseTo(2.5, 5);
    expect(s.kmEnd * 1000).toBeCloseTo(17.5, 5);
    expect(s.aspect).toBe("N");
  });
  it("classi per campione con filtro rumore", () => {
    const c = classifySamples(mk([10, 31, 31, 31, 31, 46, 31, 31, 31, 10]));
    // il 46 isolato (5 m) non diventa classe 45
    expect(Array.from(c)).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
  });
});

describe("slopeGrid a passo largo", () => {
  it("su un piano inclinato il passo k non cambia la pendenza", async () => {
    const { slopeGrid } = await import("@/lib/slope/slope-tile");
    const { metersPerPixel } = await import("@/lib/slope/horn");
    const size = 16;
    const z = 14;
    const y = 5800; // ~46°N
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * size + size / 2)) / (size * 2 ** z)))) * 180) / Math.PI;
    const s = metersPerPixel(lat, z, size);
    for (const k of [1, 3]) {
      const W = size + 2 * k;
      const win = new Float32Array(W * W);
      for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) win[r * W + c] = 2000 + c * s * Math.tan((35 * Math.PI) / 180);
      const g = slopeGrid(win, W, z, y, size, 0, k);
      expect(g.length).toBe(size * size);
      expect(Math.abs(g[(size / 2) * size + size / 2] - 35)).toBeLessThan(0.3);
    }
  });
});
