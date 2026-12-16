/**
 * Derivate raster di una ElevGrid per il modello valanghivo: pendenza/esposizione (Horn),
 * curvature (Zevenbergen & Thorne 1987), TPI, rugosità vettoriale (Sappington et al. 2007)
 * e lisciaggio gaussiano.
 *
 * Tutti i raster sono Float32Array w*h con le stesse convenzioni di ElevGrid (riga 0 = nord,
 * colonna 0 = ovest). NaN dove non calcolabile: nodata nel kernel o bordo della griglia.
 */
import type { ElevGrid } from "./grid";
import { aspectDeg, hornGradient, slopeDeg } from "../slope/horn";

const DEG = 180 / Math.PI;

/** Pendenza (gradi) ed esposizione (azimut di discesa, 0=N 90=E) con Horn 3x3. */
export function slopeAspect(g: ElevGrid): { slope: Float32Array; aspect: Float32Array } {
  const { w, h, z, cell } = g;
  const slope = new Float32Array(w * h).fill(Number.NaN);
  const aspect = new Float32Array(w * h).fill(Number.NaN);
  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      if (z[i] !== z[i]) continue;
      const a = z[i - w - 1], b = z[i - w], cc = z[i - w + 1];
      const d = z[i - 1], f = z[i + 1];
      const gg = z[i + w - 1], hh = z[i + w], ii = z[i + w + 1];
      if (a !== a || b !== b || cc !== cc || d !== d || f !== f || gg !== gg || hh !== hh || ii !== ii) continue;
      const { dzdx, dzdy } = hornGradient(a, b, cc, d, f, gg, hh, ii, cell);
      slope[i] = slopeDeg(dzdx, dzdy);
      // su piano orizzontale l'esposizione non è definita
      if (dzdx * dzdx + dzdy * dzdy > 1e-12) aspect[i] = aspectDeg(dzdx, dzdy);
    }
  }
  return { slope, aspect };
}

/**
 * Curvature di Zevenbergen & Thorne (1987) su 3x3, in 1/m (= 2 * derivata seconda).
 * Convenzione di segno (la stessa ovunque nel modulo):
 *  - plan    > 0 convessa trasversalmente (dorsale/sperone, il flusso diverge),
 *            < 0 concava (canale/canalone, il flusso converge);
 *  - profile > 0 convessa lungo la discesa (rollio, la pendenza aumenta a valle),
 *            < 0 concava (cambio di pendenza, la pendenza diminuisce).
 * Piano o cella senza pendenza: 0.
 */
export function curvatures(g: ElevGrid): { plan: Float32Array; profile: Float32Array } {
  const { w, h, z, cell: L } = g;
  const plan = new Float32Array(w * h).fill(Number.NaN);
  const profile = new Float32Array(w * h).fill(Number.NaN);
  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      const z1 = z[i - w - 1], z2 = z[i - w], z3 = z[i - w + 1]; // NW, N, NE
      const z4 = z[i - 1], z5 = z[i], z6 = z[i + 1]; // W, C, E
      const z7 = z[i + w - 1], z8 = z[i + w], z9 = z[i + w + 1]; // SW, S, SE
      if (z1 !== z1 || z2 !== z2 || z3 !== z3 || z4 !== z4 || z5 !== z5 || z6 !== z6 || z7 !== z7 || z8 !== z8 || z9 !== z9) continue;
      const D = ((z4 + z6) / 2 - z5) / (L * L);
      const E = ((z2 + z8) / 2 - z5) / (L * L);
      const F = (z3 + z7 - z1 - z9) / (4 * L * L);
      const G = (z6 - z4) / (2 * L); // dz/dx verso est
      const H = (z2 - z8) / (2 * L); // dz/dy verso nord
      const q = G * G + H * H;
      if (q < 1e-10) {
        plan[i] = 0;
        profile[i] = 0;
        continue;
      }
      // profile = formula di Z&T; plan = formula di Z&T con segno invertito (convesso = positivo)
      profile[i] = (-2 * (D * G * G + E * H * H + F * G * H)) / q;
      plan[i] = (-2 * (D * H * H + E * G * G - F * G * H)) / q;
    }
  }
  return { plan, profile };
}

/** Integral image (w+1)*(h+1) di una funzione per cella; i valori non validi contano 0. */
function integral(w: number, h: number, val: (i: number) => number): Float64Array {
  const W = w + 1;
  const s = new Float64Array(W * (h + 1));
  for (let r = 0; r < h; r++) {
    let row = 0;
    for (let c = 0; c < w; c++) {
      row += val(r * w + c);
      s[(r + 1) * W + c + 1] = s[r * W + c + 1] + row;
    }
  }
  return s;
}

function boxSum(s: Float64Array, W: number, c0: number, r0: number, c1: number, r1: number): number {
  // somma sul rettangolo [c0,c1] x [r0,r1] inclusi
  return s[(r1 + 1) * W + c1 + 1] - s[r0 * W + c1 + 1] - s[(r1 + 1) * W + c0] + s[r0 * W + c0];
}

/**
 * Topographic Position Index: quota della cella meno media delle quote vicine entro `radiusM`.
 * Implementazione: integral image su finestra QUADRATA di semilato round(radiusM/cell) celle
 * (O(n), indipendente dal raggio), cella centrale esclusa, NaN ignorati (media sui validi),
 * finestra tagliata al bordo della griglia. Negativo = conca/canalone, positivo = dorsale.
 */
