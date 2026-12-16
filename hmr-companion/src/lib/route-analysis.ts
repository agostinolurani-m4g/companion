/**
 * Analisi deterministica del percorso per Bikepacking, Gravel, MTB e Trekking Multiday:
 * - Estrattore salite principali (categorie FIETS pesate sul fondo)
 * - Rilevatore tratti Hike-a-Bike / Portage per bici carica
 * - Analizzatore tecnico Trekking (CAI T/E/EE/EEA, tratti esposti, discese spacca-ginocchia, zaino)
 * - Calcolatore passo/durata calibrato per carico bici o peso zaino
 * - Smart Stage Splitter agganciato a rifugi/bivacchi/campeggi reali
 * - Classificatore affidabilità acqua (potabile vs stagionale/filtrare)
 *
 * Funzioni pure (nessuna dipendenza DOM), 100% testabili in Node.
 */
import type { ProfilePoint } from "@/lib/multiday";
import type { RouteTechSegment } from "@/lib/ors-route-tech";
import type { UserRouteActivity } from "@/lib/sports";

export type BikeLoadProfile = "light" | "loaded" | "ultra";
export type TrekPackProfile = "light" | "daypack" | "multiday" | "heavy";

export const BIKE_LOAD_LABELS: Record<BikeLoadProfile, string> = {
  light: "Leggera",
  loaded: "Carica (18–25 kg)",
  ultra: "Ultra",
};

export const TREK_PACK_LABELS: Record<TrekPackProfile, string> = {
  light: "Leggero (<8 kg)",
  daypack: "Giorno (8–11 kg)",
  multiday: "Multiday (12–16 kg)",
  heavy: "Pesante (>16 kg)",
};

export type ClimbCategory = "HC" | "1" | "2" | "3" | "4" | "Muro";

export type ClimbSummary = {
  id: string;
  fromKm: number;
  toKm: number;
  lengthKm: number;
  gainM: number;
  avgGradePct: number;
  maxGradePct: number;
  summitEleM: number;
  summitCoord: [number, number];
  dominantSurface: RouteTechSegment["surface"];
  category: ClimbCategory;
  bounds: [number, number, number, number];
};

export type HikeABikeReason = "steps" | "tech_t3" | "steep_single" | "steep_gravel" | "steep_asphalt";

export type HikeABikeSegment = {
  id: string;
  fromKm: number;
  toKm: number;
  lengthM: number;
  avgGradePct: number;
  maxGradePct: number;
  reason: HikeABikeReason;
  reasonLabel: string;
  startCoord: [number, number];
  bounds: [number, number, number, number];
};

export type TrekTechKind = "exposed_tech" | "steep_descent" | "steep_climb" | "steps";

export type TrekTechSegment = {
  id: string;
  fromKm: number;
  toKm: number;
  lengthM: number;
  elevDeltaM: number;
  avgGradePct: number;
  kind: TrekTechKind;
  label: string;
  startCoord: [number, number];
  bounds: [number, number, number, number];
};

export type CaiGrade = "T" | "E" | "EE" | "EEA";

export type TrekkingAnalysis = {
  caiGrade: CaiGrade;
  caiLabel: string;
  segments: TrekTechSegment[];
  techKm: number;
  steepDescentCount: number;
  durationMin: number;
};

export type BikepackingDuration = {
  movingMin: number;
  hikeMin: number;
  elapsedMin: number;
};

export type ShelterSnapCandidate = {
  id: string;
  name: string;
  kind: "alpine_hut" | "bivouac" | "camp_site" | "hotel" | "shelter";
  km: number;
  lat: number;
  lng: number;
  detourM: number;
  eleM?: number | null;
  openAtEta?: boolean | null;
};

export type SnappedOvernight = {
  targetKm: number;
  km: number;
  eleM: number | null;
  shelter: ShelterSnapCandidate | null;
  snapped: boolean;
  warning?: "WILD_CAMP_REQUIRED" | "CLOSED_AT_ETA" | "HIGH_ALTITUDE";
};

export type TrailScaleClass = "S0" | "S1" | "S2" | "S3" | "S4" | "S5";

export type TrailScaleBucket = {
  cls: TrailScaleClass;
  label: string;
  color: string;
  km: number;
  pct: number;
  techHint: string;
  hikeLikely: boolean;
};

export type TrailScaleAnalysis = {
  maxClass: TrailScaleClass | null;
  estimated: boolean;
  breakdown: TrailScaleBucket[];
  offroadKm: number;
};

export const TRAIL_SCALE_META: Record<
  TrailScaleClass,
  { label: string; color: string; techHint: string; hikeLikely: boolean }
