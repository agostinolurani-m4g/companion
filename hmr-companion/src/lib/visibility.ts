/**
 * Visibilità in montagna (scialpinismo): strati di nube per quota, rischio whiteout
 * ora per ora e lungo la traccia, in base all'ora in cui si passa da ogni tratto.
 *
 * Fonte: previsione oraria Open-Meteo (modello migliore per la zona) con umidità,
 * temperatura e quota dei livelli di pressione. Parte pura: niente rete, niente DOM.
 */

/** Livelli di pressione richiesti (≈ 800, 1500, 1950, 3000, 4200, 5600 m). */
export const PRESSURE_LEVELS_HPA = [925, 850, 800, 700, 600, 500] as const;

export type CloudLayer = {
  /** Base dello strato, m s.l.m. */
  baseM: number;
  /** Cima dello strato, m s.l.m. */
  topM: number;
};

export type LevelSample = { heightM: number; rhPct: number; tempC: number | null };

/** Sotto lo zero la nube si forma prima (saturazione sul ghiaccio): soglia di umidità più bassa. */
export function cloudRhThreshold(tempC: number | null): number {
  if (tempC == null) return 93;
  return Math.min(95, Math.max(85, 95 + tempC * 0.5));
}

/** Strati più sottili di così sono rumore dell'interpolazione. */
const MIN_LAYER_M = 80;
/** Due strati più vicini di così sono di fatto uno solo. */
const MERGE_GAP_M = 150;

/**
 * Strati di nube dall'umidità sui livelli di pressione, interpolando linearmente
 * dove si attraversa la soglia. Se il livello più basso è già in nube la base è
 * quella del livello (la nube potrebbe scendere ancora più in basso).
 */
export function cloudLayersFromLevels(levels: readonly LevelSample[]): CloudLayer[] {
  const pts = levels
    .filter((l) => Number.isFinite(l.heightM) && Number.isFinite(l.rhPct))
    .map((l) => ({ h: l.heightM, f: l.rhPct - cloudRhThreshold(l.tempC) }))
    .sort((a, b) => a.h - b.h);
  if (pts.length < 2) return [];
  const raw: CloudLayer[] = [];
  let base: number | null = pts[0].f >= 0 ? pts[0].h : null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const cross = a.f !== b.f ? a.h + ((0 - a.f) / (b.f - a.f)) * (b.h - a.h) : a.h;
    if (a.f < 0 && b.f >= 0) base = cross;
    else if (a.f >= 0 && b.f < 0 && base != null) {
      raw.push({ baseM: base, topM: cross });
      base = null;
    }
  }
  if (base != null) raw.push({ baseM: base, topM: pts[pts.length - 1].h });

  const merged: CloudLayer[] = [];
  for (const l of raw) {
    const prev = merged[merged.length - 1];
    if (prev && l.baseM - prev.topM < MERGE_GAP_M) prev.topM = Math.max(prev.topM, l.topM);
    else merged.push({ ...l });
  }
  return merged
    .filter((l) => l.topM - l.baseM >= MIN_LAYER_M)
    .map((l) => ({ baseM: Math.round(l.baseM / 10) * 10, topM: Math.round(l.topM / 10) * 10 }));
}

export function layerAt(layers: readonly CloudLayer[] | null, eleM: number): CloudLayer | null {
  return layers?.find((l) => eleM >= l.baseM && eleM <= l.topM) ?? null;
}

/* ------------------------------------------------------------------ */
/* Valutazione oraria                                                  */
/* ------------------------------------------------------------------ */

export type VisLevel = "good" | "reduced" | "poor";

export const VIS_LEVEL_LABEL: Record<VisLevel, string> = {
  good: "Buona",
  reduced: "Ridotta",
  poor: "Whiteout probabile",
};

/** Colori dei livelli: stessi del semaforo di sicurezza (verde, ambra, rosso). */
export const VIS_LEVEL_COLOR: Record<VisLevel, string> = {
  good: "#166534",
  reduced: "#b45309",
  poor: "#b91c1c",
};

/** Ora di previsione: sottoinsieme di `PrecisionHour` usato qui. */
export type VisHour = {
  time: string;
  visibility_m: number | null;
  cloud_pct: number | null;
  cloud_layers: CloudLayer[] | null;
  snowfall_cm: number | null;
  wind_kmh: number | null;
  gust_kmh: number | null;
};

export type VisFactor =
  | "in_cloud"
  | "cloud_base_near"
  | "very_low_visibility"
  | "low_visibility"
  | "heavy_snow"
  | "snow"
  | "blowing_snow"
  | "flat_light";

