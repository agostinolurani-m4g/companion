/**
 * Esportatori puri per dispositivi GPS (GPX 1.1 e TCX Course) usati dal roadbook stampabile.
 * Nessuna API DOM: solo stringhe, output deterministico.
 */
import type { ProfilePoint } from "./multiday";
import type { PlannedStop, SupplyPlan } from "./supply-types";

export type ExportPointKind =
  | "water"
  | "food"
  | "shop"
  | "sleep"
  | "bike"
  | "train"
  | "bus"
  | "lift"
  | "overnight"
  | "start"
  | "finish"
  | "summit"
  | "danger"
  | "generic";

export type ExportWaypoint = {
  name: string;
  lat: number;
  lng: number;
  km: number | null;
  kind: ExportPointKind;
  desc?: string | null;
};

/** Lunghezza massima del nome di un CoursePoint TCX (limite dei Garmin). */
export const TCX_COURSE_POINT_NAME_MAX = 10;
/** Tetto di punti percorso che gli orologi gestiscono in modo affidabile. */
export const MAX_COURSE_POINTS_WATCH = 50;

const GPX_NAME_MAX = 30;
const TCX_COURSE_NAME_MAX = 15;
const TCX_NOTES_MAX = 100;
const DEFAULT_START_ISO = "2026-01-01T08:00:00Z";
const DEFAULT_SPEED_KMH = 15;

export const GPX_SYM: Record<ExportPointKind, string> = {
  water: "Drinking Water",
  food: "Restaurant",
  shop: "Shopping Center",
  sleep: "Lodging",
  overnight: "Lodging",
  bike: "Bike Trail",
  train: "Ground Transportation",
  bus: "Ground Transportation",
  lift: "Ground Transportation",
  start: "Flag, Green",
  finish: "Flag, Red",
  summit: "Summit",
  danger: "Danger Area",
  generic: "Flag, Blue",
};

export const GPX_TYPE: Record<ExportPointKind, string> = {
  water: "Acqua",
  food: "Cibo",
  shop: "Alimentari",
  sleep: "Dormire",
  overnight: "Pernotto",
  bike: "Bici",
  train: "Treno",
  bus: "Bus",
  lift: "Impianto",
  start: "Partenza",
  finish: "Arrivo",
  summit: "Vetta",
  danger: "Pericolo",
  generic: "Punto",
};

export const TCX_POINT_TYPE: Record<ExportPointKind, string> = {
  water: "Water",
  food: "Food",
  shop: "Food",
  sleep: "Generic",
  overnight: "Generic",
  bike: "Generic",
  train: "Generic",
  bus: "Generic",
  lift: "Generic",
  start: "Generic",
  finish: "Generic",
  summit: "Summit",
  danger: "Danger",
  generic: "Generic",
};

/** Priorità di esportazione (più basso = più importante). */
const KIND_PRIORITY: Record<ExportPointKind, number> = {
  start: 0,
  finish: 0,
  overnight: 0,
  danger: 1,
  summit: 1,
  water: 2,
  food: 3,
  shop: 3,
  train: 5,
  sleep: 6,
  bus: 7,
  lift: 7,
  bike: 8,
  generic: 9,
};

// ---------------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------------