> = {
  S0: {
    label: "S0 · Facile",
    color: "#22c55e",
    techHint: "Fondo compatto, nessun ostacolo, curve ampie: pedalabile anche a pieno carico.",
    hikeLikely: false,
  },
  S1: {
    label: "S1 · Semplice",
    color: "#84cc16",
    techHint: "Piccole radici/sassi e fondo irregolare: guidabile in bikepacking con attenzione.",
    hikeLikely: false,
  },
  S2: {
    label: "S2 · Intermedio",
    color: "#eab308",
    techHint: "Sassi smossi, gradini e tornanti stretti: con bici carica possibili brevi tratti a spinta.",
    hikeLikely: false,
  },
  S3: {
    label: "S3 · Impegnativo",
    color: "#f97316",
    techHint: "Gradoni, fondo smosso/scivoloso, tornanti stretti: spesso hike-a-bike con borse.",
    hikeLikely: true,
  },
  S4: {
    label: "S4 · Molto difficile",
    color: "#dc2626",
    techHint: "Passaggi trialistici, ripidi ed esposti: portage quasi certo in bikepacking.",
    hikeLikely: true,
  },
  S5: {
    label: "S5 · Estremo",
    color: "#7e22ce",
    techHint: "Terreno alpinistico / non ciclabile: portage obbligatorio.",
    hikeLikely: true,
  },
};

export type WaterReliability = "potable" | "seasonal_filter" | "unverified";

export function isBikeActivity(a: UserRouteActivity): boolean {
  return a === "road" || a === "gravel" || a === "mtb" || a === "ebike" || a === "bikepacking";
}

export function isTrekActivity(a: UserRouteActivity): boolean {
  return a === "hike" || a === "walk" || a === "trail_run" || a === "alpinism" || a === "ferrata" || a === "snowshoe";
}

/* ─────────────────────────── Helpers profilo ─────────────────────────── */

type ResampledPt = { km: number; ele: number; lng: number; lat: number };

function resampleProfile(profile: readonly ProfilePoint[], stepKm = 0.05): ResampledPt[] {
  const valid = profile.filter((p) => p[2] != null && Number.isFinite(p[2])) as [number, number, number, number][];
  if (valid.length < 2) return [];
  const totalKm = valid[valid.length - 1][3];
  if (!(totalKm > 0.05)) return [];
  const out: ResampledPt[] = [];
  let idx = 0;
  for (let km = 0; km <= totalKm + 1e-6; km += stepKm) {
    const target = Math.min(km, totalKm);
    while (idx < valid.length - 2 && valid[idx + 1][3] < target) idx++;
    const a = valid[idx];
    const b = valid[Math.min(idx + 1, valid.length - 1)];
    const span = b[3] - a[3];
    const t = span > 1e-9 ? Math.max(0, Math.min(1, (target - a[3]) / span)) : 0;
    out.push({
      km: target,
      ele: a[2] + (b[2] - a[2]) * t,
      lng: a[0] + (b[0] - a[0]) * t,
      lat: a[1] + (b[1] - a[1]) * t,
    });
    if (target >= totalKm) break;
  }
  return out;
}

function smoothElevations(pts: readonly ResampledPt[], radiusPts: number): number[] {
  const n = pts.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let cnt = 0;
    const lo = Math.max(0, i - radiusPts);
    const hi = Math.min(n - 1, i + radiusPts);
    for (let j = lo; j <= hi; j++) {
      sum += pts[j].ele;
      cnt++;
    }
    out[i] = sum / cnt;
  }
  return out;
}

function boundsForRange(pts: readonly ResampledPt[], i0: number, i1: number): [number, number, number, number] {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (let i = Math.max(0, i0); i <= Math.min(pts.length - 1, i1); i++) {
    w = Math.min(w, pts[i].lng);
    e = Math.max(e, pts[i].lng);
    s = Math.min(s, pts[i].lat);
    n = Math.max(n, pts[i].lat);
  }
  if (!Number.isFinite(w)) return [0, 0, 0, 0];
  const pad = 0.0015;
  return [w - pad, s - pad, e + pad, n + pad];
}

function segmentAtKm(segs: readonly RouteTechSegment[] | null | undefined, km: number): RouteTechSegment | null {
  if (!segs || segs.length === 0) return null;
  for (const s of segs) {
    if (km >= s.fromKm - 1e-4 && km <= s.toKm + 1e-4) return s;
  }
  return null;
}

function dominantSurfaceInRange(
  segs: readonly RouteTechSegment[] | null | undefined,
  fromKm: number,
  toKm: number,
): RouteTechSegment["surface"] {
  if (!segs || segs.length === 0) return "unknown";
  const acc: Record<RouteTechSegment["surface"], number> = { asphalt: 0, gravel: 0, single: 0, unknown: 0 };
  for (const s of segs) {
    const lo = Math.max(fromKm, s.fromKm);
    const hi = Math.min(toKm, s.toKm);
    if (hi > lo) acc[s.surface] += hi - lo;
  }
  let best: RouteTechSegment["surface"] = "unknown";
  let bestKm = 0;
  for (const k of ["single", "gravel", "asphalt", "unknown"] as const) {
    if (acc[k] > bestKm) {
      bestKm = acc[k];
      best = k;
    }
  }
  return best;
}

