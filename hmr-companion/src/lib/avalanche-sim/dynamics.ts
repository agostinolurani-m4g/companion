/**
 * Dinamica 1-D lungo un profilo (s, z): PCM / Voellmy-Salm a massa puntiforme e modello statistico alpha-beta.
 *
 * Riferimenti (le equazioni PCM e alpha-beta sono scritte da memoria e non confrontate con i testi
 * originali; i parametri d'attrito invece vengono dal manuale RAMMS, vedi sotto):
 *  - PCM: Perla, Cheng & McClung (1980), J. Glaciol. 26(94). Per tratto di lunghezza L e angolo θ:
 *    v_fine² = a·(M/D)·(1 - e^(-2L/(M/D))) + v_inizio²·e^(-2L/(M/D)),  a = g(sinθ - μ cosθ);
 *    cambio di pendenza in calo: v_inizio,succ = v_fine·cos(θ_i - θ_succ).
 *  - Voellmy-Salm: stessa equazione con M/D = ξ·h/g (ξ in m/s², h altezza di flusso).
 *  - alpha-beta: Lied & Bakkehøi (1980); Norvegia α = 0.96·β - 1.4°, SD 2.3° (coefficienti per le Alpi non verificati).
 */

const G = 9.81;
const DEG = Math.PI / 180;

export type Profile = { s: ArrayLike<number>; z: ArrayLike<number> };

export type DynamicsResult = {
  /** Velocità (m/s) in ogni punto del profilo, 0 dopo l'arresto. */
  v: Float32Array;
  vMax: number;
  /** Distanza orizzontale di arresto dall'inizio del profilo (m); = lunghezza del profilo se non si ferma. */
  runoutS: number;
  stopped: boolean;
  /** Pressione d'impatto ρ·v² (kPa) in ogni punto. */
  pressureKPa: Float32Array;
};

export type SizeClass = 1 | 2 | 3 | 4;
export type DynamicsParamSet = {
  /** Attrito secco μ (-). */
  mu: number;
  /** Turbolenza ξ (m/s²) di Voellmy-Salm. */
  xi: number;
  /** Altezza di flusso h (m). */
  h: number;
  /** Rapporto massa/resistenza M/D del PCM (m). */
  md: number;
  /** Densità del flusso (kg/m³). */
  rho: number;
};

/**
 * Attrito di Voellmy (μ, ξ) per classe di dimensione EAWS, dalla tabella dei parametri d'attrito del
 * manuale RAMMS::AVALANCHE 1.4 (WSL/SLF, appendice "Friction Parameters"): periodo di ritorno 10 anni,
 * quota sopra 1500 m. VERIFICATO sul manuale.
 *   EAWS 1-2 → "Tiny" (< 5000 m³), 3 → "Small" (5-25 000 m³), 4 → "Large" (> 60 000 m³).
 * In terreno incanalato RAMMS AUMENTA μ e riduce ξ (più attrito sulle sponde), non il contrario.
 * L'altezza di flusso h è un'ASSUNZIONE nostra (RAMMS la calcola, qui serve al modello a massa
 * puntiforme): M/D = ξ·h/g.
 */
const RAMMS_10Y_ABOVE_1500: Record<SizeClass, { open: [number, number]; channelled: [number, number]; h: number }> = {
  1: { open: [0.29, 1500], channelled: [0.34, 1250], h: 0.3 },
  2: { open: [0.29, 1500], channelled: [0.34, 1250], h: 0.6 },
  3: { open: [0.26, 2000], channelled: [0.31, 1500], h: 1.2 },
  4: { open: [0.18, 3000], channelled: [0.235, 2000], h: 2.5 },
};

const G_ACC = 9.81;
function paramSet(size: SizeClass, channelled: boolean): DynamicsParamSet {
  const r = RAMMS_10Y_ABOVE_1500[size];
  const [mu, xi] = channelled ? r.channelled : r.open;
  // In canale il flusso si approfondisce (×1.5): assunzione nostra.
  const h = channelled ? r.h * 1.5 : r.h;
  return { mu, xi, h, md: (xi * h) / G_ACC, rho: 300 };
}

