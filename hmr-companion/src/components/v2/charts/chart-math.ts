/**
 * Funzioni pure per i grafici SVG: scale, tick "belli", costruzione dei path.
 * Nessuna dipendenza da React: testate a parte.
 */

export function linearScale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  if (span === 0) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

/** Passo "tondo" (1, 2, 5 × 10^n) per coprire `range` in circa `count` intervalli. */
export function niceStep(range: number, count: number): number {
  if (!(range > 0) || count < 1) return 1;
  const raw = range / count;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  const m = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return m * pow;
}

/** Dominio allargato a tick tondi, e i tick stessi. */
export function niceTicks(min: number, max: number, count = 4): { min: number; max: number; ticks: number[] } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, ticks: [0, 1] };
  if (min === max) {
    const pad = Math.abs(min) > 1 ? Math.abs(min) * 0.1 : 1;
    min -= pad;
    max += pad;
  }
  const step = niceStep(max - min, count);
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { min: lo, max: hi, ticks };
}

export type XY = { x: number; y: number | null };

const f = (n: number) => (Math.round(n * 10) / 10).toString();

/** Linea spezzata; i valori null interrompono il tratto. */
export function linePath(points: readonly XY[]): string {
  let d = "";
  let pen = false;
  for (const p of points) {
    if (p.y == null || !Number.isFinite(p.y)) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${f(p.x)} ${f(p.y)}`;
    pen = true;
  }
  return d;
}

/** Area tra due serie (stessi x): banda min–max. I punti con un estremo null vengono saltati. */
export function bandPath(xs: readonly number[], lo: readonly (number | null)[], hi: readonly (number | null)[]): string {
  const idx: number[] = [];
  for (let i = 0; i < xs.length; i++) if (lo[i] != null && hi[i] != null) idx.push(i);
  if (idx.length < 2) return "";
  const top = idx.map((i, k) => `${k ? "L" : "M"}${f(xs[i])} ${f(hi[i] as number)}`).join("");
  const bottom = [...idx]
    .reverse()
    .map((i) => `L${f(xs[i])} ${f(lo[i] as number)}`)
    .join("");
  return `${top}${bottom}Z`;
}

/** Indice del valore di `xs` (ordinato) più vicino a `x`. */
export function nearestIndex(xs: readonly number[], x: number): number {
  if (xs.length === 0) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  return Math.abs(xs[lo] - x) <= Math.abs(xs[hi] - x) ? lo : hi;
}

/** Millisecondi da `YYYY-MM-DDTHH:MM` (ora locale del punto, trattata come UTC: serve solo per ordinare/spaziare). */
export function timeMs(time: string): number {
  const t = Date.parse(`${time.length === 16 ? time : time.slice(0, 16)}:00Z`);
  return Number.isFinite(t) ? t : NaN;
}

export type TimeTick = { index: number; label: string; major: boolean };

/** Etichette asse x: ogni `everyH` ore (HH:00), con il giorno alla mezzanotte. */
export function timeTicks(times: readonly string[], everyH = 6): TimeTick[] {
  const out: TimeTick[] = [];
  times.forEach((t, i) => {
    const h = Number(t.slice(11, 13));
    if (!Number.isFinite(h) || h % everyH !== 0 || t.slice(14, 16) !== "00") return;
    out.push({ index: i, label: h === 0 ? dayShort(t.slice(0, 10)) : `${h}`, major: h === 0 });
  });
  return out;
}

const DAY_NAMES = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];

export function dayShort(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return `${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()}`;
}

/** Valori finiti min/max su più serie, `null` se non c'è nulla. */
export function extent(series: readonly (readonly (number | null | undefined)[])[]): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series) {
    for (const v of s) {
      if (typeof v === "number" && Number.isFinite(v)) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
  }
  return lo <= hi ? [lo, hi] : null;
}