function orsSteepnessMinPct(label: string | null | undefined): number {
  if (!label) return 0;
  const s = label.toLowerCase();
  if (s.includes("salita ripida") || s.includes("16") || s.includes(">15")) return 16;
  if (s.includes("salita dura") || s.includes("12–16") || s.includes("12-16")) return 12;
  if (s.includes("salita") && s.includes("7")) return 7;
  return 0;
}

function difficultyLevel(diff: string | null | undefined): number {
  if (!diff) return 0;
  const m = /\b[TS]([1-6])\b/i.exec(diff);
  if (m) return Number(m[1]);
  const s = diff.toLowerCase();
  if (s.includes("alpin") || s.includes("ferrata")) return 5;
  if (s.includes("impegnativ") || s.includes("espert")) return 3;
  return 0;
}

/* ─────────────────────────── 1. Salite Principali ─────────────────────────── */

const SURFACE_FIETS_K: Record<RouteTechSegment["surface"], number> = {
  asphalt: 1.0,
  gravel: 1.25,
  single: 1.45,
  unknown: 1.1,
};

/**
 * Estrae le salite significative dal profilo altimetrico con categoria FIETS pesata sul fondo.
 */
export function extractClimbs(
  profile: readonly ProfilePoint[],
  techSegments?: readonly RouteTechSegment[] | null,
): ClimbSummary[] {
  const pts = resampleProfile(profile, 0.05);
  if (pts.length < 6) return [];
  const ele = smoothElevations(pts, 2); // finestra ~250 m (5 punti × 50 m)

  const climbs: ClimbSummary[] = [];
  let i = 0;
  while (i < pts.length - 1) {
    const g0 = ((ele[i + 1] - ele[i]) / Math.max(0.01, (pts[i + 1].km - pts[i].km) * 1000)) * 100;
    if (g0 < 2.5) {
      i++;
      continue;
    }
    const start = i;
    let peak = i + 1;
    let peakEle = ele[peak];
    let dipDistKm = 0;
    let dipDropM = 0;

    let j = i + 1;
    while (j < pts.length - 1) {
      const next = j + 1;
      if (ele[next] >= peakEle) {
        peak = next;
        peakEle = ele[next];
        dipDistKm = 0;
        dipDropM = 0;
      } else {
        dipDistKm = pts[next].km - pts[peak].km;
        dipDropM = peakEle - ele[next];
        const totalDistM = (pts[next].km - pts[start].km) * 1000;
        const cumAvg = totalDistM > 0 ? ((ele[next] - ele[start]) / totalDistM) * 100 : 0;
        if (dipDistKm > 0.35 || dipDropM > 25 || cumAvg < 2.2) break;
      }
      j = next;
    }

    // Rifila testa/coda sotto il 2.0%
    let a = start;
    while (a < peak - 1) {
      const gg = ((ele[a + 1] - ele[a]) / Math.max(10, (pts[a + 1].km - pts[a].km) * 1000)) * 100;
      if (gg >= 2.0) break;
      a++;
    }
    let b = peak;
    while (b > a + 1) {
      const gg = ((ele[b] - ele[b - 1]) / Math.max(10, (pts[b].km - pts[b - 1].km) * 1000)) * 100;
      if (gg >= 2.0) break;
      b--;
    }

    const lengthKm = pts[b].km - pts[a].km;
    const gainM = Math.max(0, ele[b] - ele[a]);
    const avgGradePct = lengthKm > 0 ? (gainM / (lengthKm * 1000)) * 100 : 0;

    const qualifies =
      gainM >= 150 ||
      (lengthKm >= 1.5 && avgGradePct >= 4.5) ||
      (gainM >= 80 && avgGradePct >= 9);

    if (qualifies) {
      // Picco su finestra ~100 m (2 step)
      let maxGradePct = avgGradePct;
      for (let k = a; k < b - 1; k++) {
        const dM = (pts[k + 2].km - pts[k].km) * 1000;
        if (dM >= 40) {
          const g100 = ((ele[k + 2] - ele[k]) / dM) * 100;
          if (g100 > maxGradePct) maxGradePct = g100;
        }
      }
      const domSurf = dominantSurfaceInRange(techSegments, pts[a].km, pts[b].km);
      const score = ((gainM * gainM) / (Math.max(0.2, lengthKm) * 10000)) * SURFACE_FIETS_K[domSurf];
      let category: ClimbCategory = "4";
      if (avgGradePct >= 10 && lengthKm < 2.0 && score < 4.0) category = "Muro";
      else if (score >= 6.5) category = "HC";
      else if (score >= 4.0) category = "1";
      else if (score >= 2.2) category = "2";
      else if (score >= 1.0) category = "3";
      else category = "4";

      climbs.push({
        id: `climb-${climbs.length + 1}`,
        fromKm: Math.round(pts[a].km * 100) / 100,
        toKm: Math.round(pts[b].km * 100) / 100,
        lengthKm: Math.round(lengthKm * 100) / 100,
        gainM: Math.round(gainM),
        avgGradePct: Math.round(avgGradePct * 10) / 10,
        maxGradePct: Math.round(Math.min(40, maxGradePct) * 10) / 10,
        summitEleM: Math.round(pts[b].ele),
        summitCoord: [pts[b].lng, pts[b].lat],
        dominantSurface: domSurf,
        category,
        bounds: boundsForRange(pts, a, b),
      });
    }
    i = Math.max(j + 1, b + 1);
  }

  return climbs;
}