export const DYNAMICS_PARAMS: Record<SizeClass, DynamicsParamSet> = {
  1: paramSet(1, false),
  2: paramSet(2, false),
  3: paramSet(3, false),
  4: paramSet(4, false),
};

/** Parametri per classe, su pendio aperto o in terreno incanalato. */
export function paramsFor(size: SizeClass, channelled = false): DynamicsParamSet {
  return paramSet(size, channelled);
}

type Seg = { ds: number; L: number; theta: number };

function segments(p: Profile): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < p.s.length; i++) {
    const ds = p.s[i + 1] - p.s[i];
    const dz = p.z[i + 1] - p.z[i];
    out.push({ ds, L: Math.hypot(ds, dz), theta: Math.atan2(-dz, ds) });
  }
  return out;
}

function integrate(p: Profile, mu: number, md: number, rho: number, v0: number): DynamicsResult {
  const n = p.s.length;
  const v = new Float32Array(n);
  const press = new Float32Array(n);
  const base: DynamicsResult = { v, vMax: 0, runoutS: n ? p.s[n - 1] : 0, stopped: false, pressureKPa: press };
  if (n < 2 || !(md > 0)) return base;
  const segs = segments(p);
  let v2 = Math.max(0, v0) ** 2;
  v[0] = Math.sqrt(v2);
  let vMax = v[0];
  let prevTheta = segs[0].theta;
  for (let i = 0; i < segs.length; i++) {
    const { ds, L, theta } = segs[i];
    if (!(L > 0)) {
      v[i + 1] = Math.sqrt(v2);
      continue;
    }
    // quantità di moto: solo se la pendenza cala tra un tratto e il successivo
    if (i > 0 && prevTheta > theta) v2 *= Math.cos(prevTheta - theta) ** 2;
    prevTheta = theta;
    const a = G * (Math.sin(theta) - mu * Math.cos(theta));
    const aK = a * md;
    if (a < 0 || (a === 0 && v2 === 0)) {
      // decelerazione: distanza d'arresto analitica x = (K/2)·ln(1 + v0²/(-aK))
      const x = a === 0 ? 0 : (md / 2) * Math.log(1 + v2 / -aK);
      if (x < L) {
        base.stopped = true;
        base.runoutS = p.s[i] + ds * (x / L);
        // il punto a distanza x ha v = 0: i punti successivi restano 0
        base.vMax = vMax;
        for (let j = 0; j < n; j++) press[j] = (rho * v[j] * v[j]) / 1000;
        return base;
      }
    }
    const E = Math.exp((-2 * L) / md);
    v2 = Math.max(0, aK * (1 - E) + v2 * E);
    v[i + 1] = Math.sqrt(v2);
    if (v[i + 1] > vMax) vMax = v[i + 1];
  }
  base.vMax = vMax;
  for (let j = 0; j < n; j++) press[j] = (rho * v[j] * v[j]) / 1000;
  return base;
}

/** PCM (Perla-Cheng-McClung 1980) lungo il profilo. */
export function runPCM(p: Profile, params: { mu: number; md: number; rho?: number; v0?: number }): DynamicsResult {
  return integrate(p, params.mu, params.md, params.rho ?? 300, params.v0 ?? 0);
}

/** Voellmy-Salm a massa puntiforme: PCM con M/D = ξ·h/g. */
export function runVoellmy(p: Profile, params: { mu: number; xi: number; h: number; rho?: number; v0?: number }): DynamicsResult {
  return integrate(p, params.mu, (params.xi * params.h) / G, params.rho ?? 300, params.v0 ?? 0);
}

/** Quota del profilo a distanza s (interpolazione lineare, clampata agli estremi). */
function zAt(p: Profile, s: number): number {
  const n = p.s.length;
  if (s <= p.s[0]) return p.z[0];
  if (s >= p.s[n - 1]) return p.z[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (p.s[m] <= s) lo = m;
    else hi = m;
  }
  const t = (s - p.s[lo]) / (p.s[hi] - p.s[lo]);
  return p.z[lo] + t * (p.z[hi] - p.z[lo]);
}