/** Ordine di gravità, per mostrare prima i motivi che contano. */
export const VIS_FACTOR_ORDER: readonly VisFactor[] = [
  "in_cloud",
  "very_low_visibility",
  "blowing_snow",
  "heavy_snow",
  "low_visibility",
  "cloud_base_near",
  "snow",
  "flat_light",
];

export function sortFactors(f: readonly VisFactor[]): VisFactor[] {
  return [...f].sort((a, b) => VIS_FACTOR_ORDER.indexOf(a) - VIS_FACTOR_ORDER.indexOf(b));
}

export const VIS_FACTOR_LABEL: Record<VisFactor, string> = {
  in_cloud: "dentro la nube",
  cloud_base_near: "base delle nubi poco sopra",
  very_low_visibility: "visibilità sotto 300 m",
  low_visibility: "visibilità sotto 1 km",
  heavy_snow: "nevicata forte",
  snow: "nevicata",
  blowing_snow: "neve e vento forte",
  flat_light: "luce piatta (cielo coperto)",
};

const POOR_FACTORS: ReadonlySet<VisFactor> = new Set(["in_cloud", "very_low_visibility", "heavy_snow", "blowing_snow"]);

/** Margine sotto la base: la base oscilla e si sale dentro la nube senza accorgersene. */
export const CLOUD_BASE_MARGIN_M = 200;

export type VisAssessment = {
  level: VisLevel;
  factors: VisFactor[];
  layer: CloudLayer | null;
};

/**
 * Visibilità a una quota in un'ora.
 * `useSurface`: la visibilità del modello vale vicino alla quota del punto di previsione.
 */
export function assessVisibility(hour: VisHour, eleM: number, useSurface = true): VisAssessment {
  const factors: VisFactor[] = [];
  const layer = layerAt(hour.cloud_layers, eleM);
  if (layer) factors.push("in_cloud");
  else if (hour.cloud_layers?.some((l) => l.baseM > eleM && l.baseM - eleM <= CLOUD_BASE_MARGIN_M)) factors.push("cloud_base_near");

  const vis = useSurface ? hour.visibility_m : null;
  if (vis != null && vis < 300) factors.push("very_low_visibility");
  else if (vis != null && vis < 1000) factors.push("low_visibility");

  const snow = hour.snowfall_cm ?? 0;
  const gust = hour.gust_kmh ?? 0;
  if (snow >= 1) factors.push("heavy_snow");
  else if (snow >= 0.1) factors.push("snow");
  if (snow >= 0.1 && (gust >= 50 || (hour.wind_kmh ?? 0) >= 35)) factors.push("blowing_snow");

  if (!layer && (hour.cloud_pct ?? 0) >= 90) factors.push("flat_light");

  const level: VisLevel = factors.some((f) => POOR_FACTORS.has(f)) ? "poor" : factors.length ? "reduced" : "good";
  return { level, factors, layer };
}

/* ------------------------------------------------------------------ */
/* Lungo la traccia                                                    */
/* ------------------------------------------------------------------ */

export type VisSource = {
  /** Quota del punto di previsione (m), null se ignota. */
  ele: number | null;
  hours: readonly VisHour[];
};

export type RouteSample = {
  km: number;
  ele: number;
  lng: number;
  lat: number;
  /** Perché qui con poca visibilità è pericoloso (null = terreno senza criticità note). */
  critical: string | null;
};

export type VisPoint = {
  km: number;
  ele: number;
  timeMs: number;
  level: VisLevel;
  factors: VisFactor[];
  critical: string | null;
};

export type VisStretch = {
  level: Exclude<VisLevel, "good">;
  fromKm: number;
  toKm: number;
  fromMs: number;
  toMs: number;
  eleMin: number;
  eleMax: number;
  factors: VisFactor[];
  /** km del tratto su terreno critico con poca visibilità. */
  criticalKm: number;
  criticalLabels: string[];
  mid: { lng: number; lat: number };
};

export type ProfileCloudBand = { fromKm: number; toKm: number; layers: CloudLayer[]; level: VisLevel };

export type RouteVisibility = {
  points: VisPoint[];
  stretches: VisStretch[];
  /** Strati di nube all'ora di passaggio, per disegnarli sul profilo. */
  bands: ProfileCloudBand[];
  poorKm: number;
  poorCriticalKm: number;
  reducedKm: number;
  /** Ore senza previsione (fuori orizzonte): i km relativi non sono valutati. */
  missingKm: number;
};

/** Chiave oraria locale (Europe/Rome) "YYYY-MM-DDTHH:00", come le ore Open-Meteo con timezone=auto sulle Alpi. */
export function romeHourKey(ms: number): string {
  const g: Record<string, string> = {};
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  for (const p of fmt.formatToParts(new Date(ms))) if (p.type !== "literal") g[p.type] = p.value;
  return `${g.year}-${g.month}-${g.day}T${g.hour}:00`;
}