/* ─────────────────────────── 2. Hike-a-Bike / Portage ─────────────────────────── */

const REASON_LABELS: Record<HikeABikeReason, string> = {
  steps: "Scalini / portage",
  tech_t3: "Sentiero tecnico (T3+/S3+)",
  steep_single: "Singletrack ripido a spinta",
  steep_gravel: "Sterrato molto ripido a spinta",
  steep_asphalt: "Rampa asfaltata estrema",
};

/**
 * Rileva i tratti probabili di spinta/portage per bikepacking/gravel/MTB in base a carico bici,
 * pendenza reale (finestra ~80 m), superficie, tipo di via e difficoltà tecnica.
 */
export function detectHikeABike(
  profile: readonly ProfilePoint[],
  techSegments?: readonly RouteTechSegment[] | null,
  loadProfile: BikeLoadProfile = "loaded",
): HikeABikeSegment[] {
  const pts = resampleProfile(profile, 0.04); // step 40 m -> finestra 2 step = 80 m
  if (pts.length < 3) return [];

  const offset = loadProfile === "light" ? 2 : loadProfile === "ultra" ? -1 : 0;
  const raw: Array<{ i: number; gradePct: number; reason: HikeABikeReason }> = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const j = Math.min(pts.length - 1, i + 2);
    const distM = (pts[j].km - pts[i].km) * 1000;
    const rawDelta = pts[j].ele - pts[i].ele;
    const clampedDelta = Math.max(-15, Math.min(15, rawDelta));
    const realGrade = distM >= 20 ? (clampedDelta / distM) * 100 : 0;
    const midKm = (pts[i].km + pts[i + 1].km) / 2;
    const seg = segmentAtKm(techSegments, midKm);
    const effGrade = Math.max(realGrade, orsSteepnessMinPct(seg?.steepness));
    const wt = seg?.waytype ?? "";
    const surf = seg?.surface ?? "unknown";
    const diffLvl = difficultyLevel(seg?.difficulty);

    let reason: HikeABikeReason | null = null;
    if (wt === "steps") reason = "steps";
    else if (diffLvl >= 3) reason = "tech_t3";
    else if ((surf === "single" || wt === "path" || wt === "footway") && effGrade >= 10 + offset) reason = "steep_single";
    else if ((surf === "gravel" || wt === "track") && effGrade >= 14 + offset) reason = "steep_gravel";
    else if ((surf === "asphalt" || wt === "road" || wt === "street") && effGrade >= 18 + offset) reason = "steep_asphalt";
    else if (surf === "unknown" && effGrade >= 15 + offset) reason = "steep_gravel";

    if (reason) raw.push({ i, gradePct: Math.max(0, effGrade), reason });
  }

  if (raw.length === 0) return [];

  // Raggruppa tratti entro 120 m (3 step da 40 m)
  const out: HikeABikeSegment[] = [];
  let gStart = raw[0].i;
  let gEnd = raw[0].i + 1;
  let maxG = raw[0].gradePct;
  let sumG = raw[0].gradePct;
  let cnt = 1;
  let topReason = raw[0].reason;

  const priority = (r: HikeABikeReason) =>
    r === "steps" ? 5 : r === "tech_t3" ? 4 : r === "steep_single" ? 3 : r === "steep_gravel" ? 2 : 1;

  const flush = () => {
    const lengthM = Math.round((pts[gEnd].km - pts[gStart].km) * 1000);
    if (lengthM < 40 && topReason !== "steps") return;
    out.push({
      id: `hab-${out.length + 1}`,
      fromKm: Math.round(pts[gStart].km * 100) / 100,
      toKm: Math.round(pts[gEnd].km * 100) / 100,
      lengthM,
      avgGradePct: Math.round((sumG / cnt) * 10) / 10,
      maxGradePct: Math.round(maxG * 10) / 10,
      reason: topReason,
      reasonLabel: REASON_LABELS[topReason],
      startCoord: [pts[gStart].lng, pts[gStart].lat],
      bounds: boundsForRange(pts, gStart, gEnd),
    });
  };

  for (let k = 1; k < raw.length; k++) {
    const cur = raw[k];
    const gapM = (pts[cur.i].km - pts[gEnd].km) * 1000;
    if (gapM <= 120) {
      gEnd = Math.min(pts.length - 1, cur.i + 1);
      maxG = Math.max(maxG, cur.gradePct);
      sumG += cur.gradePct;
      cnt++;
      if (priority(cur.reason) > priority(topReason)) topReason = cur.reason;
    } else {
      flush();
      gStart = cur.i;
      gEnd = Math.min(pts.length - 1, cur.i + 1);
      maxG = cur.gradePct;
      sumG = cur.gradePct;
      cnt = 1;
      topReason = cur.reason;
    }
  }
  flush();
  return out;
}

/* ─────────────────────────── 3. Passo Bikepacking ─────────────────────────── */

