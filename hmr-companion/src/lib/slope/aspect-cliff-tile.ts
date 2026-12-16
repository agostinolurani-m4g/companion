/**
 * Render client-side di tile DEM per:
 * 1) Esposizione dei versanti (Aspect, 8 settori cardinali, mascherando < 15°).
 * 2) Dirupi e salti di roccia (pendenza >= 50° / >= 60°).
 * Funzioni pure su TypedArray, testabili in Node senza DOM.
 */
import { aspectDeg, hornGradient, metersPerPixel, slopeDeg } from "@/lib/slope/horn";

export const ASPECT_SECTORS = [
  { id: "N", label: "N (freddo/ombra)", color: "#2563eb", rgba: [37, 99, 235, 165] as const },
  { id: "NE", label: "NE", color: "#0284c7", rgba: [2, 132, 199, 155] as const },
  { id: "E", label: "E (sole mattino)", color: "#0d9488", rgba: [13, 148, 136, 150] as const },
  { id: "SE", label: "SE", color: "#84cc16", rgba: [132, 204, 22, 150] as const },
  { id: "S", label: "S (sole pieno)", color: "#eab308", rgba: [234, 179, 8, 165] as const },
  { id: "SW", label: "SO (caldo pomer.)", color: "#f97316", rgba: [249, 115, 22, 165] as const },
  { id: "W", label: "O", color: "#ef4444", rgba: [239, 68, 68, 155] as const },
  { id: "NW", label: "NO", color: "#7c3aed", rgba: [124, 58, 237, 160] as const },
] as const;

export const CLIFF_LEGEND = [
  { label: "50–60° parete / salto", color: "#be123c" },
  { label: "> 60° dirupo verticale", color: "#4c0519" },
] as const;

/** Indice 0..7 (N=0, NE=1, E=2, SE=3, S=4, SW=5, W=6, NW=7). */
export function aspectSectorIndex(deg: number): number {
  const norm = ((deg % 360) + 360) % 360;
  return Math.floor((norm + 22.5) / 45) % 8;
}

/**
 * Renderizza un tile RGBA di esposizione da una finestra DEM `(size + 2*k)^2`.
 * I pixel con pendenza < `minSlopeDeg` restano trasparenti (pianura / cresta piatta).
 */
export function renderAspectTile(
  win: Float32Array,
  z: number,
  y: number,
  size = 512,
  k = 1,
  minSlopeDeg = 15,
): { rgba: Uint8ClampedArray; any: boolean } {
  const W = size + 2 * k;
  const kW = k * W;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const n = size * 2 ** z;
  let any = false;

  for (let r = 0; r < size; r++) {
    const py = y * size + r + 0.5;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) * 180) / Math.PI;
    const s = metersPerPixel(lat, z, size) * k;
    const o = (r + k) * W + k;
    for (let c = 0; c < size; c++) {
      const i = o + c;
      const { dzdx, dzdy } = hornGradient(
        win[i - kW - k], win[i - kW], win[i - kW + k],
        win[i - k], win[i + k],
        win[i + kW - k], win[i + kW], win[i + kW + k],
        s,
      );
      const slope = slopeDeg(dzdx, dzdy);
      if (!(slope >= minSlopeDeg)) continue;
      const asp = aspectDeg(dzdx, dzdy);
      if (!Number.isFinite(asp)) continue;
      const col = ASPECT_SECTORS[aspectSectorIndex(asp)].rgba;
      const p = (r * size + c) * 4;
      rgba[p] = col[0];
      rgba[p + 1] = col[1];
      rgba[p + 2] = col[2];
      rgba[p + 3] = col[3];
      any = true;
    }
  }
  return { rgba, any };
}

/**
 * Renderizza un tile RGBA di dirupi/pareti rocciose (`slope >= 50°`, intensificato `>= 60°`).
 */
export function renderCliffsTile(
  win: Float32Array,
  z: number,
  y: number,
  size = 512,
  k = 1,
  minCliffDeg = 50,
): { rgba: Uint8ClampedArray; any: boolean } {
  const W = size + 2 * k;
  const kW = k * W;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const n = size * 2 ** z;
  let any = false;

  for (let r = 0; r < size; r++) {
    const py = y * size + r + 0.5;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) * 180) / Math.PI;
    const s = metersPerPixel(lat, z, size) * k;
    const o = (r + k) * W + k;
    for (let c = 0; c < size; c++) {
      const i = o + c;
      const { dzdx, dzdy } = hornGradient(
        win[i - kW - k], win[i - kW], win[i - kW + k],
        win[i - k], win[i + k],
        win[i + kW - k], win[i + kW], win[i + kW + k],
        s,
      );
      const slope = slopeDeg(dzdx, dzdy);
      if (!(slope >= minCliffDeg)) continue;
      const p = (r * size + c) * 4;
      if (slope >= 60) {
        rgba[p] = 76;
        rgba[p + 1] = 5;
        rgba[p + 2] = 25;
        rgba[p + 3] = 225;
      } else {
        rgba[p] = 190;
        rgba[p + 1] = 18;
        rgba[p + 2] = 60;
        rgba[p + 3] = 190;
      }
      any = true;
    }
  }
  return { rgba, any };
}
