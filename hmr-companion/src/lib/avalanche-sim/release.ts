/**
 * Zone di distacco potenziali (PRA) per valanghe a lastroni, con logica fuzzy sul DEM:
 * ispirato a Veitinger, Purves & Sovilla 2016 (NHESS 16, 2085-2101) e a Bühler et al. 2013/2018
 * (NHESS 18, 3235-3251): pendenza + rugosità -> appartenenza 0..1 -> soglia -> segmentazione
 * per componenti connesse, divise per esposizione, con area minima.
 *
 * LIMITI (da dichiarare agli utenti): nessun indice di riparo dal vento (accumulo da vento
 * non modellato) e nessuna maschera di foresta/copertura (non abbiamo i dati). In bosco fitto
 * il modello sovrastima i distacchi; l'accumulo sottovento non è visto. È un indicatore di
 * TERRENO potenzialmente valanghivo, non una previsione di pericolo.
 */
import type { ElevGrid } from "./grid";
import { ruggedness, slopeAspect, smooth } from "./terrain";

/**
 * Parametri numerici. NOTA: non avevo accesso al testo dei paper durante la scrittura; i valori
 * qui sotto vengono dalla memoria della letteratura e sono segnati VERIFICATO / NON VERIFICATO.
 * Vanno controllati prima di presentarli come "parametri della letteratura".
 */
export const RELEASE_PARAMS = {
  /**
   * Pendenza: campana di Cauchy mu = 1/(1+((x-c)/a)^(2b)) con a = 11, b = 4, c = 43 gradi.
   * VERIFICATO sul codice di AutoATES v2.0 (PRA_AutoATES-v2.0.py, Toft et al. 2024, NHESS 24, 1779),
   * che riprende Veitinger et al. 2016. Con la soglia sotto dà distacchi fra circa 28 e 58 gradi.
   */
  slopeCenter: 43,
  slopeWidthLow: 11,
  slopeWidthHigh: 11,
  slopeB: 4,
  /**
   * Rugosità (VRM): campana a un solo lato, mu = 1/(1+(r/a)^(2b)); a = valore con mu = 0.5.
   * ASSUNZIONE NOSTRA (non in AutoATES, che al suo posto usa riparo dal vento e bosco, dati che
   * non abbiamo): serve a togliere le fasce rocciose rotte dove un lastrone non si forma.
   */
  roughnessHalf: 0.1,
  roughnessB: 2,
  /** Finestra della rugosità in metri (~ 20 m). NON VERIFICATO (assunzione). */
  roughnessWindowM: 20,
  /** Lisciaggio del DEM (sigma, m) prima di pendenza/rugosità: la letteratura lavora a 5-10 m. */
  smoothSigmaM: 5,
  // Operatore fuzzy di AutoATES v2.0 (VERIFICATO sul codice): m = minimo delle appartenenze,
  // PRA = m(1-m) + m * media delle appartenenze.
  /** Soglia sul valore PRA per essere cella di distacco: 0.15, default di AutoATES v2.0 (VERIFICATO). */
  threshold: 0.15,
  /**
   * Differenza massima di esposizione tra celle vicine della stessa zona (gradi): evita che una
   * zona avvolga una dorsale o mischi versanti opposti. 45 = un ottante (N, NE, E...) come le
   * classi di esposizione dei bollettini; con collegamento a catena un versante curvo resta unito.
   * Assunzione nostra, non dai paper.
   */
  maxAspectDiff: 45,
  /** Area minima (m2). 300 m2 (~15×20 m) evita di perdere canali e fazzoletti ripidi. */
  minAreaM2: 300,
};

export type ReleaseOptions = Partial<typeof RELEASE_PARAMS>;

export type ReleaseZone = {
  /** 1-based; 0 nel raster delle etichette = non distacco. */
  id: number;
  cells: number;
  /** Area planimetrica (m2). */
  areaM2: number;
  meanSlope: number;
  maxSlope: number;
  /** Media circolare dell'azimut di discesa (gradi). */
  meanAspect: number;
  eleMin: number;
  eleMax: number;
  eleMean: number;
  /** Appartenenza fuzzy media 0..1. */
  membership: number;
  /** Cella rappresentativa (max appartenenza, a parità la quota più alta). */
  col: number;
  row: number;
};

