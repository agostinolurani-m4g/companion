import { describe, expect, it } from "vitest";
import { buildRockTile, ROCK_PAD } from "@/lib/map/rock-tile";

const SIZE = 64;
const W = SIZE + 2 * ROCK_PAD;
// z14 a 46°N: ~3,3 m per pixel con tile da 512; qui il tile è da 64, quindi ~26 m per pixel.
const Z = 14;
const X = 8643;
const Y = 5799;

function surface(f: (c: number, r: number) => number): Float32Array {
  const out = new Float32Array(W * W);
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) out[r * W + c] = f(c, r);
  return out;
}

const count = (t: ReturnType<typeof buildRockTile>) => t.strokes.reduce((n, l) => n + l.length, 0);

describe("buildRockTile", () => {
  it("terreno piano o dolce: nessuna roccia", () => {
    expect(buildRockTile(surface(() => 2000), Z, X, Y, SIZE).any).toBe(false);
    // ~20° di pendenza
    const gentle = buildRockTile(surface((c) => 2000 + c * 9.5), Z, X, Y, SIZE);
    expect(gentle.any).toBe(false);
    expect(count(gentle)).toBe(0);
  });

  it("parete ripida: velatura e tratti lungo la linea di caduta", () => {
    // ~57°: quota che scende verso est, quindi i tratti corrono lungo x
    const t = buildRockTile(surface((c) => 4000 - c * 40), Z, X, Y, SIZE);
    expect(t.any).toBe(true);
    expect(count(t)).toBeGreaterThan(20);
    expect(t.tint.some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
    let along = 0;
    let across = 0;
    for (const list of t.strokes)
      for (const s of list) {
        along += Math.abs(s[s.length - 2] - s[0]);
        across += Math.abs(s[s.length - 1] - s[1]);
      }
    expect(along).toBeGreaterThan(across * 3);
  });

  it("versante in ombra (sud-est) più carico di quello al sole (nord-ovest)", () => {
    const shadow = buildRockTile(surface((c, r) => 6000 - (c + r) * 30), Z, X, Y, SIZE);
    const sun = buildRockTile(surface((c, r) => (c + r) * 30), Z, X, Y, SIZE);
    expect(count(shadow)).toBeGreaterThan(count(sun) * 1.5);
  });

  it("deterministico: stesso tile, stessi tratti", () => {
    const f = (c: number) => 4000 - c * 40;
    expect(count(buildRockTile(surface(f), Z, X, Y, SIZE))).toBe(count(buildRockTile(surface(f), Z, X, Y, SIZE)));
  });
});
