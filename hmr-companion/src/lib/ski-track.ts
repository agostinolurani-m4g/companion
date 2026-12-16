import { lineLengthKm } from "@/lib/osrm-route";
import type { RouteColoredSegment } from "@/lib/ors-route-tech";
import { SLOPE_COLOR_CLASSES } from "@/lib/slope/classes";
import { classifySamples, findSteepSections, type SectionOptions, type SlopeSample, type SteepSection } from "@/lib/slope/track-slope";
import type { TerrainPoint } from "@/lib/ski-terrain";
import { elevationGainLossSmoothed } from "@/lib/track-geometry";

/** Distanza massima tra due tappe cliccate (km). */
export const SKI_MAX_WAYPOINT_GAP_KM = 1;

/** Campionamento lungo il tratto per profilo e pendenza (m). */
export const SKI_DENSIFY_STEP_M = 50;

/** Pendenza % oltre la quale segnalare attenzione (~20°). */
export const SKI_GRADE_WARN_PCT = 35;

/** Pendenza % critica (~27°). */
export const SKI_GRADE_ALERT_PCT = 50;

export type SteepSegment = {
  kmStart: number;
  kmEnd: number;
  gradePctMax: number;
  elevDeltaM: number;
  severity: "warn" | "alert";
};

function haversineM(a: [number, number], b: [number, number]): number {
  return lineLengthKm([a, b]) * 1000;
}

function interpolate(a: [number, number], b: [number, number], t: number): [number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Distanza in km tra due waypoint consecutivi. */
export function waypointGapKm(
  prev: { lng: number; lat: number },
  next: { lng: number; lat: number },
): number {
  return lineLengthKm([[prev.lng, prev.lat], [next.lng, next.lat]]);
}

export function validateWaypointGap(
  prev: { lng: number; lat: number } | null,
  next: { lng: number; lat: number },
  maxGapKm = SKI_MAX_WAYPOINT_GAP_KM,
): { ok: true } | { ok: false; distanceKm: number; maxGapKm: number } {
  if (!prev) return { ok: true };
  const distanceKm = waypointGapKm(prev, next);
  if (distanceKm <= maxGapKm) return { ok: true };
  return { ok: false, distanceKm, maxGapKm };
}

/**
 * Linea diretta tra tappe, densificata ogni `stepM` metri (non segue sentieri).
 */
export function buildTrackFromWaypoints(
  waypoints: { lng: number; lat: number }[],
  stepM = SKI_DENSIFY_STEP_M,
): [number, number][] {
  if (waypoints.length < 2) return [];
  const vertices = waypoints.map((w) => [w.lng, w.lat] as [number, number]);
  const out: [number, number][] = [vertices[0]];
  for (let i = 0; i < vertices.length - 1; i++) {
    const a = vertices[i];
    const b = vertices[i + 1];
    const distM = haversineM(a, b);
    if (distM <= stepM) {
      out.push(b);
      continue;
    }
    const n = Math.ceil(distM / stepM);
    for (let k = 1; k < n; k++) {
      out.push(interpolate(a, b, k / n));
    }
    out.push(b);
  }
  return out;
}

/** Pendenza % tra campioni consecutivi (orizzontale ≈ distanza along-track). */
export function gradesAlongProfile(
  distanceKm: number[],
  elevationM: number[],
): { km: number; gradePct: number; distM: number; elevDeltaM: number }[] {
  const out: { km: number; gradePct: number; distM: number; elevDeltaM: number }[] = [];
  for (let i = 1; i < elevationM.length; i++) {
    const e0 = elevationM[i - 1];
    const e1 = elevationM[i];
    if (e0 == null || e1 == null || !Number.isFinite(e0) || !Number.isFinite(e1)) continue;
    const distM = (distanceKm[i] - distanceKm[i - 1]) * 1000;
    if (distM < 1) continue;
    const elevDeltaM = e1 - e0;
    const gradePct = (elevDeltaM / distM) * 100;
    out.push({ km: distanceKm[i], gradePct, distM, elevDeltaM });
  }
  return out;
}

/** @deprecated Pendenza lungo la traccia, non del terreno: usare `steepSectionsOfPoints`. */
export function findSteepSegments(
  distanceKm: number[],
  elevationM: number[],
  opts?: { warnPct?: number; alertPct?: number },
): SteepSegment[] {
  const warnPct = opts?.warnPct ?? SKI_GRADE_WARN_PCT;
  const alertPct = opts?.alertPct ?? SKI_GRADE_ALERT_PCT;
  const samples = gradesAlongProfile(distanceKm, elevationM);
  const segments: SteepSegment[] = [];
  let cur: SteepSegment | null = null;

  const flush = () => {
    if (cur) segments.push(cur);
    cur = null;
  };

  for (const s of samples) {
    const absGrade = Math.abs(s.gradePct);
    if (absGrade < warnPct) {
      flush();
      continue;
    }
    const severity: "warn" | "alert" = absGrade >= alertPct ? "alert" : "warn";
    const kmStart = s.km - s.distM / 2000;
    const kmEnd = s.km;
    if (!cur || severity !== cur.severity) {
      flush();
      cur = {
        kmStart,
        kmEnd,
        gradePctMax: absGrade,
        elevDeltaM: s.elevDeltaM,
        severity,
      };
    } else {
      cur.kmEnd = kmEnd;
      cur.gradePctMax = Math.max(cur.gradePctMax, absGrade);
      cur.elevDeltaM += s.elevDeltaM;
    }
  }
  flush();
  return segments;
}

/** Interpola quota sul profilo densificato (km cumulati sulla linea). */
export function elevationProfileAlongCoords(
  coords: [number, number][],
  sampled: [number, number][],
  profileDistKm: number[],
  profileElevM: number[],
): { distanceKm: number[]; elevationM: number[] } {
  const distanceKm: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    distanceKm.push(distanceKm[i - 1] + lineLengthKm([coords[i - 1], coords[i]]));
  }
  const elevationM = coords.map((_, i) => {
    const km = distanceKm[i];
    if (profileDistKm.length === 0) return null;
    if (km <= profileDistKm[0]) return profileElevM[0] ?? null;
    const last = profileDistKm.length - 1;
    if (km >= profileDistKm[last]) return profileElevM[last] ?? null;
    let j = 1;
    while (j < profileDistKm.length && profileDistKm[j] < km) j++;
    const k0 = profileDistKm[j - 1];
    const k1 = profileDistKm[j];
    const e0 = profileElevM[j - 1];
    const e1 = profileElevM[j];
    if (e0 == null || e1 == null || k1 <= k0) return e0 ?? e1 ?? null;
    const t = (km - k0) / (k1 - k0);
    return e0 + (e1 - e0) * t;
  });
  return { distanceKm, elevationM: elevationM as number[] };
}

