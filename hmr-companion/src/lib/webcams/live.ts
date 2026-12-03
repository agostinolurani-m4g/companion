import { getConditionsCache, setConditionsCache } from "@/lib/db";
import { fetchOdhWebcams } from "./providers/odh";
import { fetchWindyWebcams } from "./providers/windy";
import { haversineKm, WEBCAM_PROVIDERS, type WebcamDto, type WebcamProviderInfo, type WebcamsPayload } from "./types";

/** Windy (piano free): i token delle immagini scadono in ~10 min, quindi cache 5 min e mai oltre. */
const WINDY_TTL_MS = 5 * 60 * 1000;
/** Open Data Hub: URL immagine stabili, metadati lenti. */
const ODH_TTL_MS = 6 * 60 * 60 * 1000;

async function cached<T>(key: string, ttlMs: number, load: () => Promise<T | null>): Promise<T | null> {
  try {
    const hit = getConditionsCache(key);
    if (hit) return JSON.parse(hit) as T;
  } catch {
    /* cache non disponibile: si ricarica */
  }
  const fresh = await load();
  // null = non configurato/chiave rifiutata: non si cachea. Lista vuota per errori di rete: TTL breve.
  if (fresh !== null) {
    try {
      const empty = Array.isArray(fresh) && fresh.length === 0;
      setConditionsCache(key, JSON.stringify(fresh), empty ? 60_000 : ttlMs);
    } catch {
      /* ignora */
    }
  }
  return fresh;
}

/**
 * Webcam vicine a un punto: Windy (se WINDY_WEBCAMS_API_KEY e' impostata) + Open Data Hub (CC0).
 * Le liste dei fornitori sono in cache con coordinate arrotondate (~1 km); la distanza e' calcolata sul punto reale.
 */
export async function webcamsNear(
  lat: number,
  lng: number,
  opts: { radiusKm?: number; limit?: number } = {},
): Promise<WebcamsPayload> {
  const radiusKm = opts.radiusKm ?? 15;
  const limit = opts.limit ?? 6;
  const qLat = Math.round(lat * 100) / 100;
  const qLng = Math.round(lng * 100) / 100;
  const tag = `${qLat},${qLng},${radiusKm}`;

  const [windy, odh] = await Promise.all([
    cached<WebcamDto[]>(`webcams:windy:${tag}`, WINDY_TTL_MS, () => fetchWindyWebcams(qLat, qLng, radiusKm, 50)),
    cached<WebcamDto[]>(`webcams:odh:${tag}`, ODH_TTL_MS, () => fetchOdhWebcams(qLat, qLng, radiusKm)),
  ]);

  const providers: WebcamProviderInfo[] = [];
  if (windy !== null) providers.push(WEBCAM_PROVIDERS.windy);
  providers.push(WEBCAM_PROVIDERS.odh);

  const seen = new Set<string>();
  const all = [...(windy ?? []), ...(odh ?? [])]
    .map((w) => ({ ...w, distance_km: haversineKm(lat, lng, w.lat, w.lng) }))
    .filter((w) => w.distance_km <= radiusKm && !seen.has(w.id) && !!seen.add(w.id))
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, limit);

  const used = new Set(all.map((w) => w.provider));
  return { configured: true, webcams: all, providers: providers.filter((p) => used.has(p.id)) };
}
