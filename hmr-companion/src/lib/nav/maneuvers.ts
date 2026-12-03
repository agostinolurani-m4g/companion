import { angleDiff, bearingDeg, formatDistM, haversineM, spokenDistM, type LngLat } from "./geo";
import { pointAt, type NavRoute } from "./route";

export type ManeuverKind = "slight" | "turn" | "sharp" | "uturn" | "straight" | "arrive";

export type Maneuver = {
  id: string;
  kind: ManeuverKind;
  /** Direzione della svolta (null per dritto/arrivo/inversione). */
  dir: "left" | "right" | null;
  /** Variazione netta di direzione in gradi (positivo = destra). */
  angleDeg: number;
  /** Distanza dall'inizio del percorso, m. */
  distM: number;
  lng: number;
  lat: number;
  /** Solo "straight": metri fino alla manovra successiva. */
  aheadM?: number;
};

export type Notice = {
  id: string;
  kind: "climb" | "descent";
  distM: number;
  lengthM: number;
  deltaM: number;
  lng: number;
  lat: number;
};

export type ManeuverOptions = {
  /** Passo di ricampionamento, m. */
  stepM?: number;
  /** Finestra di misura della direzione, m. */
  windowM?: number;
  /** Variazione minima per accorgersi di una curva (finestra singola), gradi. */
  detectDeg?: number;
  /** Variazione netta minima per annunciare, gradi. */
  minNetDeg?: number;
  /** Curve entro questa distanza si fondono, m. */
  mergeM?: number;
  /** Annuncio "prosegui dritto" ogni ~ m. */
  straightEveryM?: number;
};

function resample(route: NavRoute, stepM: number): { pts: LngLat[]; along: number[] } {
  const n = Math.max(2, Math.ceil(route.totalM / stepM) + 1);
  const pts: LngLat[] = [];
  const along: number[] = [];
  for (let i = 0; i < n; i++) {
    const m = Math.min(route.totalM, i * stepM);
    const p = pointAt(route, m);
    pts.push([p.lng, p.lat]);
    along.push(m);
  }
  return { pts, along };
}

type Run = { b: number; e: number; sign: number };

/** Estrae le manovre dalla sola geometria: nessuna istruzione esterna. */
export function extractManeuvers(route: NavRoute, opts: ManeuverOptions = {}): Maneuver[] {
  const stepM = opts.stepM ?? 5;
  const windowM = opts.windowM ?? 35;
  const detectDeg = opts.detectDeg ?? 18;
  const minNet = opts.minNetDeg ?? 25;
  const mergeM = opts.mergeM ?? 40;
  const straightEvery = opts.straightEveryM ?? 1500;
  const out: Maneuver[] = [];
  if (route.coords.length < 2 || route.totalM < 20) return out;

  const { pts, along } = resample(route, stepM);
  const n = pts.length;
  const k = Math.max(2, Math.round(windowM / stepM));
  const brg = (i: number, j: number) => bearingDeg(pts[i], pts[j]);

  const d: number[] = new Array(n).fill(0);
  for (let i = k; i < n - k; i++) d[i] = angleDiff(brg(i, i + k), brg(i - k, i));

  // 1. Sequenze contigue con curvatura sopra soglia e segno costante.
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (let i = k; i < n - k; i++) {
    const s = Math.abs(d[i]) >= detectDeg ? Math.sign(d[i]) : 0;
    if (s !== 0 && cur && cur.sign === s) cur.e = i;
    else {
      if (cur) runs.push(cur);
      cur = s !== 0 ? { b: i, e: i, sign: s } : null;
    }
  }
  if (cur) runs.push(cur);

  // 2. Fusione di curve ravvicinate (tornanti, doppie curve).
  const groups: Run[][] = [];
  for (const r of runs) {
    const g = groups[groups.length - 1];
    if (g && (along[r.b] - along[g[g.length - 1].e]) <= mergeM) g.push(r);
    else groups.push([r]);
  }

  // 3. Variazione netta per gruppo, classificazione.
  const turns: Maneuver[] = [];
  for (const g of groups) {
    const b = g[0].b;
    const e = g[g.length - 1].e;
    const bi = Math.max(0, b - k);
    const ei = Math.min(n - 1, e + k);
    const net = angleDiff(brg(e, ei), brg(bi, b));
    if (Math.abs(net) < minNet) continue;
    // Il punto della manovra e' dove la curvatura e' massima.
    let peak = b;
    let acc = 0;
    let wsum = 0;
    for (let i = b; i <= e; i++) {
      const w = Math.abs(d[i]);
      acc += i * w;
      wsum += w;
      if (w > Math.abs(d[peak])) peak = i;
    }
    const centre = wsum > 0 ? Math.round(acc / wsum) : peak;
    const abs = Math.abs(net);
    let kind: ManeuverKind;
    if (abs >= 160 && haversineM(pts[bi], pts[ei]) < 12) kind = "uturn";
    else if (abs >= 125) kind = "sharp";
    else if (abs >= 55) kind = "turn";
    else kind = "slight";
    const m = along[centre];
    const p = pointAt(route, m);
    turns.push({
      id: `m${Math.round(m)}`,
      kind,
      dir: kind === "uturn" ? null : net > 0 ? "right" : "left",
      angleDeg: Math.round(net),
      distM: m,
      lng: p.lng,
      lat: p.lat,
    });
  }

  // 4. "Prosegui dritto" sui lunghi rettilinei, poi arrivo.
  const marks: Maneuver[] = [];
  let prev = 0;
  const pushStraights = (from: number, to: number) => {
    const gap = to - from;
    const cnt = Math.round(gap / straightEvery);
    if (cnt < 2) return;
    for (let i = 1; i < cnt; i++) {
      const m = from + (gap * i) / cnt;
      const p = pointAt(route, m);
      marks.push({
        id: `s${Math.round(m)}`,
        kind: "straight",
        dir: null,
        angleDeg: 0,
        distM: m,
        lng: p.lng,
        lat: p.lat,
        aheadM: to - m,
      });
    }
  };
  for (const t of turns) {
    pushStraights(prev, t.distM);
    marks.push(t);
    prev = t.distM;
  }
  pushStraights(prev, route.totalM);
  const end = route.coords[route.coords.length - 1];
  marks.push({ id: "arrive", kind: "arrive", dir: null, angleDeg: 0, distM: route.totalM, lng: end[0], lat: end[1] });
  return marks;
}