export type ReleaseResult = {
  membership: Float32Array;
  labels: Int32Array;
  zones: ReleaseZone[];
};

const DEG = 180 / Math.PI;

function bell(x: number, c: number, a: number, b: number): number {
  return 1 / (1 + Math.pow(Math.abs((x - c) / a), 2 * b));
}

export function findReleaseAreas(g: ElevGrid, opts: ReleaseOptions = {}): ReleaseResult {
  const P = { ...RELEASE_PARAMS, ...opts };
  const { w, h, cell } = g;
  const n = w * h;
  const membership = new Float32Array(n);
  const labels = new Int32Array(n);
  const zones: ReleaseZone[] = [];

  const gs = smooth(g, P.smoothSigmaM / cell);
  const { slope, aspect } = slopeAspect(gs);
  const win = 2 * Math.max(1, Math.round(P.roughnessWindowM / cell / 2)) + 1;
  const rug = ruggedness(gs, win);

  for (let i = 0; i < n; i++) {
    const s = slope[i], r = rug[i];
    if (s !== s || r !== r || aspect[i] !== aspect[i]) continue;
    const a = s < P.slopeCenter ? P.slopeWidthLow : P.slopeWidthHigh;
    const mSlope = bell(s, P.slopeCenter, a, P.slopeB);
    const mRough = 1 / (1 + Math.pow(r / P.roughnessHalf, 2 * P.roughnessB));
    const mMin = Math.min(mSlope, mRough);
    membership[i] = mMin * (1 - mMin) + (mMin * (mSlope + mRough)) / 2;
  }

  // segmentazione: componenti 8-connesse con vincolo sull'esposizione, senza ricorsione
  const visited = new Uint8Array(n);
  const stack = new Int32Array(n);
  const comp = new Int32Array(n);
  const cellArea = cell * cell;
  const NB = [-1, 0, 1, -1, 1, -1, 0, 1];
  const NR = [-1, -1, -1, 0, 0, 1, 1, 1];
  for (let start = 0; start < n; start++) {
    if (visited[start] || membership[start] < P.threshold) continue;
    let sp = 0, cn = 0;
    stack[sp++] = start;
    visited[start] = 1;
    while (sp > 0) {
      const i = stack[--sp];
      comp[cn++] = i;
      const r = (i / w) | 0, c = i - r * w;
      const ai = aspect[i];
      for (let k = 0; k < 8; k++) {
        const cc = c + NB[k], rr = r + NR[k];
        if (cc < 0 || rr < 0 || cc >= w || rr >= h) continue;
        const j = rr * w + cc;
        if (visited[j] || membership[j] < P.threshold) continue;
        let d = Math.abs(aspect[j] - ai);
        if (d > 180) d = 360 - d;
        if (d >= P.maxAspectDiff) continue;
        visited[j] = 1;
        stack[sp++] = j;
      }
    }
    if (cn * cellArea < P.minAreaM2) continue;
    const id = zones.length + 1;
    let sumS = 0, maxS = 0, sumM = 0, sumE = 0, sx = 0, sy = 0;
    let eMin = Infinity, eMax = -Infinity, best = comp[0];
    for (let q = 0; q < cn; q++) {
      const i = comp[q];
      labels[i] = id;
      const s = slope[i], e = g.z[i], m = membership[i];
      sumS += s;
      if (s > maxS) maxS = s;
      sumM += m;
      sumE += e;
      if (e < eMin) eMin = e;
      if (e > eMax) eMax = e;
      const a = aspect[i] / DEG;
      sx += Math.sin(a);
      sy += Math.cos(a);
      if (m > membership[best] || (m === membership[best] && e > g.z[best])) best = i;
    }
    zones.push({
      id,
      cells: cn,
      areaM2: cn * cellArea,
      meanSlope: sumS / cn,
      maxSlope: maxS,
      meanAspect: (Math.atan2(sx, sy) * DEG + 360) % 360,
      eleMin: eMin,
      eleMax: eMax,
      eleMean: sumE / cn,
      membership: sumM / cn,
      col: best % w,
      row: (best / w) | 0,
    });
  }
  return { membership, labels, zones };
}