const BIKE_SPECS: Record<BikeLoadProfile, { flatKmh: number; vamMh: number }> = {
  light: { flatKmh: 23, vamMh: 650 },
  loaded: { flatKmh: 18.5, vamMh: 460 },
  ultra: { flatKmh: 15.5, vamMh: 380 },
};

const SURFACE_SPEED_MULT: Record<RouteTechSegment["surface"], number> = {
  asphalt: 1.0,
  gravel: 0.78,
  single: 0.52,
  unknown: 0.85,
};

/** Stima durata bikepacking calibrata su carico bici, superficie e tratti a spinta. */
export function estimateBikepackingDuration(
  lengthKm: number,
  elevGainM: number,
  surfacePct: { asphalt: number; gravel: number; single: number; unknown: number } | null | undefined,
  hikeSegments: readonly HikeABikeSegment[],
  loadProfile: BikeLoadProfile = "loaded",
): BikepackingDuration {
  if (!(lengthKm > 0)) return { movingMin: 0, hikeMin: 0, elapsedMin: 0 };
  const spec = BIKE_SPECS[loadProfile];

  let hikeKm = 0;
  let hikeMinRaw = 0;
  for (const h of hikeSegments) {
    const km = h.lengthM / 1000;
    hikeKm += km;
    const speedKmh = h.reason === "steps" || h.reason === "tech_t3" ? 2.2 : 3.2;
    hikeMinRaw += (km / speedKmh) * 60 + 1.5;
  }

  const rideKm = Math.max(0, lengthKm - hikeKm);
  let surfMult = 0.85;
  if (surfacePct) {
    const tot = surfacePct.asphalt + surfacePct.gravel + surfacePct.single + surfacePct.unknown;
    if (tot > 0) {
      surfMult =
        (surfacePct.asphalt * SURFACE_SPEED_MULT.asphalt +
          surfacePct.gravel * SURFACE_SPEED_MULT.gravel +
          surfacePct.single * SURFACE_SPEED_MULT.single +
          surfacePct.unknown * SURFACE_SPEED_MULT.unknown) /
        tot;
    }
  }
  const vFlat = spec.flatKmh * surfMult;
  const avgClimbPct = rideKm > 0 ? (elevGainM / (rideKm * 1000)) * 100 : 0;
  const flatFactor = avgClimbPct > 6 ? 0.75 : 1.0;
  const rideMin = (rideKm / vFlat) * 60 * flatFactor + (Math.max(0, elevGainM) / spec.vamMh) * 60;

  const movingMin = Math.round(rideMin + hikeMinRaw);
  const hikeMin = Math.round(hikeMinRaw);
  const elapsedMin = movingMin + Math.floor(movingMin / 180) * 15;
  return { movingMin, hikeMin, elapsedMin };
}

/* ─────────────────────────── 4. Analisi Tecnica Trekking ─────────────────────────── */

const PACK_FACTOR: Record<TrekPackProfile, number> = {
  light: 1.0,
  daypack: 1.08,
  multiday: 1.22,
  heavy: 1.35,
};

const CAI_LABELS: Record<CaiGrade, string> = {
  T: "T · Turistico",
  E: "E · Escursionistico",
  EE: "EE · Escursionisti Esperti",
  EEA: "EEA · Attrezzato / Alpinistico",
};

/**
 * Analizza tratti tecnici (T3+, scalini), discese spacca-ginocchia (<= -18%), salite dure (>= +20%),
 * grado CAI complessivo e durata calibrata sul peso dello zaino.
 */
