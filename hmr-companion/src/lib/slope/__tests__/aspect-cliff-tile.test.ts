import { describe, expect, it } from "vitest";
import { aspectSectorIndex, renderAspectTile, renderCliffsTile } from "../aspect-cliff-tile";

function flatGrid(size: number, ele = 2000): Float32Array {
  const W = size + 2;
  const g = new Float32Array(W * W);
  g.fill(ele);
  return g;
}

function planeGrid(size: number, dzPerRowM: number, dzPerColM: number): Float32Array {
  const W = size + 2;
  const g = new Float32Array(W * W);
  for (let r = 0; r < W; r++) {
    for (let c = 0; c < W; c++) {
      g[r * W + c] = 2000 + r * dzPerRowM + c * dzPerColM;
    }
  }
  return g;
}

describe("aspect-cliff-tile", () => {
  it("maps cardinal degrees to 8 sectors", () => {
    expect(aspectSectorIndex(0)).toBe(0); // N
    expect(aspectSectorIndex(350)).toBe(0); // N
    expect(aspectSectorIndex(90)).toBe(2); // E
    expect(aspectSectorIndex(180)).toBe(4); // S
    expect(aspectSectorIndex(270)).toBe(6); // W
  });

  it("masks flat terrain under 15° in aspect tile", () => {
    const res = renderAspectTile(flatGrid(16), 14, 5800, 16, 1, 15);
    expect(res.any).toBe(false);
  });

  it("colors steep south-facing slope in aspect tile", () => {
    // Con size=16 a z14, 1 pixel ≈ 105 m: -80 m/px ≈ 37° verso Sud.
    const res = renderAspectTile(planeGrid(16, -80, 0), 14, 5800, 16, 1, 15);
    expect(res.any).toBe(true);
    const centerAlpha = res.rgba[(8 * 16 + 8) * 4 + 3];
    expect(centerAlpha).toBeGreaterThan(100);
  });

  it("highlights cliffs >= 50° and ignores gentle slopes", () => {
    const gentle = renderCliffsTile(planeGrid(16, -30, 0), 14, 5800, 16, 1, 50);
    expect(gentle.any).toBe(false);
    // -230 m/px su ~105 m/px ≈ 65° (dirupo verticale)
    const cliff = renderCliffsTile(planeGrid(16, -230, 0), 14, 5800, 16, 1, 50);
    expect(cliff.any).toBe(true);
    expect(cliff.rgba[(8 * 16 + 8) * 4 + 3]).toBeGreaterThanOrEqual(190);
  });
});
