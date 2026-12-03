import { geoCacheGet, geoCacheSet, getDb, type UserRouteActivity } from "@/lib/db";
import { heatSportFamily, routePopularity } from "@/lib/activities/heatmap";
import { activityToOrsProfile, buildOrsRequestBody, type OrsProfile, type RoutePreference } from "@/lib/openrouteservice-route";
import { parseOrsExtras, type OrsExtrasRaw } from "@/lib/ors-route-tech";
import { lineLengthKm } from "@/lib/osrm-route";
import { estimateDurationMin } from "@/lib/route-time";
import { elevationGainLossSmoothed } from "@/lib/track-geometry";
import { getOpenRouteServiceBaseUrl } from "@/lib/env";
import {
  dedupeVariants,
  lengthDeviation,
  selfOverlapRatio,
  type RoundTripVariant,
} from "@/lib/roundtrip";

type Pt = [number, number];

/** Tolleranza sulla lunghezza richiesta e quota massima di andata/ritorno accettate. */
export const MAX_LENGTH_DEVIATION = 0.25;
export const MAX_OVERLAP = 0.35;
const ORS_CONCURRENCY = 3;
const ORS_TIMEOUT_MS = 20_000;

export type RawLoop = { coords: Pt[]; ele: (number | null)[]; extras?: OrsExtrasRaw };

/** Parametri di una variante: seed diverso, 3-5 punti di controllo. */
export function variantParams(i: number): { seed: number; points: number } {
  return { seed: 11 + i * 7, points: 3 + (i % 3) };
}

/** Lunghezza a "fasce" da mezzo km (ma almeno 0.5): richieste vicine condividono la cache. */
function lengthBucketM(lengthKm: number): number {
  return Math.max(500, Math.round(lengthKm * 2) * 500);
}

function cacheKey(start: Pt, activity: UserRouteActivity, pref: RoutePreference, lenM: number, seed: number, points: number): string {
  const r = (v: number) => Math.round(v * 1e4);
  return `v2roundtrip:v1:${activity}:${pref}:${r(start[0])}_${r(start[1])}:${lenM}:${seed}:${points}`;
}

type OrsFeatureCollection = {
  features?: {
    geometry?: { type?: string; coordinates?: number[][] };
    properties?: { extras?: OrsExtrasRaw };
  }[];
  error?: { code?: number; message?: string };
};