export function analyzeTrekkingTech(
  profile: readonly ProfilePoint[],
  techSegments?: readonly RouteTechSegment[] | null,
  packProfile: TrekPackProfile = "daypack",
): TrekkingAnalysis {
  const pts = resampleProfile(profile, 0.05);
  if (pts.length < 3) {
    return { caiGrade: "T", caiLabel: CAI_LABELS.T, segments: [], techKm: 0, steepDescentCount: 0, durationMin: 0 };
  }
  const ele = smoothElevations(pts, 1);
  const totalKm = pts[pts.length - 1].km;

  let maxDiff = 1;
  let techKm = 0;
  let totalGain = 0;
  let stdLoss = 0;
  let steepLoss = 0;

  const segments: TrekTechSegment[] = [];

  // 1) Tratti tecnici / scalini da ORS
  let curTech: { startKm: number; endKm: number; kind: TrekTechKind; label: string; diff: number } | null = null;
  const flushTech = () => {
    if (!curTech) return;
    const i0 = Math.max(0, pts.findIndex((p) => p.km >= curTech!.startKm));
    let i1 = pts.findIndex((p) => p.km >= curTech!.endKm);
    if (i1 < 0) i1 = pts.length - 1;
    const lenM = Math.round((curTech.endKm - curTech.startKm) * 1000);
    if (lenM >= 50 || curTech.kind === "steps") {
      const delta = Math.round(ele[i1] - ele[i0]);
      segments.push({
        id: `trek-${segments.length + 1}`,
        fromKm: Math.round(curTech.startKm * 100) / 100,
        toKm: Math.round(curTech.endKm * 100) / 100,
        lengthM: lenM,
        elevDeltaM: delta,
        avgGradePct: lenM > 0 ? Math.round((delta / lenM) * 1000) / 10 : 0,
        kind: curTech.kind,
        label: curTech.label,
        startCoord: [pts[i0].lng, pts[i0].lat],
        bounds: boundsForRange(pts, i0, i1),
      });
    }
    curTech = null;
  };

  for (const s of techSegments ?? []) {
    const d = difficultyLevel(s.difficulty);
    if (d > maxDiff) maxDiff = d;
    const isSteps = s.waytype === "steps";
    if (d >= 3 || isSteps) {
      const len = Math.max(0, s.toKm - s.fromKm);
      if (d >= 3) techKm += len;
      const kind: TrekTechKind = isSteps && d < 3 ? "steps" : "exposed_tech";
      const label = kind === "steps" ? "Scalinata / gradini" : `Tratto tecnico (${s.difficulty || `T${d}`})`;
      if (curTech && curTech.kind === kind && s.fromKm - curTech.endKm <= 0.15) {
        curTech.endKm = s.toKm;
      } else {
        flushTech();
        curTech = { startKm: s.fromKm, endKm: s.toKm, kind, label, diff: d };
      }
    }
  }
  flushTech();

  // 2) Discese spacca-ginocchia (<= -18% per >= 300 m) e Salite dure (>= +20% per >= 200 m)
  let dStart = -1;
  let uStart = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const dM = (pts[i + 1].km - pts[i].km) * 1000;
    const dE = ele[i + 1] - ele[i];
    const gPct = dM > 0 ? (dE / dM) * 100 : 0;
    if (dE > 0) totalGain += dE;
    else if (gPct <= -16) steepLoss += -dE;
    else stdLoss += -dE;

    if (gPct <= -18) {
      if (dStart < 0) dStart = i;
    } else if (dStart >= 0) {
      const lenM = Math.round((pts[i].km - pts[dStart].km) * 1000);
      const dropM = Math.round(ele[i] - ele[dStart]);
      if (lenM >= 300 || Math.abs(dropM) >= 120) {
        segments.push({
          id: `trek-${segments.length + 1}`,
          fromKm: Math.round(pts[dStart].km * 100) / 100,
          toKm: Math.round(pts[i].km * 100) / 100,
          lengthM: lenM,
          elevDeltaM: dropM,
          avgGradePct: Math.round((dropM / Math.max(1, lenM)) * 1000) / 10,
          kind: "steep_descent",
          label: "Discesa ripida (spacca-ginocchia)",
          startCoord: [pts[dStart].lng, pts[dStart].lat],
          bounds: boundsForRange(pts, dStart, i),
        });
      }
      dStart = -1;
    }

    if (gPct >= 20) {
      if (uStart < 0) uStart = i;
    } else if (uStart >= 0) {
      const lenM = Math.round((pts[i].km - pts[uStart].km) * 1000);
      const gainM = Math.round(ele[i] - ele[uStart]);
      if (lenM >= 200) {
        segments.push({
          id: `trek-${segments.length + 1}`,
          fromKm: Math.round(pts[uStart].km * 100) / 100,
          toKm: Math.round(pts[i].km * 100) / 100,
          lengthM: lenM,
          elevDeltaM: gainM,
          avgGradePct: Math.round((gainM / Math.max(1, lenM)) * 1000) / 10,
          kind: "steep_climb",
          label: "Salita molto ripida (≥20%)",
          startCoord: [pts[uStart].lng, pts[uStart].lat],
          bounds: boundsForRange(pts, uStart, i),
        });
      }
      uStart = -1;
    }
  }
  // Chiudi eventuali tratti aperti a fine profilo
  if (dStart >= 0) {
    const last = pts.length - 1;
    const lenM = Math.round((pts[last].km - pts[dStart].km) * 1000);
    const dropM = Math.round(ele[last] - ele[dStart]);
    if (lenM >= 300 || Math.abs(dropM) >= 120) {
      segments.push({
        id: `trek-${segments.length + 1}`,
        fromKm: Math.round(pts[dStart].km * 100) / 100,
        toKm: Math.round(pts[last].km * 100) / 100,
        lengthM: lenM,
        elevDeltaM: dropM,
        avgGradePct: Math.round((dropM / Math.max(1, lenM)) * 1000) / 10,
        kind: "steep_descent",
        label: "Discesa ripida (spacca-ginocchia)",
        startCoord: [pts[dStart].lng, pts[dStart].lat],
        bounds: boundsForRange(pts, dStart, last),
      });
    }
  }

  let caiGrade: CaiGrade = "T";
  if (maxDiff >= 5) caiGrade = "EEA";
  else if (maxDiff >= 3 || techKm >= 0.5 || (totalKm > 0 && techKm / totalKm >= 0.05)) caiGrade = "EE";
  else if (maxDiff >= 2 || totalGain >= 800 || segments.some((s) => s.kind === "steep_descent" || s.kind === "steep_climb")) {
    caiGrade = "E";
  }

  // Naismith / CAI calibrata sul peso dello zaino
  const baseH = totalKm / 4 + totalGain / 350 + stdLoss / 600 + steepLoss / 450;
  const durationMin = Math.round(baseH * PACK_FACTOR[packProfile] * 60);

  return {
    caiGrade,
    caiLabel: CAI_LABELS[caiGrade],
    segments: segments.sort((a, b) => a.fromKm - b.fromKm),
    techKm: Math.round(techKm * 100) / 100,
    steepDescentCount: segments.filter((s) => s.kind === "steep_descent").length,
    durationMin,
  };
}

