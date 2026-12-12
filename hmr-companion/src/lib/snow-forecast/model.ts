/**
 * Previsione SPERIMENTALE dell'altezza neve (HS) a 24/48/72 h per una stazione, dal suo storico giornaliero.
 *
 *   HS(d+1) = HS(d) + c * neve_prevista(d+1) - a * HS(d) - b * max(0, Tmedia(d+1) - T0)
 *
 *  - c : frazione della neve fresca che resta nell'HS (assestamento immediato)
 *  - a : assestamento / compattazione giornaliera proporzionale all'HS
 *  - b : fusione "gradi-giorno" (cm per °C sopra T0 = 0 °C)
 * I tre coefficienti si stimano sulla storia della STESSA stazione (minimi quadrati con vincolo >= 0).
 * Funzioni pure (niente rete, niente DB): testabili con serie sintetiche.
 */
export type Driver = { snowfallCm: number; tMeanC: number };
export type DayHs = { day: string; hs: number };

export type ModelParams = { c: number; a: number; b: number };

export const HORIZONS = [1, 2, 3] as const;

const T0 = 0;
const pdd = (t: number) => Math.max(0, t - T0);

export function step(hs: number, d: Driver, p: ModelParams): number {
  return Math.max(0, hs + p.c * Math.max(0, d.snowfallCm) - p.a * hs - p.b * pdd(d.tMeanC));
}

/** Previsione a cascata da `hs0` con i driver dei giorni successivi (uno per orizzonte). */
export function forecastPath(hs0: number, drivers: Driver[], p: ModelParams): number[] {
  const out: number[] = [];
  let hs = hs0;
  for (const d of drivers) {
    hs = step(hs, d, p);
    out.push(hs);
  }
  return out;
}

/** Risolve il sistema normale per le colonne indicate (Gauss con pivot), null se singolare. */
function solve(rows: number[][], y: number[], cols: number[]): number[] | null {
  const n = cols.length;
  const A = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  for (let r = 0; r < rows.length; r++) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) A[i][j] += rows[r][cols[i]] * rows[r][cols[j]];
      A[i][n] += rows[r][cols[i]] * y[r];
    }
  }
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[piv][i])) piv = k;
    if (Math.abs(A[piv][i]) < 1e-9) return null;
    [A[i], A[piv]] = [A[piv], A[i]];
    for (let k = i + 1; k < n; k++) {
      const f = A[k][i] / A[i][i];
      for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = A[i][n];
    for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j];
    x[i] = s / A[i][i];
  }
  return x;
}

/**
 * Stima (c, a, b) sulle coppie di giorni consecutivi. dHS = c*SF - a*HS - b*PDD.
 * Minimi quadrati; se un coefficiente esce negativo si esclude e si rifà il fit sugli altri (vincolo >= 0).
 * Restituisce null se mancano dati (meno di `minPairs` coppie consecutive).
 */
export function fitModel(series: DayHs[], drivers: Map<string, Driver>, minPairs = 20): ModelParams | null {
  const rows: number[][] = [];
  const y: number[] = [];
  for (let i = 1; i < series.length; i++) {
    const prev = series[i - 1];
    const cur = series[i];
    if (dayDiff(prev.day, cur.day) !== 1) continue;
    const d = drivers.get(cur.day);
    if (!d) continue;
    rows.push([Math.max(0, d.snowfallCm), -prev.hs, -pdd(d.tMeanC)]);
    y.push(cur.hs - prev.hs);
  }
  if (rows.length < minPairs) return null;
  let active = [0, 1, 2];
  for (let iter = 0; iter < 3; iter++) {
    const sol = solve(rows, y, active);
    if (!sol) {
      if (active.length === 1) break;
      active = active.slice(0, -1);
      continue;
    }
    const neg = sol.findIndex((v) => v < 0);
    if (neg < 0) {
      const full = [0, 0, 0];
      active.forEach((col, i) => (full[col] = sol[i]));
      return { c: Math.min(1.5, full[0]), a: Math.min(0.3, full[1]), b: Math.min(10, full[2]) };
    }
    active = active.filter((_, i) => i !== neg);
    if (!active.length) break;
  }
  return { c: 0, a: 0, b: 0 };
}

export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

export function addDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export type BacktestResult = {
  /** Origini di previsione usate nel test. */
  origins: number;
  /** MAE (cm) a 24/48/72 h del modello e della persistenza (HS(t+h) = HS(t)). */
  maeModel: [number, number, number];
  maePersistence: [number, number, number];
  /** Il modello batte la persistenza (vedi `beatsPersistence`). */
  beats: boolean;
  params: ModelParams | null;
};

/** Il modello vale solo se, mediato sugli orizzonti, migliora la persistenza di almeno il 5% e non peggiora a 72 h. */
export function beatsPersistence(model: number[], persistence: number[]): boolean {
  const m = model.reduce((s, v) => s + v, 0);
  const p = persistence.reduce((s, v) => s + v, 0);
  return p > 0 && m <= 0.95 * p && model[2] <= persistence[2];
}

/**
 * Backtest cronologico: parametri stimati sul primo `trainFrac` dei giorni, valutati sui successivi
 * (origine = ogni giorno di test con 3 giorni consecutivi seguenti). I driver del test sono quelli osservati/rianalizzati
 * (stima ottimistica: una vera previsione meteo avrebbe più errore).
 */
export function backtest(series: DayHs[], drivers: Map<string, Driver>, trainFrac = 0.6, minOrigins = 10): BacktestResult {
  const empty: BacktestResult = { origins: 0, maeModel: [0, 0, 0], maePersistence: [0, 0, 0], beats: false, params: null };
  if (series.length < 15) return empty;
  const cut = Math.floor(series.length * trainFrac);
  const params = fitModel(series.slice(0, cut), drivers, 12);
  if (!params) return empty;
  const byDay = new Map(series.map((s) => [s.day, s.hs]));
  const errM = [0, 0, 0];
  const errP = [0, 0, 0];
  let n = 0;
  for (let i = cut - 1; i < series.length; i++) {
    const o = series[i];
    const drv: Driver[] = [];
    const truth: number[] = [];
    for (const h of HORIZONS) {
      const d = addDay(o.day, h);
      const dr = drivers.get(d);
      const t = byDay.get(d);
      if (!dr || t == null) break;
      drv.push(dr);
      truth.push(t);
    }
    if (drv.length < 3) continue;
    const path = forecastPath(o.hs, drv, params);
    for (let k = 0; k < 3; k++) {
      errM[k] += Math.abs(path[k] - truth[k]);
      errP[k] += Math.abs(o.hs - truth[k]);
    }
    n++;
  }
  if (n < minOrigins) return { ...empty, origins: n, params };
  const mm = errM.map((e) => Math.round((e / n) * 10) / 10) as [number, number, number];
  const mp = errP.map((e) => Math.round((e / n) * 10) / 10) as [number, number, number];
  return { origins: n, maeModel: mm, maePersistence: mp, beats: beatsPersistence(mm, mp), params };
}