/** Salite e discese rilevanti dal profilo (zig-zag con prominenza minima). */
export function extractNotices(
  route: NavRoute,
  opts: { minDeltaM?: number; minLengthM?: number; minGrade?: number } = {},
): Notice[] {
  const p = route.profile;
  if (!p || p.eleM.length < 3) return [];
  const minDelta = opts.minDeltaM ?? 100;
  const minLen = opts.minLengthM ?? 300;
  const minGrade = opts.minGrade ?? 0.03;
  // Estremi alternati con prominenza >= minDelta/2 (zig-zag).
  const prom = minDelta / 2;
  const e = p.eleM;
  const ext: number[] = [];
  let hi = 0;
  let lo = 0;
  let dir = 0;
  for (let i = 1; i < e.length; i++) {
    if (e[i] > e[hi]) hi = i;
    if (e[i] < e[lo]) lo = i;
    if (dir <= 0 && e[i] - e[lo] >= prom) {
      ext.push(lo);
      dir = 1;
      hi = i;
      lo = i;
    } else if (dir >= 0 && e[hi] - e[i] >= prom) {
      ext.push(hi);
      dir = -1;
      lo = i;
      hi = i;
    }
  }
  ext.push(dir === 1 ? hi : dir === -1 ? lo : e.length - 1);

  const out: Notice[] = [];
  for (let j = 0; j + 1 < ext.length; j++) {
    const a = ext[j];
    const b = ext[j + 1];
    if (b <= a) continue;
    const delta = p.eleM[b] - p.eleM[a];
    const len = p.distM[b] - p.distM[a];
    if (Math.abs(delta) < minDelta || len < minLen || Math.abs(delta) / len < minGrade) continue;
    const pt = pointAt(route, p.distM[a]);
    out.push({
      id: `n${Math.round(p.distM[a])}`,
      kind: delta > 0 ? "climb" : "descent",
      distM: p.distM[a],
      lengthM: len,
      deltaM: Math.round(Math.abs(delta)),
      lng: pt.lng,
      lat: pt.lat,
    });
  }
  return out;
}

const DIR_IT = { left: "sinistra", right: "destra" } as const;

/** Testo breve per il banner ("Svolta a destra"). */
export function maneuverLabel(m: Pick<Maneuver, "kind" | "dir">): string {
  switch (m.kind) {
    case "slight":
      return `Leggermente a ${DIR_IT[m.dir ?? "right"]}`;
    case "turn":
      return `Svolta a ${DIR_IT[m.dir ?? "right"]}`;
    case "sharp":
      return `Svolta stretta a ${DIR_IT[m.dir ?? "right"]}`;
    case "uturn":
      return "Inversione";
    case "straight":
      return "Prosegui dritto";
    case "arrive":
      return "Arrivo";
  }
}

export function noticeLabel(n: Notice): string {
  return `${n.kind === "climb" ? "Salita" : "Discesa"} di ${n.deltaM} m nei prossimi ${formatDistM(n.lengthM)}`;
}

export function noticeSpoken(n: Notice): string {
  return `${n.kind === "climb" ? "Salita" : "Discesa"} di ${n.deltaM} metri nei prossimi ${spokenDistM(n.lengthM)}`;
}