function stripControl(s: string): string {
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

function escapeXml(s: string): string {
  return stripControl(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function trimTo(s: string, max: number): string {
  const t = stripControl(s).replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max).trim();
}

function asciiFold(s: string): string {
  return stripControl(s)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const c6 = (n: number) => n.toFixed(6);
const e1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const fmtKm = (km: number) => km.toFixed(1).replace(".", ",");

function interp(a: ProfilePoint, b: ProfilePoint, km: number): ProfilePoint {
  const span = b[3] - a[3];
  const t = span > 0 ? (km - a[3]) / span : 0;
  const ele = a[2] != null && b[2] != null ? a[2] + (b[2] - a[2]) * t : null;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, ele, km];
}

/** Ritaglia il profilo tra fromKm e toKm (inclusi), interpolando i bordi. */
export function sliceProfile(
  profile: readonly ProfilePoint[],
  fromKm?: number,
  toKm?: number,
): ProfilePoint[] {
  if (fromKm == null && toKm == null) return profile.slice();
  const lo = fromKm ?? -Infinity;
  const hi = toKm ?? Infinity;
  const out: ProfilePoint[] = [];
  for (let i = 0; i < profile.length; i++) {
    const p = profile[i];
    if (i > 0) {
      const prev = profile[i - 1];
      if (prev[3] < lo && p[3] > lo) out.push(interp(prev, p, lo));
      if (prev[3] < hi && p[3] > hi) out.push(interp(prev, p, hi));
    }
    if (p[3] >= lo && p[3] <= hi) out.push(p);
  }
  return out;
}

function inRange(km: number | null, fromKm?: number, toKm?: number): boolean {
  if (km == null) return fromKm == null && toKm == null;
  if (fromKm != null && km < fromKm) return false;
  if (toKm != null && km > toKm) return false;
  return true;
}

// ---------------------------------------------------------------------------
// GPX
// ---------------------------------------------------------------------------

export function buildGpx(opts: {
  name: string;
  profile: readonly ProfilePoint[];
  waypoints: readonly ExportWaypoint[];
  desc?: string | null;
  fromKm?: number;
  toKm?: number;
}): string {
  const pts = sliceProfile(opts.profile, opts.fromKm, opts.toKm);
  const wps = opts.waypoints.filter((w) => inRange(w.km, opts.fromKm, opts.toKm));

  const wptXml = wps
    .map((w) => {
      const parts: string[] = [];
      if (w.km != null && !(w.desc ?? "").startsWith("km ")) parts.push(`km ${fmtKm(w.km)}`);
      if (w.desc) parts.push(w.desc);
      const desc = parts.join(" · ");
      return (
        `  <wpt lat="${c6(w.lat)}" lon="${c6(w.lng)}">\n` +
        `    <name>${escapeXml(trimTo(w.name, GPX_NAME_MAX))}</name>\n` +
        (desc ? `    <desc>${escapeXml(desc)}</desc>\n` : "") +
        `    <sym>${GPX_SYM[w.kind]}</sym>\n` +
        `    <type>${GPX_TYPE[w.kind]}</type>\n` +
        `  </wpt>\n`
      );
    })
    .join("");

  const trkpts = pts
    .map((p) => {
      const ele = p[2] != null ? `<ele>${e1(p[2])}</ele>` : "";
      return `      <trkpt lat="${c6(p[1])}" lon="${c6(p[0])}">${ele}</trkpt>\n`;
    })
    .join("");

  const name = escapeXml(opts.name);
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<gpx version="1.1" creator="HMR Companion" xmlns="http://www.topografix.com/GPX/1/1">\n` +
    `  <metadata><name>${name}</name>${opts.desc ? `<desc>${escapeXml(opts.desc)}</desc>` : ""}</metadata>\n` +
    wptXml +
    `  <trk>\n    <name>${name}</name>\n    <trkseg>\n${trkpts}    </trkseg>\n  </trk>\n` +
    `</gpx>\n`
  );
}

// ---------------------------------------------------------------------------
// TCX Course
// ---------------------------------------------------------------------------

type Projection = { lat: number; lng: number; ele: number | null; km: number };

/** Punto della traccia più vicino al waypoint (proiezione sui segmenti). */
function projectOnTrack(pts: readonly ProfilePoint[], lat: number, lng: number): Projection | null {
  if (pts.length === 0) return null;
  if (pts.length === 1) return { lat: pts[0][1], lng: pts[0][0], ele: pts[0][2], km: pts[0][3] };
  const k = Math.cos((lat * Math.PI) / 180);
  let best: Projection | null = null;
  let bestD = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ax = a[0] * k;
    const ay = a[1];
    const dx = b[0] * k - ax;
    const dy = b[1] - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((lng * k - ax) * dx + (lat - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = (lng * k - px) ** 2 + (lat - py) ** 2;
    if (d < bestD) {
      bestD = d;
      const q = interp(a, b, a[3] + (b[3] - a[3]) * t);
      best = { lat: q[1], lng: q[0], ele: q[2], km: q[3] };
    }
  }
  return best;
}

function isoNoMs(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function buildTcxCourse(opts: {
  name: string;
  profile: readonly ProfilePoint[];
  waypoints: readonly ExportWaypoint[];
  startIso?: string | null;
  speedKmh?: number;
  fromKm?: number;
  toKm?: number;
  maxCoursePoints?: number;
}): string {
  const pts = sliceProfile(opts.profile, opts.fromKm, opts.toKm);
  const speed = opts.speedKmh && opts.speedKmh > 0 ? opts.speedKmh : DEFAULT_SPEED_KMH;
  const parsed = opts.startIso ? Date.parse(opts.startIso) : NaN;
  const t0 = Number.isFinite(parsed) ? parsed : Date.parse(DEFAULT_START_ISO);
  const km0 = pts.length > 0 ? pts[0][3] : 0;
  const timeAtKm = (km: number) => t0 + Math.round(((km - km0) / speed) * 3600) * 1000;
  const distM = (km: number) => Math.round((km - km0) * 1000);

  const trackpoints = pts
    .map((p) => {
      return (
        `        <Trackpoint>\n` +
        `          <Time>${isoNoMs(timeAtKm(p[3]))}</Time>\n` +
        `          <Position><LatitudeDegrees>${c6(p[1])}</LatitudeDegrees><LongitudeDegrees>${c6(p[0])}</LongitudeDegrees></Position>\n` +
        (p[2] != null ? `          <AltitudeMeters>${e1(p[2])}</AltitudeMeters>\n` : "") +
        `          <DistanceMeters>${distM(p[3])}</DistanceMeters>\n` +
        `        </Trackpoint>\n`
      );
    })
    .join("");

  const first = pts[0];
  const last = pts[pts.length - 1];
  const totalKm = last ? last[3] - km0 : 0;
  const lap = first && last
    ? `    <Lap>\n` +
      `      <TotalTimeSeconds>${Math.round((totalKm / speed) * 3600)}</TotalTimeSeconds>\n` +
      `      <DistanceMeters>${Math.round(totalKm * 1000)}</DistanceMeters>\n` +
      `      <BeginPosition><LatitudeDegrees>${c6(first[1])}</LatitudeDegrees><LongitudeDegrees>${c6(first[0])}</LongitudeDegrees></BeginPosition>\n` +
      `      <EndPosition><LatitudeDegrees>${c6(last[1])}</LatitudeDegrees><LongitudeDegrees>${c6(last[0])}</LongitudeDegrees></EndPosition>\n` +
      `      <Intensity>Active</Intensity>\n` +
      `    </Lap>\n`
    : "";

  // Course point: proiezione sulla traccia, tetto per priorità, poi ordine per km.
  const cap = opts.maxCoursePoints ?? MAX_COURSE_POINTS_WATCH;
  type Cp = { w: ExportWaypoint; proj: Projection; order: number };
  const cps: Cp[] = [];
  opts.waypoints.forEach((w, order) => {
    if (!inRange(w.km, opts.fromKm, opts.toKm)) return;
    const proj = projectOnTrack(pts, w.lat, w.lng);
    if (proj) cps.push({ w, proj, order });
  });
  const kept = cps
    .slice()
    .sort((a, b) => KIND_PRIORITY[a.w.kind] - KIND_PRIORITY[b.w.kind] || a.proj.km - b.proj.km || a.order - b.order)
    .slice(0, Math.max(0, cap))
    .sort((a, b) => a.proj.km - b.proj.km || a.order - b.order);

  const cpXml = kept
    .map(({ w, proj }) => {
      const nm = trimTo(asciiFold(w.name), TCX_COURSE_POINT_NAME_MAX) || GPX_TYPE[w.kind].slice(0, TCX_COURSE_POINT_NAME_MAX);
      const noteParts: string[] = [];
      if (w.km != null) noteParts.push(`km ${fmtKm(w.km)}`);
      if (w.desc) noteParts.push(w.desc);
      const notes = trimTo(noteParts.length ? noteParts.join(" - ") : w.name, TCX_NOTES_MAX);
      return (
        `    <CoursePoint>\n` +
        `      <Name>${escapeXml(nm)}</Name>\n` +
        `      <Time>${isoNoMs(timeAtKm(proj.km))}</Time>\n` +
        `      <Position><LatitudeDegrees>${c6(proj.lat)}</LatitudeDegrees><LongitudeDegrees>${c6(proj.lng)}</LongitudeDegrees></Position>\n` +
        (proj.ele != null ? `      <AltitudeMeters>${e1(proj.ele)}</AltitudeMeters>\n` : "") +
        `      <PointType>${TCX_POINT_TYPE[w.kind]}</PointType>\n` +
        `      <Notes>${escapeXml(notes)}</Notes>\n` +
        `    </CoursePoint>\n`
      );
    })
    .join("");

  const courseName = escapeXml(trimTo(asciiFold(opts.name) || "Percorso", TCX_COURSE_NAME_MAX));
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" ` +
    `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
    `xsi:schemaLocation="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2 http://www.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd">\n` +
    `  <Courses>\n  <Course>\n` +
    `    <Name>${courseName}</Name>\n` +
    lap +
    `    <Track>\n${trackpoints}    </Track>\n` +
    cpXml +
    `  </Course>\n  </Courses>\n` +
    `</TrainingCenterDatabase>\n`
  );
}

// ---------------------------------------------------------------------------
// Waypoint dal piano rifornimenti
// ---------------------------------------------------------------------------

function kindOfStop(s: PlannedStop): ExportPointKind {
  const c = s.candidate;
  switch (c.category) {
    case "water":
      return "water";
    case "food":
      return c.kind === "shop_supermarket" || c.kind === "shop_convenience" || c.kind === "shop_bakery"
        ? "shop"
        : "food";
    case "sleep":
      return "sleep";
    case "bike":
      return "bike";
    case "bailout":
      if (c.kind === "train_station") return "train";
      if (c.kind === "bus_stop") return "bus";
      if (c.kind === "aerialway_station") return "lift";
      return "generic";
  }
}

function stopToWaypoint(s: PlannedStop): ExportWaypoint {
  const c = s.candidate;
  const parts = [`km ${fmtKm(c.alongKm)}`, c.kindLabel];
  if (s.open.label) parts.push(s.open.label);
  if (s.etaLabel) parts.push(`arrivo ${s.etaLabel}`);
  if (c.phone) parts.push(c.phone);
  return {
    name: c.name ?? c.kindLabel,
    lat: c.lat,
    lng: c.lng,
    km: c.alongKm,
    kind: kindOfStop(s),
    desc: parts.join(" · "),
  };
}

export function waypointsFromPlan(
  plan: SupplyPlan | null,
  extra: readonly {
    name: string;
    lat: number;
    lng: number;
    km: number | null;
    kind: ExportPointKind;
    desc?: string | null;
  }[],
  opts?: { max?: number; fromKm?: number; toKm?: number },
): ExportWaypoint[] {
  const max = opts?.max ?? 200;
  type Item = { w: ExportWaypoint; tier: number };
  const items: Item[] = [];
  const seen = new Set<string>();

  for (const e of extra) {
    const tier = KIND_PRIORITY[e.kind] <= 1 ? KIND_PRIORITY[e.kind] : 9;
    items.push({ w: { ...e }, tier });
  }

  if (plan) {
    const add = (s: PlannedStop, tier: number) => {
      if (seen.has(s.candidate.id)) return;
      seen.add(s.candidate.id);
      items.push({ w: stopToWaypoint(s), tier });
    };
    const byKm = [...plan.stops].sort((a, b) => a.candidate.alongKm - b.candidate.alongKm);
    let lastWaterKm = -Infinity;
    for (const s of byKm) {
      if (s.candidate.category === "water" && s.waterSure && s.onRoute) {
        if (s.candidate.alongKm - lastWaterKm < 2) continue;
        lastWaterKm = s.candidate.alongKm;
        add(s, 2);
      }
    }
    for (const s of byKm) {
      if (s.candidate.category === "food" && s.foodSure) add(s, 3);
    }
    for (const s of byKm) {
      if (s.candidate.category === "food" && s.onRoute && s.open.state === "unknown") add(s, 4);
    }
    for (const b of plan.bailouts) {
      if (b.train) add(b.train, 5);
    }
    for (const sl of plan.sleepNearStageEnd) {
      if (sl.options[0]) add(sl.options[0], 6);
    }
    for (const b of plan.bailouts) {
      if (b.bus) add(b.bus, 8);
      if (b.lift) add(b.lift, 8);
    }
    // Resto: solo ciò che non è acqua ridondante.
    for (const s of byKm) {
      if (s.candidate.category === "water") continue;
      add(s, 9);
    }
  }

  const filtered = items.filter((i) => inRange(i.w.km, opts?.fromKm, opts?.toKm));
  const km = (i: Item) => (i.w.km == null ? -1 : i.w.km);
  return filtered
    .map((it, idx) => ({ it, idx }))
    .sort((a, b) => a.it.tier - b.it.tier || km(a.it) - km(b.it) || a.idx - b.idx)
    .slice(0, Math.max(0, max))
    .sort((a, b) => km(a.it) - km(b.it) || a.idx - b.idx)
    .map((x) => x.it.w);
}

// ---------------------------------------------------------------------------
// Nome file
// ---------------------------------------------------------------------------

export function exportFileName(name: string, ext: "gpx" | "tcx", day?: number | null): string {
  const slug = asciiFold(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  const base = slug || "percorso";
  return `${base}${day != null ? `-giorno-${day}` : ""}.${ext}`;
}