function indexHours(src: VisSource) {
  return new Map(src.hours.map((h) => [h.time.slice(0, 13) + ":00", h]));
}

/** Distanza di quota entro cui la visibilità al suolo del modello è rappresentativa. */
const SURFACE_RANGE_M = 350;

export function analyzeRouteVisibility(input: {
  samples: readonly RouteSample[];
  etaMsAtKm: (km: number) => number;
  sources: readonly VisSource[];
}): RouteVisibility {
  const empty: RouteVisibility = { points: [], stretches: [], bands: [], poorKm: 0, poorCriticalKm: 0, reducedKm: 0, missingKm: 0 };
  const sources = input.sources.filter((s) => s.hours.length);
  if (!sources.length || input.samples.length < 2) return empty;
  const indexed = sources.map((s) => ({ ele: s.ele, byHour: indexHours(s) }));
  // Strati di nube: dal punto più alto (il più rappresentativo in quota) che li fornisce.
  const byEleDesc = [...indexed].sort((a, b) => (b.ele ?? -1) - (a.ele ?? -1));

  const points: VisPoint[] = [];
  const bands: ProfileCloudBand[] = [];
  let missingKm = 0;
  for (let i = 0; i < input.samples.length; i++) {
    const s = input.samples[i];
    const next = input.samples[i + 1];
    const segKm = next ? next.km - s.km : 0;
    const timeMs = input.etaMsAtKm(s.km);
    const key = romeHourKey(timeMs);
    const near = [...indexed].sort((a, b) => Math.abs((a.ele ?? 0) - s.ele) - Math.abs((b.ele ?? 0) - s.ele))[0];
    const nearHour = near.byHour.get(key);
    const layerHour = byEleDesc.map((x) => x.byHour.get(key)).find((h) => h?.cloud_layers) ?? nearHour;
    if (!nearHour) {
      missingKm += segKm;
      continue;
    }
    const merged: VisHour = { ...nearHour, cloud_layers: layerHour?.cloud_layers ?? null };
    const useSurface = near.ele == null || Math.abs(near.ele - s.ele) <= SURFACE_RANGE_M;
    const a = assessVisibility(merged, s.ele, useSurface);
    points.push({ km: s.km, ele: s.ele, timeMs, level: a.level, factors: a.factors, critical: s.critical });
    if (next) {
      const prev = bands[bands.length - 1];
      const layers = merged.cloud_layers ?? [];
      const same = prev && prev.level === a.level && JSON.stringify(prev.layers) === JSON.stringify(layers);
      if (same) prev.toKm = next.km;
      else bands.push({ fromKm: s.km, toKm: next.km, layers, level: a.level });
    }
  }

  // Tratti contigui con visibilità ridotta o whiteout.
  const stretches: VisStretch[] = [];
  let poorKm = 0;
  let poorCriticalKm = 0;
  let reducedKm = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const next = points[i + 1];
    const segKm = next ? next.km - p.km : 0;
    if (p.level === "poor") {
      poorKm += segKm;
      if (p.critical) poorCriticalKm += segKm;
    } else if (p.level === "reduced") reducedKm += segKm;
    if (p.level === "good") continue;
    const last = stretches[stretches.length - 1];
    const prevPoint = points[i - 1];
    const sample = input.samples.find((s) => s.km === p.km);
    if (last && last.level === p.level && prevPoint && prevPoint.level === p.level) {
      last.toKm = next ? next.km : p.km;
      last.toMs = p.timeMs;
      last.eleMin = Math.min(last.eleMin, p.ele);
      last.eleMax = Math.max(last.eleMax, p.ele);
      for (const f of p.factors) if (!last.factors.includes(f)) last.factors.push(f);
      if (p.critical) {
        last.criticalKm += segKm;
        if (!last.criticalLabels.includes(p.critical)) last.criticalLabels.push(p.critical);
      }
    } else {
      stretches.push({
        level: p.level,
        fromKm: p.km,
        toKm: next ? next.km : p.km,
        fromMs: p.timeMs,
        toMs: p.timeMs,
        eleMin: p.ele,
        eleMax: p.ele,
        factors: [...p.factors],
        criticalKm: p.critical ? segKm : 0,
        criticalLabels: p.critical ? [p.critical] : [],
        mid: sample ? { lng: sample.lng, lat: sample.lat } : { lng: 0, lat: 0 },
      });
    }
  }
  // Punto centrale di ogni tratto (per centrare la mappa).
  for (const st of stretches) {
    const midKm = (st.fromKm + st.toKm) / 2;
    let best = input.samples[0];
    for (const s of input.samples) if (Math.abs(s.km - midKm) < Math.abs(best.km - midKm)) best = s;
    st.mid = { lng: best.lng, lat: best.lat };
  }
  const r = (v: number) => Math.round(v * 100) / 100;
  for (const st of stretches) st.factors = sortFactors(st.factors);
  return {
    points,
    stretches: stretches.filter((s) => s.toKm - s.fromKm >= 0.05),
    bands,
    poorKm: r(poorKm),
    poorCriticalKm: r(poorCriticalKm),
    reducedKm: r(reducedKm),
    missingKm: r(missingKm),
  };
}