/* ─────────────────────────── 5. Smart Stage Splitter ─────────────────────────── */

const SHELTER_WEIGHT: Record<ShelterSnapCandidate["kind"], number> = {
  alpine_hut: 100,
  bivouac: 85,
  camp_site: 75,
  hotel: 60,
  shelter: 55,
};

/**
 * Aggancia i km di fine tappa proposti al miglior rifugio/bivacco/campeggio/hotel reale
 * entro ±maxSearchKm (fallback ±6 km), penalizzando fortemente i pernotti troppo in alto
 * (`maxSleepEleM`, es. 1800 m in bikepacking) e cercando il punto più basso lungo il profilo
 * anche in caso di bivacco libero.
 */
export function snapOvernightsToShelters(
  suggestedKms: readonly number[],
  shelters: readonly ShelterSnapCandidate[],
  opts: {
    maxSearchKm?: number;
    minStageKm?: number;
    maxSleepEleM?: number | null;
    profile?: readonly ProfilePoint[] | null;
  } = {},
): SnappedOvernight[] {
  const maxSearch = opts.maxSearchKm ?? 4;
  const minStage = opts.minStageKm ?? 5;
  const maxEle = opts.maxSleepEleM ?? null;
  const profile = opts.profile ?? null;
  const used = new Set<string>();
  const out: SnappedOvernight[] = [];
  let prevKm = 0;

  const eleAtKm = (km: number): number | null => {
    if (!profile || profile.length === 0) return null;
    let best = profile[0]!;
    for (const p of profile) {
      if (Math.abs(p[3] - km) < Math.abs(best[3] - km)) best = p;
    }
    return best[2] != null ? Math.round(best[2]) : null;
  };

  /** Se non c'è un riparo, cerca il punto a quota più bassa entro ±4 km dal target per non dormire sul passo. */
  const lowestPointNear = (targetKm: number): { km: number; eleM: number | null } => {
    if (!profile || profile.length < 2) return { km: targetKm, eleM: null };
    const total = profile[profile.length - 1]![3];
    const lo = Math.max(prevKm + minStage, targetKm - 4);
    const hi = Math.min(total - 2, targetKm + 4);
    let bestKm = targetKm;
    let bestEle = eleAtKm(targetKm);
    for (const p of profile) {
      if (p[3] < lo || p[3] > hi || p[2] == null) continue;
      if (bestEle == null || p[2] < bestEle - 25) {
        bestEle = Math.round(p[2]);
        bestKm = p[3];
      }
    }
    return { km: Math.round(bestKm * 100) / 100, eleM: bestEle };
  };

  for (const targetKm of suggestedKms) {
    const pickWithin = (radius: number): ShelterSnapCandidate | null => {
      let best: ShelterSnapCandidate | null = null;
      let bestScore = -Infinity;
      for (const s of shelters) {
        if (used.has(s.id)) continue;
        const delta = Math.abs(s.km - targetKm);
        if (delta > radius) continue;
        if (s.km - prevKm < minStage) continue;
        const ele = s.eleM ?? eleAtKm(s.km);
        let elePenalty = 0;
        if (ele != null) {
          if (maxEle != null && ele > maxEle) {
            // Penalità molto forte sopra la quota massima di pernotto scelta
            elePenalty = 90 + (ele - maxEle) / 8;
          } else if (ele > 1600) {
            // Lieve preferenza per dormire più in basso (meno freddo / più servizi)
            elePenalty = (ele - 1600) / 35;
          }
        }
        const score =
          SHELTER_WEIGHT[s.kind] -
          delta * 10 -
          s.detourM / 80 -
          (s.openAtEta === false ? 30 : 0) -
          elePenalty;
        if (score > bestScore) {
          bestScore = score;
          best = s;
        }
      }
      return best;
    };

    const match = pickWithin(maxSearch) ?? pickWithin(Math.max(maxSearch, 6));
    if (match) {
      used.add(match.id);
      prevKm = match.km;
      const eleM = match.eleM ?? eleAtKm(match.km);
      const tooHigh = maxEle != null && eleM != null && eleM > maxEle;
      out.push({
        targetKm,
        km: match.km,
        eleM,
        shelter: match,
        snapped: true,
        warning: match.openAtEta === false ? "CLOSED_AT_ETA" : tooHigh ? "HIGH_ALTITUDE" : undefined,
      });
    } else {
      const low = lowestPointNear(targetKm);
      prevKm = low.km;
      const tooHigh = maxEle != null && low.eleM != null && low.eleM > maxEle;
      out.push({
        targetKm,
        km: low.km,
        eleM: low.eleM,
        shelter: null,
        snapped: false,
        warning: tooHigh ? "HIGH_ALTITUDE" : "WILD_CAMP_REQUIRED",
      });
    }
  }
  return out;
}