async function callOrs(profile: OrsProfile, apiKey: string, body: Record<string, unknown>): Promise<{ ok: true; loop: RawLoop } | { ok: false; status: number; msg: string }> {
  try {
    const res = await fetch(`${getOpenRouteServiceBaseUrl()}/v2/directions/${profile}/geojson`, {
      method: "POST",
      headers: { Authorization: apiKey, "Content-Type": "application/json", Accept: "application/geo+json, application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ORS_TIMEOUT_MS),
      cache: "no-store",
    });
    const j = (await res.json().catch(() => ({}))) as OrsFeatureCollection;
    if (!res.ok || j.error) return { ok: false, status: res.status, msg: j.error?.message ?? `HTTP ${res.status}` };
    const feat = j.features?.[0];
    const raw = feat?.geometry?.coordinates;
    if (!raw || raw.length < 2) return { ok: false, status: 200, msg: "geometria vuota" };
    return {
      ok: true,
      loop: {
        coords: raw.map((c) => [c[0]!, c[1]!] as Pt),
        ele: raw.map((c) => (typeof c[2] === "number" ? c[2] : null)),
        extras: feat?.properties?.extras,
      },
    };
  } catch (e) {
    return { ok: false, status: 0, msg: e instanceof Error ? e.message : "errore di rete" };
  }
}

/** Una richiesta `round_trip` a ORS (con quote 3D); cache in geo_cache. */
export async function fetchOrsRoundTrip(
  start: Pt,
  activity: UserRouteActivity,
  lengthM: number,
  seed: number,
  points: number,
  apiKey: string,
  preference: RoutePreference,
): Promise<RawLoop | null> {
  const key = cacheKey(start, activity, preference, lengthM, seed, points);
  const cached = geoCacheGet(key) as RawLoop | null;
  if (cached && Array.isArray(cached.coords) && cached.coords.length >= 2) return cached;

  const profile = activityToOrsProfile(activity);
  const build = (withOptions: boolean) => {
    const body = buildOrsRequestBody([start], profile, preference === "quiet" ? "quiet" : "recommended", withOptions);
    delete body.preference;
    body.elevation = true;
    const options = { ...((body.options as Record<string, unknown> | undefined) ?? {}) };
    options.round_trip = { length: lengthM, points, seed };
    body.options = options;
    return body;
  };
  let r = await callOrs(profile, apiKey, build(true));
  // Opzioni avanzate rifiutate (es. pesi del profilo): si riprova con solo il giro.
  if (!r.ok && r.status === 400 && /option|param|weighting|avoid/i.test(r.msg) && !/round_trip/i.test(r.msg)) {
    r = await callOrs(profile, apiKey, build(false));
  }
  if (!r.ok) {
    console.warn(`[roundtrip] ORS ${profile} seed ${seed}: ${r.msg}`);
    return null;
  }
  geoCacheSet(key, r.loop);
  return r.loop;
}

/** Esegue `tasks` con al massimo `limit` in parallelo, mantenendo l'ordine. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      out[i] = await tasks[i]!();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return out;
}

export type GenerateOpts = {
  start: Pt;
  activity: UserRouteActivity;
  targetKm: number;
  preference: RoutePreference;
  count: number;
  apiKey: string;
  owner?: string;
};

/** Varianti di giro valide (lunghezza e anello controllati), con statistiche, ordinate per popolarità. */
export async function generateRoundTrips(o: GenerateOpts): Promise<RoundTripVariant[]> {
  const lenM = lengthBucketM(o.targetKm);
  const attempts = Math.min(o.count + 3, 8);
  const raws = await pool(
    Array.from({ length: attempts }, (_, i) => async () => {
      const { seed, points } = variantParams(i);
      return fetchOrsRoundTrip(o.start, o.activity, lenM, seed, points, o.apiKey, o.preference);
    }),
    ORS_CONCURRENCY,
  );

  const candidates = raws
    .filter((r): r is RawLoop => !!r)
    .map((r) => ({ raw: r, coordinates: r.coords, length_km: lineLengthKm(r.coords) }))
    .filter((c) => lengthDeviation(c.length_km, o.targetKm) <= MAX_LENGTH_DEVIATION)
    .map((c) => ({ ...c, overlap: selfOverlapRatio(c.coordinates) }))
    .filter((c) => c.overlap <= MAX_OVERLAP)
    // Più vicino al bersaglio per primo: nel dedupe vince la versione meno fuori misura.
    .sort((a, b) => lengthDeviation(a.length_km, o.targetKm) - lengthDeviation(b.length_km, o.targetKm));

  const unique = dedupeVariants(candidates);

  const out = unique.map((c): RoundTripVariant => {
    const haveEle = c.raw.ele.every((e) => e !== null);
    const gl = haveEle ? elevationGainLossSmoothed(c.raw.ele as number[]) : null;
    const ascent = gl ? Math.round(gl.gain) : null;
    const descent = gl ? Math.round(gl.loss) : null;
    let popularity: RoundTripVariant["popularity"] = null;
    try {
      popularity = routePopularity(getDb(), c.coordinates, { owner: o.owner, sports: heatSportFamily(o.activity) });
    } catch (e) {
      console.warn("[roundtrip] popolarità non calcolata", e);
    }
    let surface: RoundTripVariant["surface_pct"] = null;
    try {
      surface = c.raw.extras ? parseOrsExtras(c.coordinates, c.raw.extras).summary.surface_pct : null;
    } catch {
      surface = null;
    }
    return {
      coordinates: c.coordinates,
      length_km: Math.round(c.length_km * 100) / 100,
      ascent_m: ascent,
      descent_m: descent,
      duration_min: estimateDurationMin(o.activity, c.length_km, ascent ?? 0, descent ?? 0),
      popularity,
      surface_pct: surface,
      overlap: Math.round(c.overlap * 100) / 100,
    };
  });

  out.sort(
    (a, b) =>
      (b.popularity?.community_pct ?? 0) - (a.popularity?.community_pct ?? 0) ||
      lengthDeviation(a.length_km, o.targetKm) - lengthDeviation(b.length_km, o.targetKm),
  );
  return out.slice(0, o.count);
}