export function tpi(g: ElevGrid, radiusM: number): Float32Array {
  const { w, h, z, cell } = g;
  const out = new Float32Array(w * h).fill(Number.NaN);
  const k = Math.max(1, Math.round(radiusM / cell));
  const W = w + 1;
  const sv = integral(w, h, (i) => (z[i] === z[i] ? z[i] : 0));
  const sn = integral(w, h, (i) => (z[i] === z[i] ? 1 : 0));
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const i = r * w + c;
      if (z[i] !== z[i]) continue;
      const c0 = Math.max(0, c - k), c1 = Math.min(w - 1, c + k);
      const r0 = Math.max(0, r - k), r1 = Math.min(h - 1, r + k);
      const n = boxSum(sn, W, c0, r0, c1, r1) - 1;
      if (n <= 0) continue;
      const sum = boxSum(sv, W, c0, r0, c1, r1) - z[i];
      out[i] = z[i] - sum / n;
    }
  }
  return out;
}

/**
 * Vector Ruggedness Measure (Sappington et al. 2007): 1 - |somma dei versori normali| / n
 * sulla finestra windowCells x windowCells (dispari, min 3). 0 = piano liscio, cresce con
 * l'irregolarità (terreno ondulato/roccioso). NaN se la finestra esce dalla griglia o
 * contiene celle senza pendenza calcolabile.
 */
export function ruggedness(g: ElevGrid, windowCells = 3): Float32Array {
  const { w, h } = g;
  const out = new Float32Array(w * h).fill(Number.NaN);
  const half = Math.max(1, Math.floor(windowCells / 2));
  const { slope, aspect } = slopeAspect(g);
  const W = w + 1;
  // versore normale: (sin s sin a, sin s cos a, cos s) con a = azimut di discesa
  const nx = new Float64Array(w * h), ny = new Float64Array(w * h), nz = new Float64Array(w * h);
  const ok = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (slope[i] !== slope[i]) continue;
    const s = slope[i] / DEG;
    // aspetto indefinito (piano): normale verticale
    const a = aspect[i] === aspect[i] ? aspect[i] / DEG : 0;
    const ss = aspect[i] === aspect[i] ? Math.sin(s) : 0;
    nx[i] = ss * Math.sin(a);
    ny[i] = ss * Math.cos(a);
    nz[i] = Math.cos(s);
    ok[i] = 1;
  }
  const sx = integral(w, h, (i) => nx[i]);
  const sy = integral(w, h, (i) => ny[i]);
  const sz = integral(w, h, (i) => nz[i]);
  const sk = integral(w, h, (i) => ok[i]);
  const total = (2 * half + 1) ** 2;
  for (let r = half; r < h - half; r++) {
    for (let c = half; c < w - half; c++) {
      const c0 = c - half, c1 = c + half, r0 = r - half, r1 = r + half;
      if (boxSum(sk, W, c0, r0, c1, r1) < total - 0.5) continue;
      const mag = Math.hypot(boxSum(sx, W, c0, r0, c1, r1), boxSum(sy, W, c0, r0, c1, r1), boxSum(sz, W, c0, r0, c1, r1));
      out[r * w + c] = Math.max(0, 1 - mag / total);
    }
  }
  return out;
}

/**
 * Lisciaggio gaussiano separabile (sigma in celle), consapevole dei NaN: la media è pesata sui
 * soli vicini validi e le celle NaN restano NaN. Serve perché a 3 m la pendenza grezza
 * sovrastima il micro-rilievo; la letteratura sui distacchi lavora a 5-10 m.
 */
export function smooth(g: ElevGrid, sigmaCells: number): ElevGrid {
  if (!(sigmaCells > 0.05)) return g;
  const { w, h, z } = g;
  const R = Math.max(1, Math.ceil(3 * sigmaCells));
  const ker = new Float64Array(2 * R + 1);
  for (let d = -R; d <= R; d++) ker[d + R] = Math.exp(-(d * d) / (2 * sigmaCells * sigmaCells));
  const tmpV = new Float64Array(w * h), tmpW = new Float64Array(w * h);
  // passata orizzontale: somme pesate di valore e di peso
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      let sv = 0, sw = 0;
      for (let d = -R; d <= R; d++) {
        const cc = c + d;
        if (cc < 0 || cc >= w) continue;
        const v = z[r * w + cc];
        if (v !== v) continue;
        sv += ker[d + R] * v;
        sw += ker[d + R];
      }
      tmpV[r * w + c] = sv;
      tmpW[r * w + c] = sw;
    }
  }
  const out = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const i = r * w + c;
      if (z[i] !== z[i]) {
        out[i] = Number.NaN;
        continue;
      }
      let sv = 0, sw = 0;
      for (let d = -R; d <= R; d++) {
        const rr = r + d;
        if (rr < 0 || rr >= h) continue;
        sv += ker[d + R] * tmpV[rr * w + c];
        sw += ker[d + R] * tmpW[rr * w + c];
      }
      out[i] = sw > 0 ? sv / sw : Number.NaN;
    }
  }
  return { ...g, z: out };
}
