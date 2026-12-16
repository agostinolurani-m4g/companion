import { describe, expect, it } from "vitest";
import { aboveAtCell, belowAtCell, buildModel, exposureAlongTrack, modelImage } from "@/lib/avalanche-sim/exposure";
import { cellToLngLat, gridFromFunction } from "@/lib/avalanche-sim/grid";
import { aboveCounts, riskScore, type AboveTerrain, type BulletinInput } from "@/lib/ski-terrain";

const CELL = 10;
const W = 80;
const H = 120;
const TAN38 = Math.tan((38 * Math.PI) / 180);
/** Piano in alto (nord), pendio a 38° che scende verso sud per 300 m di dislivello, poi piana. */
const FOOT_N = 400; // metri nord dove il pendio incontra la piana
const TOP_N = FOOT_N + 300 / TAN38;
function slopeThenFlat(_e: number, n: number): number {
  if (n <= FOOT_N) return 1500;
  if (n >= TOP_N) return 1800;
  return 1500 + (n - FOOT_N) * TAN38;
}
const rowOfNorth = (n: number) => Math.round(H - n / CELL - 0.5);

describe("modello valanghivo: pendio a 38° sopra una piana", () => {
  const g = gridFromFunction(slopeThenFlat, W, H, CELL);
  const m = buildModel(g);
  const col = W / 2;

  it("trova una zona di distacco sul pendio e nessuna sulla piana", () => {
    expect(m.release.zones.length).toBeGreaterThan(0);
    expect(m.release.labels[rowOfNorth(FOOT_N + 150) * W + col]).toBeGreaterThan(0);
    expect(m.release.labels[rowOfNorth(150) * W + col]).toBe(0);
  });

  it("ai piedi del pendio la valanga arriva da monte con velocità e pressione", () => {
    const a = aboveAtCell(m, rowOfNorth(FOOT_N - 40) * W + col);
    expect(a).not.toBeNull();
    expect(a!.drop).toBeGreaterThan(200);
    expect(a!.releaseSlope).toBeGreaterThan(35);
    expect(a!.velocity).toBeGreaterThan(15);
    expect(a!.pressureKPa).toBeGreaterThan(30);
    expect(a!.travelAngle).toBeGreaterThan(25);
  });

  it("lontano sulla piana non arriva più (angolo di percorrenza sotto 25°)", () => {
    // 300 m di dislivello / tan(25°) ≈ 643 m dal ciglio: oltre ~260 m dal piede non si arriva.
    expect(aboveAtCell(m, rowOfNorth(FOOT_N - 330) * W + col)).toBeNull();
  });

  it("da metà pendio la corsa a valle finisce sulla piana con arresto brusco", () => {
    const b = belowAtCell(m, col, rowOfNorth(FOOT_N + 150));
    expect(b).not.toBeNull();
    expect(b!.drop).toBeGreaterThan(100);
    expect(b!.drop).toBeLessThan(140);
    expect(b!.runout).toBeGreaterThan(150 / TAN38);
    expect(b!.vMax).toBeGreaterThan(10);
    expect(b!.traps).toContain("abrupt");
    expect(b!.traps).not.toContain("cliff");
  });

  it("sulla piana non si simula alcun distacco", () => {
    expect(belowAtCell(m, col, rowOfNorth(100))).toBeNull();
  });

  it("lungo una traccia: esposizione per punto e immagine per la mappa", () => {
    const pts = [FOOT_N - 40, FOOT_N + 150, 100].map((n) => {
      const [lng, lat] = cellToLngLat(g, col, rowOfNorth(n));
      return { lng, lat };
    });
    const ex = exposureAlongTrack(m, pts);
    expect(ex[0]?.above).not.toBeNull();
    expect(ex[1]?.release).toBeGreaterThan(0.5);
    expect(ex[1]?.below).not.toBeNull();
    expect(ex[2]?.above).toBeNull();
    expect(ex[2]?.below).toBeNull();
    const img = modelImage(m);
    const k = img.width / W;
    expect(k).toBeGreaterThanOrEqual(1);
    expect(img.rgba.length).toBe(img.width * img.height * 4);
    const pxIdx = (row: number) => ((row * k + (k >> 1)) * img.width + col * k + (k >> 1)) * 4;
    const slopePx = pxIdx(rowOfNorth(FOOT_N + 150));
    expect(img.rgba[slopePx + 3]).toBeGreaterThan(0);
    // Anche sul pendio a 38° (con distacco a monte >= 15 m), lo scorrimento blu viene renderizzato
    expect(img.rgba[slopePx + 2]).toBeGreaterThan(img.rgba[slopePx]);
    expect(img.rgba[pxIdx(rowOfNorth(50)) + 3]).toBe(0);
  });
});

describe("modello valanghivo: salto di roccia e canale a valle", () => {
  it("riconosce un salto sul percorso", () => {
    // 35° con una fascia verticale di 30 m a metà.
    const t = Math.tan((35 * Math.PI) / 180);
    const g = gridFromFunction((_e, n) => 1500 + n * t + (n > 500 ? 30 : 0), 60, 100, CELL);
    const m = buildModel(g);
    const b = belowAtCell(m, 30, Math.round(100 - 700 / CELL));
    expect(b).not.toBeNull();
    expect(b!.traps).toContain("cliff");
    expect(b!.cliffDrop).toBeGreaterThan(20);
  });

  it("riconosce un canale sul percorso", () => {
    const t = Math.tan((35 * Math.PI) / 180);
    // Canale a V largo ~80 m al centro, profondo fino a 20 m, solo nella metà bassa.
    const g = gridFromFunction((e, n) => 1500 + n * t - (n < 500 ? Math.max(0, 20 - Math.abs(e - 300) * 0.5) : 0), 60, 100, CELL);
    const m = buildModel(g);
    const b = belowAtCell(m, 30, Math.round(100 - 700 / CELL));
    expect(b).not.toBeNull();
    expect(b!.traps).toContain("gully");
    expect(b!.gullyM).toBeGreaterThan(40);
  });
});

describe("regola dell'area da valutare", () => {
  const far: AboveTerrain = { slope: 40, angle: 30, distance: 250, drop: 150, modelled: true };
  const near: AboveTerrain = { ...far, distance: 40, drop: 30 };
  it("il pendio a monte lontano pesa da grado 3, quello vicino da grado 2", () => {
    expect(aboveCounts(far, 1)).toBe(false);
    expect(aboveCounts(far, 2)).toBe(false);
    expect(aboveCounts(far, 3)).toBe(true);
    expect(aboveCounts(near, 2)).toBe(true);
    expect(aboveCounts(near, 1)).toBe(false);
    expect(aboveCounts({ ...far, modelled: false }, 2)).toBe(true);
  });
  it("il rischio in piano sotto un 40° sale solo quando il grado lo giustifica", () => {
    const b = (level: number): BulletinInput => ({ maxDanger: level, ratings: [], problems: [] });
    const p = { slope: 10, aspect: "N" as const, ele: 2200, above: far };
    expect(riskScore(b(2), p)!).toBeLessThanOrEqual(1);
    expect(riskScore(b(3), p)!).toBeGreaterThan(2);
  });
});
