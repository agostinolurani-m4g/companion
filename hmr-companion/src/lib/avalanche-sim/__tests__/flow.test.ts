import { describe, expect, it } from "vitest";
import { gridFromFunction, type ElevGrid } from "../grid";
import { mainPath, routeAll, routeRelease, velocityFromZDelta } from "../flow";

const DEG = Math.PI / 180;
const T35 = Math.tan(35 * DEG);
const T25 = Math.tan(25 * DEG);

/** Griglia da una funzione z(d, e): d = distanza dal bordo nord (m), e = ascissa est (m). */
function grid(fn: (d: number, e: number) => number, w: number, h: number, cell = 10): ElevGrid {
  return gridFromFunction((e, n) => fn(h * cell - n, e), w, h, cell);
}
const idx = (g: ElevGrid, row: number, col: number) => row * g.w + col;

describe("routeRelease", () => {
  it("piano a 35°: prosegue fino al bordo e z_delta = caduta - dist·tan(25°), limitato a 270", () => {
    const g = grid((d) => 5000 - d * T35, 31, 200);
    const p = routeRelease(g, [idx(g, 1, 15)]);
    const at = (row: number) => {
      const i = Array.from(p.cells).indexOf(idx(g, row, 15));
      return i < 0 ? NaN : p.zDelta[i];
    };
    expect(at(51)).toBeCloseTo(50 * 10 * (T35 - T25), 1);
    expect(at(150)).toBeCloseTo(149 * 10 * (T35 - T25) > 270 ? 270 : 149 * 10 * (T35 - T25), 1);
    expect(at(199)).toBeCloseTo(270, 3);
    expect(Math.max(...p.zDelta)).toBeLessThanOrEqual(270 + 1e-3);
  });

  it("piano a 20°: una cella di distacco si ferma subito", () => {
    const g = grid((d) => 5000 - d * Math.tan(20 * DEG), 31, 60);
    const p = routeRelease(g, [idx(g, 1, 15)]);
    expect(p.cells.length).toBe(1);
    expect(p.zDelta[0]).toBeLessThanOrEqual(0);
  });

  it("35° che termina in un piano: arresto dove l'angolo di corsa è 25°", () => {
    const D0 = 300;
    const g = grid((d) => 3000 - Math.min(d, D0) * T35, 41, 120);
    const p = routeRelease(g, [idx(g, 0, 20)]);
    let maxRow = 0;
    for (const c of p.cells) maxRow = Math.max(maxRow, Math.floor(c / g.w));
    // atteso: prima riga lungo la colonna con drop - dist·tan25 <= 0
    const z = (row: number) => g.z[idx(g, row, 20)];
    let exp = 0;
    for (let r = 1; r < g.h; r++) {
      if (z(0) - z(r) - r * 10 * T25 > 0) exp = r;
      else break;
    }
    expect(Math.abs(maxRow - exp)).toBeLessThanOrEqual(1.5);
    expect(exp).toBeGreaterThan(D0 / 10 + 5);
  });

  it("flusso conservato su un piano (somma su una riga ≈ 1)", () => {
    const g = grid((d) => 5000 - d * T35, 201, 50);
    const p = routeRelease(g, [idx(g, 0, 100)]);
    let sum = 0;
    for (let i = 0; i < p.cells.length; i++) if (Math.floor(p.cells[i] / g.w) === 30) sum += p.flux[i];
    expect(sum).toBeGreaterThan(0.95);
    expect(sum).toBeLessThan(1.001);
  });

  it("un canalone parabolico concentra il flusso sull'asse", () => {
    const w = 61;
    const h = 80;
    const release: number[] = [];
    const plain = grid((d) => 5000 - d * T35, w, h);
    const gully = grid((d, e) => 5000 - d * T35 + 0.02 * (e - 305) ** 2, w, h);
    for (let c = 10; c < 51; c++) release.push(idx(plain, 1, c));
    // si escludono le ultime righe: al bordo della griglia il flusso non può uscire e scorre di lato
    const maxFlux = (g: ElevGrid) => {
      const p = routeRelease(g, release);
      let m = 0;
      p.cells.forEach((c, i) => {
        if (Math.floor(c / g.w) < g.h - 5) m = Math.max(m, p.flux[i]);
      });
      return m;
    };
    const fPlain = maxFlux(plain);
    const fGully = maxFlux(gully);
    expect(fGully).toBeGreaterThan(fPlain * 3);
  });

  it("exp=8 si allarga meno di exp=1", () => {
    const g = grid((d) => 5000 - d * T35, 101, 60);
    const widthAtRow = (exp: number) => {
      const p = routeRelease(g, [idx(g, 0, 50)], { exp });
      let n = 0;
      for (const c of p.cells) if (Math.floor(c / g.w) === 40) n++;
      return n;
    };
    expect(widthAtRow(8)).toBeLessThan(widthAtRow(1));
  });

  it("non entra mai nelle celle NaN", () => {
    const g = grid((d) => 5000 - d * T35, 41, 80);
    const bad = new Set<number>();
    for (let r = 20; r < 30; r++) for (let c = 15; c < 26; c++) bad.add(idx(g, r, c));
    for (const i of bad) g.z[i] = Number.NaN;
    const p = routeRelease(g, [idx(g, 0, 20)]);
    expect(p.cells.length).toBeGreaterThan(50);
    for (const c of p.cells) expect(bad.has(c)).toBe(false);
  });

  it("riusare il buffer interno non lascia residui tra rilasci", () => {
    const g = grid((d) => 5000 - d * T35, 41, 60);
    const a = routeRelease(g, [idx(g, 0, 20)]);
    routeRelease(g, [idx(g, 5, 10), idx(g, 5, 30)]);
    const b = routeRelease(g, [idx(g, 0, 20)]);
    expect(Array.from(b.cells)).toEqual(Array.from(a.cells));
    expect(Array.from(b.flux)).toEqual(Array.from(a.flux));
  });
});

