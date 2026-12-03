import { describe, expect, it } from "vitest";
import {
  INSTANCE_STRIDE,
  ancestorUV,
  attachElevation,
  finalizeInstances,
  FINAL_STRIDE,
  sampleGrid,
  terrariumElev,
  KIND_BOULDER,
  KIND_TREE,
  classifyRings,
  mulberry32,
  pickSpecies,
  pointInPolygon,
  scatterTile,
  tileCenterLat,
  treeDims,
  treelineKeep,
  treelineM,
  unitEquatorM,
  valueNoise2D,
  type Polygon,
} from "@/lib/map/scatter";

const sq = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const hole = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x0, y1, x1, y1, x1, y0];

function poly(...rings: number[][]): Polygon {
  const p = classifyRings(rings)[0];
  expect(p).toBeDefined();
  return p;
}

describe("scatter", () => {
  it("point-in-polygon rispetta i buchi", () => {
    const p = poly(sq(0, 0, 100, 100), hole(40, 40, 60, 60));
    expect(pointInPolygon(10, 10, p)).toBe(true);
    expect(pointInPolygon(50, 50, p)).toBe(false);
    expect(pointInPolygon(150, 50, p)).toBe(false);
  });

  it("classifyRings separa outer e buchi per avvolgimento", () => {
    const polys = classifyRings([sq(0, 0, 10, 10), hole(2, 2, 4, 4), sq(20, 20, 30, 30)]);
    expect(polys).toHaveLength(2);
    expect(polys[0].rings).toHaveLength(2);
    expect(polys[1].rings).toHaveLength(1);
  });

  it("valueNoise2D e' in [0,1] e deterministico", () => {
    for (let i = 0; i < 200; i++) {
      const v = valueNoise2D(i * 0.37, i * 0.91, 3);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(valueNoise2D(i * 0.37, i * 0.91, 3)).toBe(v);
    }
  });

  const woodTile = (extra?: Partial<Parameters<typeof scatterTile>[0]>) =>
    scatterTile({
      z: 14,
      x: 8700,
      y: 5780,
      areas: [{ cls: "wood", poly: poly(sq(-50, -50, 4146, 4146), hole(1000, 1000, 2000, 2000)) }],
      ...extra,
    });

  it("e' deterministica per tile", () => {
    const a = woodTile();
    const b = woodTile();
    expect(a.length).toBeGreaterThan(0);
    expect(Array.from(a.slice(0, 64))).toEqual(Array.from(b.slice(0, 64)));
    expect(a.length).toBe(b.length);
  });

  it("tiene i punti dentro la tile e fuori dai buchi", () => {
    const out = woodTile();
    const unit = unitEquatorM(14);
    const n = out.length / INSTANCE_STRIDE;
    expect(n).toBeGreaterThan(1000);
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const ex = out[i * INSTANCE_STRIDE] / unit;
      const sy = out[i * INSTANCE_STRIDE + 1] / unit;
      if (ex < 0 || ex >= 4096 || sy < 0 || sy >= 4096) bad++;
      if (ex > 1000 && ex < 2000 && sy > 1000 && sy < 2000) bad++;
      if (out[i * INSTANCE_STRIDE + 2] !== KIND_TREE) bad++;
    }
    expect(bad).toBe(0);
  });

  it("densita' plausibile (alberi ogni ~8-9 m, diradati dal rumore)", () => {
    const out = woodTile({ areas: [{ cls: "wood", poly: poly(sq(0, 0, 4096, 4096)) }] });
    const n = out.length / INSTANCE_STRIDE;
    const areaKm2 = (4096 * unitEquatorM(14) * Math.cos((tileCenterLat(14, 5780) * Math.PI) / 180) * 4096 * unitEquatorM(14) * Math.cos((tileCenterLat(14, 5780) * Math.PI) / 180)) / 1e6;
    const perKm2 = n / areaKm2;
    expect(perKm2).toBeGreaterThan(2000);
    expect(perKm2).toBeLessThan(18000);
  });

  it("spacingScale diminuisce le istanze e maxInstances le taglia", () => {
    const full = woodTile().length / INSTANCE_STRIDE;
    const sparse = woodTile({ spacingScale: 2 }).length / INSTANCE_STRIDE;
    expect(sparse).toBeLessThan(full * 0.5);
    expect(woodTile({ maxInstances: 500 }).length / INSTANCE_STRIDE).toBe(500);
  });

  it("il prefisso e' un sottocampione uniforme (distribuito su tutta la tile)", () => {
    const out = woodTile({ maxInstances: 2000 });
    const unit = unitEquatorM(14);
    const q = [0, 0, 0, 0];
    for (let i = 0; i < 2000; i++) {
      const qx = out[i * INSTANCE_STRIDE] / unit < 2048 ? 0 : 1;
      const qy = out[i * INSTANCE_STRIDE + 1] / unit < 2048 ? 0 : 1;
      q[qy * 2 + qx]++;
    }
    for (const c of q) expect(c).toBeGreaterThan(300);
  });

  it("esclude l'acqua e produce massi per scree", { timeout: 20000 }, () => {
    const wet = woodTile({ water: [poly(sq(0, 0, 4096, 2048))] });
    const unit = unitEquatorM(14);
    for (let i = 0; i < wet.length / INSTANCE_STRIDE; i++) expect(wet[i * INSTANCE_STRIDE + 1] / unit).toBeGreaterThanOrEqual(2048);
    const rocks = scatterTile({ z: 14, x: 1, y: 1, areas: [{ cls: "scree", poly: poly(sq(0, 0, 4096, 4096)) }] });
    expect(rocks.length).toBeGreaterThan(0);
    expect(rocks[2]).toBe(KIND_BOULDER);
  });

  it("mulberry32 e' in [0,1)", () => {
    const r = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("limite del bosco e specie per quota (stile Alpi)", () => {
    const tl = treelineM(46.43);
    expect(tl).toBeGreaterThan(2200);
    expect(tl).toBeLessThan(2400);
    expect(treelineM(60)).toBeLessThan(tl);
    expect(treelineKeep(tl + 10, tl)).toBe(0);
    expect(treelineKeep(1200, tl)).toBe(1);
    let broad = 0;
    for (let i = 0; i < 200; i++) if (pickSpecies(600, tl, i / 200) === 3) broad++;
    expect(broad).toBeGreaterThan(150);
    let larchPine = 0;
    for (let i = 0; i < 200; i++) if (pickSpecies(2150, tl, i / 200) !== 0 && pickSpecies(2150, tl, i / 200) !== 3) larchPine++;
    expect(larchPine).toBeGreaterThan(100);
    expect(treeDims(0, tl - 20, tl, 0.5).height).toBeLessThan(treeDims(0, 900, tl, 0.5).height);
  });

  it("terrarium e campionamento bilineare", () => {
    expect(terrariumElev(128, 0, 0)).toBe(0);
    expect(terrariumElev(134, 100, 128)).toBeCloseTo(6 * 256 + 100.5, 5);
    const g = [0, 10, 20, 30]; // 2x2, pixel i alla coordinata i (convenzione MapLibre)
    expect(sampleGrid(g, 2, 0.25, 0.25)).toBeCloseTo(15, 5);
    expect(sampleGrid(g, 2, 0, 0)).toBe(0);
    expect(sampleGrid(g, 2, 1, 1)).toBe(30);
    expect(sampleGrid(g, 2, 0.5, 0)).toBeCloseTo(10, 5);
  });

  it("tile DEM antenata z12 di una tile z14", () => {
    const a = ancestorUV(14, 8701, 5782, 0.5, 0.25);
    expect(a.ax).toBe(2175);
    expect(a.ay).toBe(1445);
    expect(a.u).toBeCloseTo((1 + 0.5) / 4, 8);
    expect(a.v).toBeCloseTo((2 + 0.25) / 4, 8);
  });

  it("attachElevation: quota reale in slot 7 e filtro sopra il limite del bosco", () => {
    const base = woodTile({ maxInstances: 3000 });
    const n = base.length / INSTANCE_STRIDE;
    const low = attachElevation(base.slice(), 14, 8700, 5780, { grid: new Float32Array(16).fill(1500), size: 4 });
    expect(low.length / INSTANCE_STRIDE).toBe(n);
    expect(low[7]).toBe(1500);
    const high = attachElevation(base.slice(), 14, 8700, 5780, { grid: new Float32Array(16).fill(3200), size: 4 });
    expect(high.length).toBe(0);
    const none = attachElevation(base.slice(), 14, 8700, 5780, null);
    expect(none.length / INSTANCE_STRIDE).toBe(n);
    expect(Number.isNaN(none[7])).toBe(true);
    // pendenza: la meta' alta della tile perde gli alberi
    const grid = new Float32Array(64 * 64);
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) grid[j * 64 + i] = j < 8 ? 1200 : 3000; // tile z14 = prime 16 righe
    const mixed = attachElevation(base.slice(), 14, 8700, 5780, { grid, size: 64 });
    expect(mixed.length / INSTANCE_STRIDE).toBeLessThan(n);
    expect(mixed.length).toBeGreaterThan(0);
  });

  it("finalizeInstances scarta sopra il limite del bosco e compatta", () => {
    const S = INSTANCE_STRIDE;
    const raw = new Float32Array(3 * S);
    // albero a 800 m (tenuto), albero sopra treeline (scartato), masso
    raw.set([10, 20, KIND_TREE, 0.5, 0.5, 0.25, 0, 800], 0);
    raw.set([30, 40, KIND_TREE, 0.5, 0.5, 0.25, 0, 3000], S);
    raw.set([50, 60, KIND_BOULDER, 0.5, 0.5, 0.25, 0, 3000], 2 * S);
    const { fin, grp } = finalizeInstances(raw, 2300);
    expect(grp.length).toBe(2);
    expect(fin.length).toBe(2 * FINAL_STRIDE);
    expect(fin[0]).toBe(10);
    expect(fin[8]).toBe(800);
    expect(grp[1]).toBe(2);
    expect(fin[FINAL_STRIDE]).toBe(50);
  });
});
