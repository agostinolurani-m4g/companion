import { WEBCAM_PROVIDERS, type WebcamDto } from "../types";

const URL_BASE = "https://api.windy.com/webcams/api/v3/webcams";

type WindyWebcam = {
  webcamId?: number | string;
  status?: string;
  title?: string;
  lastUpdatedOn?: string;
  images?: { current?: Record<string, unknown> };
  location?: { latitude?: number; longitude?: number };
  urls?: { detail?: string };
  player?: Record<string, unknown>;
};

/** Parser puro della risposta v3 (include=images,location,urls,player). distance_km e' valorizzata dal chiamante. */
export function parseWindyWebcams(json: unknown): WebcamDto[] {
  const list = (json as { webcams?: WindyWebcam[] } | null)?.webcams;
  if (!Array.isArray(list)) return [];
  const out: WebcamDto[] = [];
  for (const w of list) {
    if (!w || w.status !== "active" && w.status != null) continue;
    const cur = w.images?.current ?? {};
    const img = [cur.preview, cur.thumbnail, cur.icon].find((u): u is string => typeof u === "string" && u.startsWith("https://"));
    const lat = w.location?.latitude;
    const lng = w.location?.longitude;
    const page = typeof w.urls?.detail === "string" ? w.urls.detail : null;
    if (w.webcamId == null || !img || !page || typeof lat !== "number" || typeof lng !== "number") continue;
    out.push({
      id: `windy:${w.webcamId}`,
      provider: "windy",
      title: (w.title ?? "Webcam").trim() || "Webcam",
      lat,
      lng,
      elevation_m: null,
      distance_km: 0,
      preview_url: img,
      page_url: page,
      attribution: WEBCAM_PROVIDERS.windy.attribution,
      updated_at: typeof w.lastUpdatedOn === "string" ? w.lastUpdatedOn : null,
    });
  }
  return out;
}

/** Webcam Windy entro radiusKm (max 250). Ritorna null se la chiave manca o non e' valida. */
export async function fetchWindyWebcams(lat: number, lng: number, radiusKm: number, limit: number): Promise<WebcamDto[] | null> {
  const key = process.env.WINDY_WEBCAMS_API_KEY;
  if (!key) return null;
  const qs = new URLSearchParams({
    nearby: `${lat.toFixed(4)},${lng.toFixed(4)},${Math.min(250, Math.max(1, Math.round(radiusKm)))}`,
    limit: String(Math.min(50, limit)),
    include: "images,location,urls,player",
    lang: "it",
  });
  try {
    const res = await fetch(`${URL_BASE}?${qs}`, {
      headers: { "x-windy-api-key": key, "User-Agent": "hmr-companion/0.1" },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) return [];
    return parseWindyWebcams(await res.json());
  } catch {
    return [];
  }
}