describe("routeAll", () => {
  it("due zone: z_delta maggiore vince, count = 2 nella sovrapposizione", () => {
    const g = grid((d) => 5000 - d * T35, 61, 70);
    const labels = new Int32Array(g.w * g.h);
    labels[idx(g, 1, 28)] = 1;
    labels[idx(g, 6, 32)] = 2;
    const f = routeAll(g, labels, 2);
    const p1 = routeRelease(g, [idx(g, 1, 28)]);
    const p2 = routeRelease(g, [idx(g, 6, 32)]);
    const m1 = new Map<number, number>();
    p1.cells.forEach((c, i) => m1.set(c, p1.zDelta[i]));
    const m2 = new Map<number, number>();
    p2.cells.forEach((c, i) => m2.set(c, p2.zDelta[i]));
    let overlap = 0;
    for (const [c, z1] of m1) {
      const z2 = m2.get(c);
      if (z2 === undefined) continue;
      overlap++;
      expect(f.count[c]).toBe(2);
      expect(f.zone[c]).toBe(z1 >= z2 ? 1 : 2);
      expect(f.zDelta[c]).toBeCloseTo(Math.max(z1, z2), 3);
    }
    expect(overlap).toBeGreaterThan(10);
    const only1 = Array.from(m1.keys()).find((c) => !m2.has(c))!;
    expect(f.count[only1]).toBe(1);
    expect(f.zone[only1]).toBe(1);
    expect(f.drop[only1]).toBeCloseTo(g.z[idx(g, 1, 28)] - g.z[only1], 3);
  });

  it("prestazioni: montagna 400x400, 150 zone", () => {
    const g = gridFromFunction(
      (e, n) => {
        const r = Math.hypot(e - 2000, n - 2000);
        return 3000 * Math.exp(-((r / 1400) ** 2)) + 60 * Math.sin(e / 90) * Math.cos(n / 110);
      },
      400,
      400,
      10,
    );
    const labels = new Int32Array(g.w * g.h);
    let zones = 0;
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    while (zones < 150) {
      const row = 20 + Math.floor(rnd() * 360);
      const col = 20 + Math.floor(rnd() * 360);
      const i = idx(g, row, col);
      const dzdx = (g.z[i + 1] - g.z[i - 1]) / 20;
      const dzdy = (g.z[i + g.w] - g.z[i - g.w]) / 20;
      if (Math.atan(Math.hypot(dzdx, dzdy)) < 32 * DEG || labels[i]) continue;
      zones++;
      labels[i] = zones;
      if (labels[i + 1] === 0) labels[i + 1] = zones;
    }
    const t0 = performance.now();
    const f = routeAll(g, labels, zones);
    const ms = performance.now() - t0;
    console.log(`routeAll 400x400, ${zones} zone: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(3000);
    expect(f.count.some((c) => c > 0)).toBe(true);
  });
});

describe("mainPath e velocità", () => {
  it("linea centrale: discende dal distacco con s crescente", () => {
    const g = grid((d) => 5000 - d * T35, 41, 60);
    const p = routeRelease(g, [idx(g, 0, 20)]);
    const m = mainPath(g, p);
    expect(m.cells[0]).toBe(idx(g, 0, 20));
    expect(m.cells.length).toBeGreaterThan(30);
    for (let i = 1; i < m.s.length; i++) {
      expect(m.s[i]).toBeGreaterThan(m.s[i - 1]);
      expect(m.z[i]).toBeLessThanOrEqual(m.z[i - 1]);
    }
  });

  it("v = sqrt(2·g·z_delta)", () => {
    expect(velocityFromZDelta(100)).toBeCloseTo(Math.sqrt(2 * 9.81 * 100), 6);
    expect(velocityFromZDelta(-5)).toBe(0);
  });
});