const STEEP_COLORS = {
  warn: "#f97316",
  alert: "#dc2626",
} as const;

/** @deprecated Colora per pendenza lungo la traccia: usare `buildSlopeColoredSegments`. */
export function buildTrackColoredSegments(
  coords: [number, number][],
  distanceKm: number[],
  elevationM: number[],
  baseColor: string,
): RouteColoredSegment[] {
  if (coords.length < 2) return [];
  const steep = findSteepSegments(distanceKm, elevationM);
  if (steep.length === 0) {
    return [{ coordinates: coords, color: baseColor, surface: "unknown" }];
  }

  const steepFlags = new Array<boolean>(coords.length).fill(false);
  const steepSeverity = new Array<"warn" | "alert" | null>(coords.length).fill(null);

  for (const seg of steep) {
    for (let i = 1; i < coords.length; i++) {
      const km = distanceKm[i] ?? 0;
      if (km >= seg.kmStart && km <= seg.kmEnd + 1e-6) {
        steepFlags[i] = true;
        steepFlags[i - 1] = true;
        steepSeverity[i] = seg.severity;
        steepSeverity[i - 1] = seg.severity;
      }
    }
  }

  const out: RouteColoredSegment[] = [];
  let i = 0;
  while (i < coords.length - 1) {
    const isSteep = steepFlags[i] || steepFlags[i + 1];
    const sev = steepSeverity[i] ?? steepSeverity[i + 1];
    const color = isSteep && sev ? STEEP_COLORS[sev] : baseColor;
    const start = i;
    i++;
    while (
      i < coords.length - 1 &&
      (steepFlags[i] || steepFlags[i + 1]) === isSteep &&
      (steepSeverity[i] ?? steepSeverity[i + 1]) === sev
    ) {
      i++;
    }
    out.push({
      coordinates: coords.slice(start, i + 1),
      color,
      surface: "unknown",
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Pendenza del TERRENO (linea di caduta) dai punti di analisi          */
/* ------------------------------------------------------------------ */

/** Punti di analisi del terreno come campioni di pendenza (per tratti e colori). */
export function pointsToSamples(points: TerrainPoint[]): SlopeSample[] {
  return points.map((p) => ({
    km: p.km,
    lng: p.lng,
    lat: p.lat,
    ele: p.ele,
    slope: p.slopeLine ?? p.slope,
    slopeMax: p.slope,
    aspectDeg: p.aspectDeg ?? null,
    maxLng: p.maxAt?.lng ?? p.lng,
    maxLat: p.maxAt?.lat ?? p.lat,
  }));
}

/** Tratti ≥ 30° (min 12 m, buchi < 10 m uniti) con pendenza del terreno in gradi. */
export function steepSectionsOfPoints(points: TerrainPoint[], opts?: SectionOptions): SteepSection[] {
  return findSteepSections(pointsToSamples(points), opts);
}

/**
 * Traccia colorata per classe di pendenza del terreno (30/35/40/45°); sotto i 30° colore base.
 * Le classi passano il filtro di lunghezza minima: niente scintillio da rumore del DEM.
 */
export function buildSlopeColoredSegments(points: TerrainPoint[], baseColor: string): RouteColoredSegment[] {
  if (points.length < 2) return [];
  const cls = classifySamples(pointsToSamples(points));
  const colorOf = (k: number) => (k === 0 ? baseColor : SLOPE_COLOR_CLASSES[k].color);
  const out: RouteColoredSegment[] = [];
  let a = 0;
  for (let i = 1; i <= points.length; i++) {
    if (i < points.length && cls[i] === cls[a]) continue;
    // il segmento arriva al punto successivo: linea continua
    const end = Math.min(points.length - 1, i);
    out.push({
      coordinates: points.slice(a, end + 1).map((p) => [p.lng, p.lat] as [number, number]),
      color: colorOf(cls[a]),
      surface: "unknown",
    });
    a = i;
  }
  return out.filter((s) => s.coordinates.length >= 2);
}

/* ------------------------------------------------------------------ */
/* Dislivello separato salita/discesa, tempi 3x3 e GPX scialpinismo    */
/* ------------------------------------------------------------------ */

export type SkiKeySpotKind = "decision" | "escape" | "hazard";

export type SkiKeySpot = {
  id: string;
  kind: SkiKeySpotKind;
  label: string;
  note?: string;
  lng: number;
  lat: number;
};

/**
 * Calcola D+/D- separatamente per salita e discesa così l'aggiunta della discesa
 * non appiattisce mai il picco di vetta nello smoothing.
 */
export function computeSkiElevationStats(
  ascentElev: ReadonlyArray<number | null | undefined>,
  descentElev: ReadonlyArray<number | null | undefined>,
): { ascentGain: number; ascentLoss: number; descentGain: number; descentLoss: number; totalGain: number; totalLoss: number } {
  const legStats = (arr: ReadonlyArray<number | null | undefined>) => {
    const valid = arr.filter((v): v is number => v != null && Number.isFinite(v));
    if (valid.length < 2) return { gain: 0, loss: 0 };
    const windowPts = valid.length < 10 ? 1 : Math.min(5, Math.max(1, Math.floor(valid.length / 4)));
    const thresholdM = valid.length < 15 ? 3 : 6;
    return elevationGainLossSmoothed([...valid], { windowPts, thresholdM });
  };
  const a = legStats(ascentElev);
  const d = legStats(descentElev);
  return {
    ascentGain: Math.round(a.gain),
    ascentLoss: Math.round(a.loss),
    descentGain: Math.round(d.gain),
    descentLoss: Math.round(d.loss),
    totalGain: Math.round(a.gain + d.gain),
    totalLoss: Math.round(a.loss + d.loss),
  };
}

export type SkiTimingEstimate = {
  ascentMin: number;
  descentMin: number;
  transitionsMin: number;
  totalMin: number;
  summitEta: string | null;
  returnEta: string | null;
  lateWarmingWarning: boolean;
};

function addMinutesToHHMM(hhmm: string, mins: number): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const total = (Number(m[1]) * 60 + Number(m[2]) + Math.round(mins)) % (24 * 60);
  const h = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Stima tempi scialpinismo basata su velocità ascensionale (m/h), sviluppo e cambi pelli. */
export function estimateSkiTourTiming(input: {
  ascentGainM: number;
  descentLossM: number;
  lengthKm: number;
  verticalSpeedMh: number;
  startTime?: string | null;
  transitionsMin?: number;
}): SkiTimingEstimate {
  const speed = Math.max(150, Math.min(800, input.verticalSpeedMh || 350));
  const vertMin = (Math.max(0, input.ascentGainM) / speed) * 60;
  const flatMin = (Math.max(0, input.lengthKm) / 4) * 60;
  // Formula Munter semplificata per scialpinismo: componente dominante + metà della secondaria.
  const ascentMin = Math.round(Math.max(vertMin, flatMin) + Math.min(vertMin, flatMin) * 0.4);
  const descentMin = Math.round(Math.max(10, (Math.max(0, input.descentLossM) / 900) * 60 + (Math.max(0, input.lengthKm) / 10) * 60));
  const transitionsMin = input.transitionsMin ?? 20;
  const totalMin = ascentMin + descentMin + transitionsMin;
  const summitEta = input.startTime ? addMinutesToHHMM(input.startTime, ascentMin) : null;
  const returnEta = input.startTime ? addMinutesToHHMM(input.startTime, totalMin) : null;
  const summitHour = summitEta ? Number(summitEta.split(":")[0]) + Number(summitEta.split(":")[1]) / 60 : null;
  const lateWarmingWarning = summitHour != null && summitHour >= 11.5;
  return { ascentMin, descentMin, transitionsMin, totalMin, summitEta, returnEta, lateWarmingWarning };
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Esporta una gita scialpinismo in GPX 1.1 con tracce Salita/Discesa separate e Key Spots come <wpt>. */
export function buildSkiGpx(input: {
  name: string;
  ascentCoords: [number, number][] | null;
  descentCoords: [number, number][] | null;
  keySpots?: SkiKeySpot[];
}): string {
  const title = escapeXml(input.name.trim() || "Gita scialpinismo");
  const wpts = (input.keySpots ?? [])
    .map((k) => {
      const sym = k.kind === "escape" ? "Flag, Green" : k.kind === "hazard" ? "Danger Area" : "Flag, Blue";
      const type = k.kind === "escape" ? "Via di fuga" : k.kind === "hazard" ? "Pericolo" : "Punto chiave";
      const desc = k.note ? `<desc>${escapeXml(k.note)}</desc>` : "";
      return `  <wpt lat="${k.lat.toFixed(6)}" lon="${k.lng.toFixed(6)}"><name>${escapeXml(k.label)}</name>${desc}<sym>${sym}</sym><type>${type}</type></wpt>`;
    })
    .join("\n");

  const seg = (coords: [number, number][] | null, segName: string) => {
    if (!coords || coords.length < 2) return "";
    const pts = coords.map((c) => `      <trkpt lat="${c[1].toFixed(6)}" lon="${c[0].toFixed(6)}" />`).join("\n");
    return `  <trk>\n    <name>${escapeXml(segName)}</name>\n    <trkseg>\n${pts}\n    </trkseg>\n  </trk>`;
  };

  const trks = [
    seg(input.ascentCoords, `${input.name.trim() || "Scialpinismo"} · Salita`),
    seg(input.descentCoords, `${input.name.trim() || "Scialpinismo"} · Discesa`),
  ]
    .filter(Boolean)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="HMR Companion" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>${title}</name></metadata>\n${wpts ? `${wpts}\n` : ""}${trks}\n</gpx>\n`;
}
