import { describe, expect, it } from "vitest";
import { createTileSampler, lngLatToPixel, tileKey, type DemTiles } from "@/lib/dem-sample";
import { computePanorama, sampleDistances, bearingDeg, type ElevationSampler } from "@/lib/panorama";
import { createPanoramaEngine, type EngineOut } from "@/lib/panorama-engine";

const O = { lng: 9.0, lat: 46.0 };
const T = 256;
function terrain(lng: number, lat: number): number {
  const x = lng * 40;
  const y = lat * 60;
  return 1500 + 900 * Math.sin(x * 1.3) * Math.cos(y * 1.1) + 500 * Math.sin(x * 4.1 + y * 3.7) + 200 * Math.sin(x * 11 - y * 9);
}
function synth(z: number, km: number): DemTiles {
  const dLat = km / 111.32;
  const dLng = km / (111.32 * Math.cos((O.lat * Math.PI) / 180));
  const a = lngLatToPixel(O.lng - dLng, O.lat + dLat, z);
  const b = lngLatToPixel(O.lng + dLng, O.lat - dLat, z);
  const n = T * 2 ** z;
  const tiles: DemTiles = new Map();
  for (let ty = Math.floor(a.py / T); ty <= Math.floor(b.py / T); ty++)
    for (let tx = Math.floor(a.px / T); tx <= Math.floor(b.px / T); tx++) {
      const f = new Float32Array(T * T);
      for (let j = 0; j < T; j++)
        for (let i = 0; i < T; i++) {
          const lng = ((tx * T + i + 0.5) / n) * 360 - 180;
          const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty * T + j + 0.5)) / n))) * 180) / Math.PI;
          f[j * T + i] = terrain(lng, lat);
        }
      tiles.set(tileKey(z, tx, ty), f);
    }
  return tiles;
}

/** Campionatore di riferimento: Mercator esatto, ricerca di tile per stringa. */
function referenceSampler(tiles: DemTiles, z: number): ElevationSampler {
  const m = new Map<string, Float32Array>();
  for (const [k, v] of tiles) m.set(`${k % 2 ** z}/${Math.floor(k / 2 ** z)}`, v);
  const at = (gx: number, gy: number) => {
    const d = m.get(`${Math.floor(gx / T)}/${Math.floor(gy / T)}`);
    return d ? d[(((gy % T) + T) % T) * T + (((gx % T) + T) % T)] : null;
  };
  return (lng, lat) => {
    const { px, py } = lngLatToPixel(lng, lat, z);
    const fx = px - 0.5;
    const fy = py - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const s00 = at(x0, y0);
    const s10 = at(x0 + 1, y0);
    const s01 = at(x0, y0 + 1);
    const s11 = at(x0 + 1, y0 + 1);
    if (s00 == null || s10 == null || s01 == null || s11 == null) return null;
    return (s00 * (1 - tx) + s10 * tx) * (1 - ty) + (s01 * (1 - tx) + s11 * tx) * ty;
  };
}

describe("panorama veloce", () => {
  const far = synth(9, 32);
  const refSample = referenceSampler(far, 9);

  it("campionatore a tabella = formula esatta", () => {
    const fast = createTileSampler(far, 9);
    for (let i = 0; i < 400; i++) {
      const lng = O.lng + Math.sin(i * 3.1) * 0.25;
      const lat = O.lat + Math.cos(i * 1.7) * 0.2;
      const a = fast(lng, lat);
      const b = refSample(lng, lat);
      expect(a == null).toBe(b == null);
      if (a != null && b != null) expect(Math.abs(a - b)).toBeLessThan(0.01);
    }
  });

  it("raycast: stesso orizzonte e stesse vette del calcolo di riferimento", () => {
    const peaks = Array.from({ length: 60 }, (_, i) => {
      const lng = O.lng + Math.sin(i * 12.9) * 0.2;
      const lat = O.lat + Math.cos(i * 7.3) * 0.15;
      return { id: String(i), name: `P${i}`, lng, lat, ele: Math.round(terrain(lng, lat)) };
    });
    const sample = createTileSampler(far, 9);
    const p = computePanorama(sample, O, peaks, { maxDistanceM: 25_000, stepDeg: 1 })!;
    // Riferimento: implementazione originale (angolo per campione con atan2, destination()).
    const R = 6_371_000;
    const h0 = refSample(O.lng, O.lat)! + 2;
    let maxDiff = 0;
    for (let i = 0; i < 360; i++) {
      let max = -90;
      for (const d of sampleDistances(25_000)) {
        const az = (i * Math.PI) / 180;
        const lng = O.lng + (d * Math.sin(az)) / (111_320 * Math.cos((O.lat * Math.PI) / 180));
        const lat = O.lat + (d * Math.cos(az)) / 111_320;
        const e = refSample(lng, lat);
        if (e != null) max = Math.max(max, (Math.atan2(e - ((d * d) / (2 * R)) * 0.87 - h0, d) * 180) / Math.PI);
      }
      maxDiff = Math.max(maxDiff, Math.abs(max - p.horizon[i]));
    }
    expect(maxDiff).toBeLessThan(0.01);
    expect(p.peaks.length).toBeGreaterThan(0);
    for (const v of p.peaks) expect(Math.abs(v.azimuth - bearingDeg(O.lng, O.lat, v.lng, v.lat))).toBeLessThan(1e-9);
  });

  it("engine: stadi grezzo → fine, vette, cache e annullamento", async () => {
    const near = synth(12, 4);
    let loads = 0;
    const loader = async (_b: unknown, z: number) => {
      loads++;
      return z === 9 ? far : near;
    };
    const out: EngineOut[] = [];
    const e = createPanoramaEngine((m) => out.push(m), loader as never);
    const peaks = [{ id: "a", name: "A", lng: O.lng + 0.05, lat: O.lat + 0.05, ele: 6000 }];
    const waitFine = (id: number) =>
      new Promise<void>((res) => {
        const iv = setInterval(() => {
          if (out.some((m) => m.type === "pano" && m.id === id && m.stage === "fine")) {
            clearInterval(iv);
            res();
          }
        }, 2);
      });
    e.handle({ type: "compute", id: 1, observer: O, maxKm: 30, nearKm: 3 });
    e.handle({ type: "peaks", id: 1, peaks });
    await waitFine(1);
    const stages = out.filter((m): m is Extract<EngineOut, { type: "pano" }> => m.type === "pano").map((m) => m.stage);
    expect(stages[0]).toBe("coarse");
    expect(stages.at(-1)).toBe("fine");
    const fine = out.at(-1) as Extract<EngineOut, { type: "pano" }>;
    expect(fine.pano.horizon.length).toBe(720);
    expect(fine.pano.peaks.map((p) => p.id)).toEqual(["a"]);

    // Stesso punto: dalla cache, nessun nuovo caricamento di tile.
    const before = loads;
    out.length = 0;
    e.handle({ type: "compute", id: 2, observer: { lng: O.lng + 1e-6, lat: O.lat }, maxKm: 30, nearKm: 3 });
    await waitFine(2);
    expect(loads).toBe(before);

    // Annullamento: un compute superato non emette nulla.
    out.length = 0;
    e.handle({ type: "compute", id: 3, observer: { lng: O.lng + 0.01, lat: O.lat }, maxKm: 30, nearKm: 3 });
    e.handle({ type: "cancel" });
    await new Promise((r) => setTimeout(r, 50));
    expect(out.filter((m) => m.id === 3)).toEqual([]);
  });
});
