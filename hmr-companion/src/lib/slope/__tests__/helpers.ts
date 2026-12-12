import { HIRES_TILE, HiresDem, lngLatToPx, tileId, type DemLevels } from "@/lib/slope/dem-hires";
import { metersPerPixel } from "@/lib/slope/horn";

export const ORIGIN = { lng: 10.0, lat: 46.5 };

/** Quota in funzione di metri est/nord dall'origine. */
export type ElevFn = (east: number, north: number) => number;

/** Costruisce tile sintetici (zoom → griglia di tile attorno all'origine) da una funzione analitica. */
export function makeLevels(fn: ElevFn, zooms: number[] = [14], radius = 1, skip?: (z: number, tx: number, ty: number) => boolean): DemLevels {
  const levels: DemLevels = new Map();
  for (const z of zooms) {
    const o = lngLatToPx(ORIGIN.lng, ORIGIN.lat, z);
    const mpp = metersPerPixel(ORIGIN.lat, z, HIRES_TILE);
    const tx0 = Math.floor(o.px / HIRES_TILE);
    const ty0 = Math.floor(o.py / HIRES_TILE);
    const m = new Map<number, Float32Array>();
    for (let ty = ty0 - radius; ty <= ty0 + radius; ty++) {
      for (let tx = tx0 - radius; tx <= tx0 + radius; tx++) {
        if (skip?.(z, tx, ty)) continue;
        const d = new Float32Array(HIRES_TILE * HIRES_TILE);
        for (let r = 0; r < HIRES_TILE; r++) {
          for (let c = 0; c < HIRES_TILE; c++) {
            const gx = tx * HIRES_TILE + c + 0.5;
            const gy = ty * HIRES_TILE + r + 0.5;
            d[r * HIRES_TILE + c] = fn((gx - o.px) * mpp, -(gy - o.py) * mpp);
          }
        }
        m.set(tileId(z, tx, ty), d);
      }
    }
    levels.set(z, m);
  }
  return levels;
}

export const demOf = (fn: ElevFn, zooms: number[] = [14], radius = 1, skip?: (z: number, tx: number, ty: number) => boolean) =>
  new HiresDem(makeLevels(fn, zooms, radius, skip));

/** Piano con pendenza `deg` che scende verso l'azimut `az` (° da nord). */
export function plane(deg: number, az: number, base = 2000): ElevFn {
  const g = Math.tan((deg * Math.PI) / 180);
  const s = Math.sin((az * Math.PI) / 180);
  const c = Math.cos((az * Math.PI) / 180);
  return (e, n) => base - g * (e * s + n * c);
}

const M_LAT = 111_320;
/** Traccia rettilinea dall'origine, `lenM` metri verso l'azimut `az`. */
export function line(az: number, lenM: number, from: [number, number] = [0, 0]): [number, number][] {
  const s = Math.sin((az * Math.PI) / 180);
  const c = Math.cos((az * Math.PI) / 180);
  const pt = (d: number): [number, number] => {
    const e = from[0] + s * d;
    const n = from[1] + c * d;
    return [ORIGIN.lng + e / (M_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180)), ORIGIN.lat + n / M_LAT];
  };
  return [pt(0), pt(lenM / 2), pt(lenM)];
}
