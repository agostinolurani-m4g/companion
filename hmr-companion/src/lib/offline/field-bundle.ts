/**
 * Gestione client-side del "Pacchetto Gita Offline" (Cache API + localStorage).
 * Funziona sia con Service Worker (HTTPS) sia in locale via Cache API diretta,
 * salvando basemap vettoriale, DEM Mapterhorn, POI outdoor e bollettino valanghe EAWS.
 */
import {
  bestMaxZoom,
  OFM_TILEJSON,
  offlineUrls,
  OFFLINE_VECTOR_ZOOMS,
  type OfflineArea,
  type OfflineBbox,
} from "@/lib/offline/area";

/** Letta anche dal service worker: stesso nome di FIELD in public/sw.js. */
export const FIELD_CACHE_NAME = "hmr-offline-field-v1";
const BUNDLES_STORAGE_KEY = "hmr.offline.fieldBundles.v1";
const OFFLINE_MODE_KEY = "hmr.offline.mode.v1";

export type OfflineFieldBundle = OfflineArea & {
  includes: {
    tiles: boolean;
    dem: boolean;
    pois: boolean;
    avalanche: boolean;
  };
  avalancheValidUntil?: string | null;
};

export function getOfflineMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(OFFLINE_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

function postToServiceWorker(msg: { type: "OFFLINE_REFRESH" } | { type: "OFFLINE_MODE"; enabled: boolean }): void {
  if (typeof navigator === "undefined") return;
  void navigator.serviceWorker?.ready.then((reg) => reg.active?.postMessage(msg)).catch(() => {});
}

/** Il service worker non legge localStorage: gli si ripete la preferenza a ogni avvio dell'app. */
export function syncOfflineMode(): void {
  postToServiceWorker({ type: "OFFLINE_MODE", enabled: getOfflineMode() });
}

export function setOfflineMode(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OFFLINE_MODE_KEY, enabled ? "1" : "0");
    window.dispatchEvent(new CustomEvent("hmr:offline-mode", { detail: { enabled } }));
  } catch {
    /* ignore storage quota */
  }
  postToServiceWorker({ type: "OFFLINE_MODE", enabled });
}

export function loadSavedFieldBundles(): OfflineFieldBundle[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(BUNDLES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflineFieldBundle[]) : [];
  } catch {
    return [];
  }
}

function saveFieldBundles(list: OfflineFieldBundle[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BUNDLES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export async function deleteFieldBundle(id: string): Promise<OfflineFieldBundle[]> {
  const next = loadSavedFieldBundles().filter((b) => b.id !== id);
  saveFieldBundles(next);
  if (next.length === 0 && typeof caches !== "undefined") {
    try {
      await caches.delete(FIELD_CACHE_NAME);
    } catch {
      /* ignore */
    }
    postToServiceWorker({ type: "OFFLINE_REFRESH" });
  }
  return next;
}

/** Zoom massimo della mappa: nel pacchetto entrano tutti i tipi di POI, il filtro per zoom si fa alla lettura. */
const FIELD_POI_ZOOM = 18;

/** Costruisce gli URL extra (POI outdoor e bollettino valanghe EAWS) per il pacchetto campo. */
export function extraFieldBundleUrls(
  bbox: OfflineBbox,
  opts: { includePois: boolean; includeAvalanche: boolean },
): string[] {
  const urls: string[] = [];
  if (opts.includePois) {
    urls.push(
      `/api/v2/features?south=${bbox.south.toFixed(4)}&west=${bbox.west.toFixed(4)}&north=${bbox.north.toFixed(4)}&east=${bbox.east.toFixed(4)}&zoom=${FIELD_POI_ZOOM}&fill=0`,
    );
  }
  if (opts.includeAvalanche) {
    urls.push("/api/v2/ski/avalanche");
  }
  return urls;
}

/** Scarica un pacchetto completo nella Cache API del browser con coda parallela e annullamento. */
export async function downloadFieldBundle(opts: {
  name: string;
  bbox: OfflineBbox;
  includePois: boolean;
  includeAvalanche: boolean;
  signal?: AbortSignal;
  onProgress?: (p: { done: number; total: number; bytes: number }) => void;
}): Promise<{ bundle: OfflineFieldBundle; failed: number }> {
  if (typeof caches === "undefined") {
    throw new Error("Cache API non disponibile in questo browser.");
  }
  const tj = (await fetch(OFM_TILEJSON, { signal: opts.signal }).then((r) => r.json())) as { tiles?: string[] };
  const tpl = tj.tiles?.[0];
  if (!tpl) throw new Error("Catalogo della mappa non disponibile");

  const maxZoom = bestMaxZoom(opts.bbox);
  const tileUrls = offlineUrls(opts.bbox, maxZoom, tpl);
  const extraUrls = extraFieldBundleUrls(opts.bbox, {
    includePois: opts.includePois,
    includeAvalanche: opts.includeAvalanche,
  });
  const allUrls = [...extraUrls, ...tileUrls];

  void navigator.storage?.persist?.().catch(() => false);
  const cache = await caches.open(FIELD_CACHE_NAME);

  let done = 0;
  let bytes = 0;
  let failed = 0;
  let avalancheValidUntil: string | null = null;
  let cursor = 0;

  const worker = async () => {
    while (cursor < allUrls.length) {
      if (opts.signal?.aborted) return;
      const url = allUrls[cursor++]!;
      try {
        const res = await fetch(url, { signal: opts.signal });
        if (res.ok) {
          const clone = res.clone();
          const buf = await res.arrayBuffer();
          bytes += buf.byteLength;
          if (url === "/api/v2/ski/avalanche") {
            try {
              const j = JSON.parse(new TextDecoder().decode(buf)) as { meta?: { validUntil?: string | null } };
              avalancheValidUntil = j.meta?.validUntil ?? null;
            } catch {
              /* ignore */
            }
          }
          await cache.put(url, clone);
        } else {
          failed++;
        }
      } catch {
        if (opts.signal?.aborted) return;
        failed++;
      } finally {
        done++;
        opts.onProgress?.({ done, total: allUrls.length, bytes });
      }
    }
  };

  await Promise.all(Array.from({ length: 6 }, () => worker()));
  if (opts.signal?.aborted) {
    throw new DOMException("Download annullato", "AbortError");
  }

  const bundle: OfflineFieldBundle = {
    id: `field-${Date.now().toString(36)}`,
    name: opts.name.trim() || `Gita del ${new Date().toLocaleDateString("it-IT", { day: "numeric", month: "short" })}`,
    bbox: opts.bbox,
    minZoom: OFFLINE_VECTOR_ZOOMS.min,
    maxZoom,
    tiles: allUrls.length - failed,
    bytes,
    createdAt: Date.now(),
    includes: {
      tiles: true,
      dem: true,
      pois: opts.includePois,
      avalanche: opts.includeAvalanche,
    },
    avalancheValidUntil,
  };
  const next = [bundle, ...loadSavedFieldBundles()];
  saveFieldBundles(next);
  postToServiceWorker({ type: "OFFLINE_REFRESH" });
  return { bundle, failed };
}
