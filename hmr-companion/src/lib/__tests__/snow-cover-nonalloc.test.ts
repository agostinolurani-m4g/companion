import { describe, expect, it } from "vitest";
import {
  compositeInto, compositeSnowRock, rockAlpha, rockAlphaRaw, rockColorFor, rockColorInto,
  snowAlpha, snowAlphaRaw, snowColorFor, snowColorInto,
} from "@/lib/map/snow-cover";

describe("varianti senza allocazioni", () => {
  it("coincidono con le originali", () => {
    const o = [0, 0, 0];
    const r = [0, 0, 0];
    const c = [0, 0, 0];
    for (const dark of [false, true])
      for (let sh = -0.1; sh <= 1.1; sh += 0.07) {
        snowColorInto(sh, dark, o);
        expect(o).toEqual(snowColorFor(sh, dark));
        for (const n of [-1, -0.3, 0, 0.45, 1]) {
          rockColorInto(sh, dark, n, r);
          expect(r).toEqual(rockColorFor(sh, dark, n));
          for (const a of [0, 0.2, 0.9]) for (const ra of [0, 0.5, 0.92]) {
            const ref = compositeSnowRock(snowColorFor(sh, dark), a, rockColorFor(sh, dark, n), ra);
            const al = compositeInto(o, a, r, ra, c);
            snowColorInto(sh, dark, o);
            rockColorInto(sh, dark, n, r);
            expect(compositeInto(o, a, r, ra, c)).toBe(ref.a);
            expect(c).toEqual(ref.rgb);
            void al;
          }
        }
      }
    for (let e = 500; e < 3500; e += 230)
      for (let s = 0; s < 80; s += 9)
        for (let asp = 0; asp < 360; asp += 70)
          for (const cv of [-0.8, 0, 0.7]) for (const n of [-0.9, 0, 0.8]) {
            const a = snowAlpha({ elevM: e, slopeDeg: s, aspectDeg: asp, curvature: cv, noise: n, snowlineM: 2000 });
            expect(snowAlphaRaw(e, s, asp, cv, n, 2000)).toBe(a);
            expect(rockAlphaRaw(e, s, n, a)).toBe(rockAlpha({ elevM: e, slopeDeg: s, noise: n, snow: a }));
          }
  });
});
