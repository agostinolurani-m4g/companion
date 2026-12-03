import { WEBCAM_PROVIDERS, type WebcamDto } from "../types";

const URL_BASE = "https://tourism.opendatahub.com/v1/WebcamInfo";
const OPEN_LICENSES = new Set(["CC0", "CC BY", "CC BY 4.0", "CC-BY", "CC-BY 4.0"]);

type OdhItem = {
  Id?: string;
  Shortname?: string;
  Active?: boolean;
  Webcamurl?: string | null;
  Previewurl?: string | null;
  GpsInfo?: { Latitude?: number | null; Longitude?: number | null; Altitude?: number | null }[] | null;
  ImageGallery?: { ImageUrl?: string | null }[] | null;
  LicenseInfo?: { License?: string | null; ClosedData?: boolean | null } | null;
};

const https = (u: string) => u.replace(/^http:\/\//i, "https://");

/** Parser puro: solo webcam con licenza aperta (CC0/CC BY), coordinate e immagine diretta. */
export function parseOdhWebcams(json: unknown): WebcamDto[] {
  const items = (json as { Items?: OdhItem[] } | null)?.Items;
  if (!Array.isArray(items)) return [];
  const out: WebcamDto[] = [];
  for (const it of items) {
    if (!it || it.Active === false || it.LicenseInfo?.ClosedData) continue;
    if (!it.LicenseInfo?.License || !OPEN_LICENSES.has(it.LicenseInfo.License.trim())) continue;
    const gps = it.GpsInfo?.find((g) => typeof g.Latitude === "number" && typeof g.Longitude === "number");
    const img = it.ImageGallery?.[0]?.ImageUrl ?? it.Previewurl;
    const page = it.Webcamurl;
    if (!it.Id || !gps || !img || !page) continue;
    out.push({
      id: `odh:${it.Id}`,
      provider: "odh",
      title: (it.Shortname ?? "Webcam").trim() || "Webcam",
      lat: gps.Latitude as number,
      lng: gps.Longitude as number,
      elevation_m: typeof gps.Altitude === "number" ? gps.Altitude : null,
      distance_km: 0,
      preview_url: https(img),
      page_url: https(page),
      attribution: WEBCAM_PROVIDERS.odh.attribution,
      updated_at: null,
    });
  }
  return out;
}

/** Webcam open data (Open Data Hub, CC0) entro radiusKm. Senza chiave. */
export async function fetchOdhWebcams(lat: number, lng: number, radiusKm: number): Promise<WebcamDto[]> {
  const qs = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lng.toFixed(4),
    radius: String(Math.round(radiusKm * 1000)),
    active: "true",
    pagesize: "50",
    fields: "Id,Shortname,Active,GpsInfo,Webcamurl,Previewurl,ImageGallery,LicenseInfo",
  });
  try {
    const res = await fetch(`${URL_BASE}?${qs}`, {
      headers: { "User-Agent": "hmr-companion/0.1" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    return parseOdhWebcams(await res.json());
  } catch {
    return [];
  }
}