/* ─────────────────────────── 5b. Categorizzazione Sentieri S0–S5 (STS) ─────────────────────────── */

const TRAIL_CLASSES_ORDER: TrailScaleClass[] = ["S0", "S1", "S2", "S3", "S4", "S5"];

/**
 * Classifica i tratti off-road (sentieri e sterrate) sulla scala Singletrack STS (S0–S5).
 * Usa i tag espliciti ORS (`mtb:scale` / `sac_scale`) quando presenti; altrimenti stima
 * S0–S3 in base a superficie (`single`/`gravel`) e pendenza reale dal profilo.
 */
export function analyzeTrailScale(
  profile: readonly ProfilePoint[],
  techSegments?: readonly RouteTechSegment[] | null,
): TrailScaleAnalysis {
  const pts = resampleProfile(profile, 0.05);
  const kmByClass: Record<TrailScaleClass, number> = { S0: 0, S1: 0, S2: 0, S3: 0, S4: 0, S5: 0 };
  let offroadKm = 0;
  let hasExplicitTag = false;

  const avgAbsGradeIn = (fromKm: number, toKm: number): number => {
    if (pts.length < 2) return 0;
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const mid = (pts[i].km + pts[i + 1].km) / 2;
      if (mid < fromKm || mid > toKm) continue;
      const dM = (pts[i + 1].km - pts[i].km) * 1000;
      if (dM > 1) {
        sum += Math.abs(((pts[i + 1].ele - pts[i].ele) / dM) * 100);
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : 0;
  };

  for (const s of techSegments ?? []) {
    const len = Math.max(0, s.toKm - s.fromKm);
    if (len <= 0) continue;
    if (s.surface === "asphalt" && s.waytype !== "steps" && difficultyLevel(s.difficulty) === 0) continue;

    let cls: TrailScaleClass | null = null;
    const d = difficultyLevel(s.difficulty);
    if (s.waytype === "steps") {
      cls = "S4";
      hasExplicitTag = true;
    } else if (d > 0) {
      hasExplicitTag = true;
      cls = d === 1 ? "S1" : d === 2 ? "S2" : d === 3 ? "S3" : d === 4 ? "S4" : "S5";
    } else if (s.surface === "single" || s.waytype === "path" || s.waytype === "footway") {
      const g = Math.max(avgAbsGradeIn(s.fromKm, s.toKm), orsSteepnessMinPct(s.steepness));
      cls = g >= 16 ? "S3" : g >= 10 ? "S2" : "S1";
    } else if (s.surface === "gravel" || s.waytype === "track") {
      const g = Math.max(avgAbsGradeIn(s.fromKm, s.toKm), orsSteepnessMinPct(s.steepness));
      cls = g >= 15 ? "S2" : g >= 8 ? "S1" : "S0";
    }

    if (cls) {
      kmByClass[cls] += len;
      offroadKm += len;
    }
  }

  const breakdown: TrailScaleBucket[] = [];
  let maxClass: TrailScaleClass | null = null;
  for (const cls of TRAIL_CLASSES_ORDER) {
    const km = Math.round(kmByClass[cls] * 100) / 100;
    if (km <= 0) continue;
    maxClass = cls;
    const meta = TRAIL_SCALE_META[cls];
    breakdown.push({
      cls,
      label: meta.label,
      color: meta.color,
      km,
      pct: offroadKm > 0 ? Math.round((km / offroadKm) * 100) : 0,
      techHint: meta.techHint,
      hikeLikely: meta.hikeLikely,
    });
  }

  return {
    maxClass,
    estimated: !hasExplicitTag && offroadKm > 0,
    breakdown,
    offroadKm: Math.round(offroadKm * 100) / 100,
  };
}

/* ─────────────────────────── 6. Affidabilità Acqua ─────────────────────────── */

/** Classifica un punto acqua in potabile, stagionale/da filtrare, o non verificato. */
export function classifyWaterReliability(input: {
  kindLabel?: string | null;
  name?: string | null;
  eleM?: number | null;
}): WaterReliability {
  const txt = `${input.kindLabel ?? ""} ${input.name ?? ""}`.toLowerCase();
  if (txt.includes("potabil") || txt.includes("fontan") || txt.includes("drinking") || txt.includes("rifugio")) {
    return "potable";
  }
  if (
    txt.includes("sorgent") ||
    txt.includes("spring") ||
    txt.includes("ruscell") ||
    txt.includes("torrente") ||
    txt.includes("stagional") ||
    txt.includes("intermit") ||
    (input.eleM != null && input.eleM > 2000)
  ) {
    return "seasonal_filter";
  }
  return "unverified";
}