/** Angolo di corsa (alpha, gradi) dall'inizio del profilo alla distanza s. */
export function travelAngle(p: Profile, s: number): number {
  const d = s - p.s[0];
  if (!(d > 0)) return 0;
  return Math.atan((p.z[0] - zAt(p, s)) / d) / DEG;
}

/** Coefficienti alpha = c1·β - c0 e SD (gradi). Norvegia: Lied & Bakkehøi 1980. Alpi: non verificati, passare i propri. */
export const ALPHA_BETA_NORWAY = { c1: 0.96, c0: 1.4, sd: 2.3 };

export type AlphaBetaOptions = {
  /** Pendenza locale (°) alla quale si pone il punto β (default 10). */
  betaSlopeDeg?: number;
  /** Finestra (m) per misurare la pendenza locale (default 40). */
  windowM?: number;
  c1?: number;
  c0?: number;
  sd?: number;
};

export type AlphaBetaResult = {
  betaDeg: number | null;
  betaS: number | null;
  alphaDeg: number | null;
  runoutS: number | null;
  runoutSMinus1SD: number | null;
};

/** Primo s > sFrom in cui il profilo sta sopra (o sulla) retta che parte dall'inizio con angolo alphaDeg; fine profilo se mai. */
function lineIntersection(p: Profile, alphaDeg: number, sFrom: number): number {
  const n = p.s.length;
  const s0 = p.s[0];
  const z0 = p.z[0];
  const t = Math.tan(alphaDeg * DEG);
  const diff = (i: number) => p.z[i] - (z0 - (p.s[i] - s0) * t);
  for (let i = 0; i + 1 < n; i++) {
    if (p.s[i + 1] <= sFrom) continue;
    const d0 = diff(i);
    const d1 = diff(i + 1);
    if (d1 >= 0 && d0 < 0) {
      const r = d0 / (d0 - d1);
      return p.s[i] + r * (p.s[i + 1] - p.s[i]);
    }
    if (d0 >= 0 && p.s[i] >= sFrom) return p.s[i];
  }
  return p.s[n - 1];
}

/** Modello statistico alpha-beta: punto β, angolo α previsto e distanza di arresto (α e α - 1 SD). */
export function alphaBeta(p: Profile, opts: AlphaBetaOptions = {}): AlphaBetaResult {
  const none: AlphaBetaResult = { betaDeg: null, betaS: null, alphaDeg: null, runoutS: null, runoutSMinus1SD: null };
  const n = p.s.length;
  if (n < 2) return none;
  const win = opts.windowM ?? 40;
  const limit = Math.tan((opts.betaSlopeDeg ?? 10) * DEG);
  const c1 = opts.c1 ?? ALPHA_BETA_NORWAY.c1;
  const c0 = opts.c0 ?? ALPHA_BETA_NORWAY.c0;
  const sd = opts.sd ?? ALPHA_BETA_NORWAY.sd;
  const s0 = p.s[0];
  const sEnd = p.s[n - 1];
  if (sEnd - s0 < win) return none;
  const step = Math.max(1, win / 8);
  let seenSteep = false;
  let betaS: number | null = null;
  for (let s = s0 + win / 2; s <= sEnd - win / 2 + 1e-9; s += step) {
    const slope = (zAt(p, s - win / 2) - zAt(p, s + win / 2)) / win;
    if (slope > limit) seenSteep = true;
    else if (seenSteep) {
      // affina all'interno dell'ultimo passo per bisezione
      let lo = s - step;
      let hi = s;
      for (let k = 0; k < 30; k++) {
        const m = (lo + hi) / 2;
        const sl = (zAt(p, m - win / 2) - zAt(p, m + win / 2)) / win;
        if (sl > limit) lo = m;
        else hi = m;
      }
      betaS = hi;
      break;
    }
  }
  if (betaS == null || !(betaS > s0)) return none;
  const betaDeg = travelAngle(p, betaS);
  const alphaDeg = c1 * betaDeg - c0;
  return {
    betaDeg,
    betaS,
    alphaDeg,
    runoutS: lineIntersection(p, alphaDeg, betaS) ,
    runoutSMinus1SD: lineIntersection(p, alphaDeg - sd, betaS),
  };
}