/** Ricampiona un profilo `[lng, lat, quota, km]` a passo costante (km). */
export function resampleProfile(
  profile: readonly (readonly [number, number, number | null, number])[],
  stepKm: number,
  criticalAt: (km: number) => string | null = () => null,
): RouteSample[] {
  const pts = profile.filter((p) => p[2] != null && Number.isFinite(p[3]));
  if (pts.length < 2) return [];
  const out: RouteSample[] = [];
  const end = pts[pts.length - 1][3];
  let j = 0;
  for (let km = pts[0][3]; km <= end + 1e-9; km += stepKm) {
    while (j < pts.length - 2 && pts[j + 1][3] < km) j++;
    const a = pts[j];
    const b = pts[j + 1];
    const f = b[3] > a[3] ? Math.min(1, Math.max(0, (km - a[3]) / (b[3] - a[3]))) : 0;
    out.push({
      km: Math.round(km * 1000) / 1000,
      lng: a[0] + (b[0] - a[0]) * f,
      lat: a[1] + (b[1] - a[1]) * f,
      ele: (a[2] as number) + ((b[2] as number) - (a[2] as number)) * f,
      critical: criticalAt(km),
    });
  }
  const last = pts[pts.length - 1];
  if (out[out.length - 1].km < end - 1e-6) out.push({ km: end, lng: last[0], lat: last[1], ele: last[2] as number, critical: criticalAt(end) });
  return out;
}

/** Ore di una giornata a una quota fissa (striscia oraria della sezione visibilità). */
export function hourlyAtElevation(
  hours: readonly VisHour[],
  date: string,
  eleM: number,
  fromHour: number,
  toHour: number,
): { time: string; hour: number; a: VisAssessment; layers: CloudLayer[] }[] {
  return hours
    .filter((h) => h.time.slice(0, 10) === date)
    .map((h) => ({ h, hour: Number(h.time.slice(11, 13)) }))
    .filter(({ hour }) => hour >= fromHour && hour < toHour)
    .map(({ h, hour }) => ({ time: h.time, hour, a: assessVisibility(h, eleM, false), layers: h.cloud_layers ?? [] }));
}

/** Testo breve degli strati: "nube 2200–3100 m" / "sereno in quota". */
export function layersText(layers: readonly CloudLayer[]): string {
  if (!layers.length) return "nessuno strato di nube";
  return layers.map((l) => `${l.baseM}–${l.topM} m`).join(", ");
}

/** Riassunto per il controllo sicurezza. */
export type VisibilitySummary = {
  poorKm: number;
  poorCriticalKm: number;
  reducedKm: number;
  firstPoorMs: number | null;
  lastPoorMs: number | null;
  poorEleMin: number | null;
  poorFactors: VisFactor[];
  criticalLabels: string[];
  /** Ridotta solo per luce piatta (niente nube, neve o nebbia). */
  flatLightOnly: boolean;
  /** Partenza non scelta: si è ipotizzata un'ora. */
  assumedStart: string | null;
};

export function summarizeRouteVisibility(rv: RouteVisibility, assumedStart: string | null): VisibilitySummary {
  const poor = rv.stretches.filter((s) => s.level === "poor");
  const reduced = rv.stretches.filter((s) => s.level === "reduced");
  const factors = new Set<VisFactor>();
  for (const s of poor) for (const f of s.factors) if (POOR_FACTORS.has(f)) factors.add(f);
  const labels = new Set<string>();
  for (const s of poor) for (const l of s.criticalLabels) labels.add(l);
  return {
    poorKm: rv.poorKm,
    poorCriticalKm: rv.poorCriticalKm,
    reducedKm: rv.reducedKm,
    firstPoorMs: poor.length ? Math.min(...poor.map((s) => s.fromMs)) : null,
    lastPoorMs: poor.length ? Math.max(...poor.map((s) => s.toMs)) : null,
    poorEleMin: poor.length ? Math.round(Math.min(...poor.map((s) => s.eleMin))) : null,
    poorFactors: sortFactors([...factors]),
    criticalLabels: [...labels],
    flatLightOnly: !poor.length && reduced.length > 0 && reduced.every((s) => s.factors.every((f) => f === "flat_light")),
    assumedStart,
  };
}
