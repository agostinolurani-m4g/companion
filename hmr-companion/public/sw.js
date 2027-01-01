/* Amaro Explore — Service Worker (cache mappa + API + shell + aree offline). v7 */
const VERSION = "hmr-sw-v7";
const SHELL = `${VERSION}-shell`;
const API = `${VERSION}-api`;
/** Nome stabile: font, TileJSON e tile v1 prefetchate sopravvivono ai cambi di versione. */
const TILES = "hmr-sw-v4-tiles";
const STATIC = `${VERSION}-static`;
const KEEP = new Set([SHELL, API, TILES, STATIC]);
/** Limiti cache (voci): le API con bbox generano URL sempre nuovi, i chunk Next cambiano a ogni deploy. */
const API_MAX = 300;
const STATIC_MAX = 400;
/** Aree scaricate dall'utente: nome fuori dal prefisso "hmr-sw-", così non si cancella ad ogni versione. */
const OFFLINE = "hmr-offline-areas-v1";
const OFFLINE_INDEX = "/__offline/areas.json";
/** Pacchetti "Mappe offline" scritti dalla pagina: stesso nome di FIELD_CACHE_NAME in src/lib/offline/field-bundle.ts. */
const FIELD = "hmr-offline-field-v1";
/** Interruttore "Modalità offline da campo": salvato, perche' il browser spegne e riavvia il worker. */
const OFFLINE_MODE = "/__offline/mode.json";
/** In modalità offline, attesa massima della rete prima di usare la copia salvata. */
const OFFLINE_MODE_WAIT_MS = 2000;

/** Tile raster (v1): cache-first con salvataggio. */
const TILE_HOSTS = new Set([
  "tile.openstreetmap.org",
  "a.tile.opentopomap.org",
  "b.tile.opentopomap.org",
  "c.tile.opentopomap.org",
  "demotiles.maplibre.org",
]);
/** Mappa v2: vettoriali, font e DEM. Cache-first se già scaricati; i font si salvano sempre (pochi KB). */
const MAP_HOSTS = new Set(["tiles.openfreemap.org", "tiles.mapterhorn.com"]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      // "/v2/sos" e "/v2/aiuto": pagine di emergenza pubbliche, disponibili anche offline.
      const urls = ["/", "/v2/sos", "/v2/aiuto", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"];
      await Promise.all(urls.map((u) => cache.add(u).catch(() => {})));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((k) => {
          if (k.startsWith("hmr-sw-") && !KEEP.has(k)) return caches.delete(k);
          return Promise.resolve();
        })
      );
      await self.clients.claim();
    })()
  );
});

function isApiRequest(url) {
  // Contatti e allerte SOS: dati personali e sempre attuali, mai dalla cache (il client ha la sua copia locale dei contatti).
  if (url.pathname.startsWith("/api/v2/safety/")) return false;
  // Dati personali/sensibili: titoli e documenti, moderazione, feed personalizzato.
  if (
    url.pathname.startsWith("/api/v2/certifications") ||
    url.pathname.startsWith("/api/v2/moderation") ||
    url.pathname.startsWith("/api/v2/feed")
  ) return false;
  return url.pathname.startsWith("/api/track") || (url.pathname.startsWith("/api/v2/") && !url.pathname.startsWith("/api/v2/notifications"));
}

function isTileRequest(url) {
  return url.protocol === "https:" && TILE_HOSTS.has(url.hostname);
}

function isMapRequest(url) {
  return url.protocol === "https:" && MAP_HOSTS.has(url.hostname);
}

function isStaticNext(url) {
  return url.pathname.startsWith("/_next/static/");
}

/** Cache aperte una volta sola per vita del worker. */
const openCaches = new Map();
function openCache(name) {
  let p = openCaches.get(name);
  if (!p) {
    p = caches.open(name);
    openCaches.set(name, p);
  }
  return p;
}

/** Elimina le voci piu' vecchie (keys() e' in ordine di inserimento); controllata ogni ~40 scritture. */
const putCount = new Map();
async function trimCache(name, max) {
  const n = (putCount.get(name) || 0) + 1;
  putCount.set(name, n);
  if (n % 40 !== 0) return;
  const cache = await openCache(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

/** Salva in background: la risposta non aspetta la scrittura su disco. */
function saveLater(event, cacheName, req, res, max) {
  if (!res || !res.ok) return;
  const copy = res.clone();
  event.waitUntil(
    (async () => {
      const cache = await openCache(cacheName);
      await cache.put(req, copy);
      if (max) await trimCache(cacheName, max);
    })().catch(() => {})
  );
}

async function savedResponse(req, cacheName) {
  const cache = await openCache(cacheName);
  const hit = (await cache.match(req)) || (await caches.match(req));
  // "/" rimanda alla v2: il browser rifiuta una risposta gia' rediretta su una navigazione, serve un redirect vero.
  if (hit && hit.redirected && req.mode === "navigate") return Response.redirect(hit.url);
  return hit;
}

async function networkFirst(event, req, cacheName, max) {
  const network = fetch(req).then((res) => {
    saveLater(event, cacheName, req, res, max);
    return res;
  });
  // La rete puo' rispondere dopo la copia salvata: il worker resta vivo per aggiornare la cache.
  event.waitUntil(network.then(() => {}, () => {}));
  if (await isOfflineMode()) {
    const quick = await Promise.race([
      network.catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), OFFLINE_MODE_WAIT_MS)),
    ]);
    if (quick) return quick;
    const hit = await savedResponse(req, cacheName);
    if (hit) return hit;
  }
  try {
    return await network;
  } catch {
    const hit = await savedResponse(req, cacheName);
    if (hit) return hit;
    throw new Error("offline-no-cache");
  }
}

async function cacheFirst(event, req, cacheName, max) {
  const cache = await openCache(cacheName);
  const hit = await cache.match(req);
  if (hit) return isWorkerScript(req) ? withoutUrl(hit) : hit;
  const res = await fetch(req);
  saveLater(event, cacheName, req, res, max);
  return res;
}

/**
 * Turbopack avvia tutti i Web Worker dallo stesso script e passa i chunk da caricare nel
 * frammento (`turbopack-worker-*.js#params=...`). La cache ignora il frammento, ma la risposta
 * salvata conserva l'URL del primo worker visto: resa cosi' com'e', `location.hash` nel worker
 * sarebbe quello sbagliato e partirebbe il codice di un altro worker (es. neve al posto del
 * modello valanghe). Una Response ricostruita non ha URL: il browser usa quello della richiesta.
 */
function isWorkerScript(req) {
  return req.destination === "worker" || req.destination === "sharedworker";
}
function withoutUrl(res) {
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/*
 * Tile salvate (aree del SW + pacchetti della pagina): indice in memoria, cosi' le tile fuori area
 * non toccano CacheStorage.
 */
let offlineTiles = null; // { exact: Map<url, cacheName>, byTile: Map<chiave, { url, cacheName }> } | null (non ancora letto)
let offlineTilesP = null;

/** OpenFreeMap mette la data dei dati nell'URL (/planet/<versione>/z/x/y.pbf): la stessa tile cambia URL a ogni aggiornamento. */
function tileKey(rawUrl) {
  const m = /^https:\/\/tiles\.openfreemap\.org\/planet\/[^/]+\/(\d+\/\d+\/\d+)\.pbf$/.exec(rawUrl);
  return m ? m[1] : null;
}

function loadOfflineTiles() {
  if (!offlineTilesP) {
    const p = (async () => {
      const index = { exact: new Map(), byTile: new Map() };
      const add = (url, cacheName) => {
        index.exact.set(url, cacheName);
        const key = tileKey(url);
        if (key) index.byTile.set(key, { url, cacheName });
      };
      try {
        for (const a of (await readIndex()).areas || []) for (const u of a.urls || []) add(u, OFFLINE);
      } catch {
        /* indice aree illeggibile: restano i pacchetti */
      }
      try {
        // has(): open() creerebbe la cache anche a chi non ha mai scaricato nulla.
        if (await caches.has(FIELD)) for (const r of await (await caches.open(FIELD)).keys()) add(r.url, FIELD);
      } catch {
        /* CacheStorage non disponibile: si va in rete */
      }
      // Un download puo' finire durante la lettura: vale solo l'ultima richiesta.
      if (offlineTilesP === p) offlineTiles = index;
      return index;
    })();
    offlineTilesP = p;
  }
  return offlineTilesP;
}
function invalidateOfflineTiles() {
  offlineTiles = null;
  offlineTilesP = null;
}
/** Copia salvata di una tile; `exact` è false se viene da una versione precedente dei dati. */
function findOfflineTile(index, url) {
  const cacheName = index.exact.get(url);
  if (cacheName) return { url, cacheName, exact: true };
  const key = tileKey(url);
  const other = key && index.byTile.get(key);
  return other ? { ...other, exact: false } : null;
}
loadOfflineTiles();

let offlineModeP = null;
function isOfflineMode() {
  if (!offlineModeP) {
    offlineModeP = caches
      .open(OFFLINE)
      .then((c) => c.match(OFFLINE_MODE))
      .then((r) => (r ? r.json() : null))
      .then((j) => Boolean(j && j.enabled))
      .catch(() => false);
  }
  return offlineModeP;
}
async function setOfflineMode(enabled) {
  if ((await isOfflineMode()) === enabled) return;
  offlineModeP = Promise.resolve(enabled);
  const cache = await caches.open(OFFLINE);
  await cache.put(OFFLINE_MODE, new Response(JSON.stringify({ enabled }), { headers: { "Content-Type": "application/json" } }));
}

/**
 * Mappa v2 (OpenFreeMap / Mapterhorn).
 * TileJSON e stili: rete prima (cambiano versione), cache se offline.
 * Font: cache-first, salvati alla prima richiesta (pochi KB).
 * Tile: dalla cache solo se fanno parte di un'area o di un pacchetto offline; le altre vanno dirette in rete
 * senza passare dal SW (centinaia di richieste per vista, anche dai worker neve/alberi).
 */
function isTileJsonUrl(url) {
  return url.hostname === "tiles.openfreemap.org" && (url.pathname === "/planet" || url.pathname.startsWith("/styles/"));
}

function isFontUrl(url) {
  return url.hostname === "tiles.openfreemap.org" && url.pathname.startsWith("/fonts/");
}

async function fontRequest(event, req) {
  const hit = (await (await openCache(TILES)).match(req)) || (await caches.match(req));
  if (hit) return hit;
  const res = await fetch(req);
  saveLater(event, TILES, req, res);
  return res;
}

async function offlineTileRequest(req) {
  const saved = findOfflineTile(await loadOfflineTiles(), req.url);
  if (!saved) return fetch(req);
  // Niente openCache(): la pagina elimina e ricrea la cache dei pacchetti, il riferimento va riaperto.
  const read = () => caches.match(saved.url, { cacheName: saved.cacheName });
  if (saved.exact || (await isOfflineMode())) return (await read()) || fetch(req);
  // Versione precedente dei dati: con la rete si usa quella attuale, senza rete la copia scaricata.
  try {
    const res = await fetch(req);
    if (res.ok) return res;
    return (await read()) || res;
  } catch (e) {
    const hit = await read();
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin && !isTileRequest(url) && !isMapRequest(url)) return;

  if (isTileRequest(url)) {
    event.respondWith(cacheFirst(event, req, TILES));
    return;
  }

  if (isMapRequest(url)) {
    if (isTileJsonUrl(url)) {
      event.respondWith(networkFirst(event, req, TILES));
      return;
    }
    if (isFontUrl(url)) {
      event.respondWith(fontRequest(event, req));
      return;
    }
    // Indice gia' in memoria e tile fuori dalle aree: la gestisce il browser.
    if (offlineTiles && !findOfflineTile(offlineTiles, req.url)) return;
    event.respondWith(offlineTileRequest(req));
    return;
  }

  if (isApiRequest(url)) {
    event.respondWith(networkFirst(event, req, API, API_MAX));
    return;
  }

  // Chunk Next con hash nel nome: immutabili, cache-first (niente riscaricamento a ogni visita).
  if (isStaticNext(url)) {
    event.respondWith(cacheFirst(event, req, STATIC, STATIC_MAX));
    return;
  }

  // Pagine dell'app (anche v2): rete prima, l'ultima versione vista se offline.
  if (req.mode === "navigate" || url.pathname === "/" || url.pathname.endsWith(".webmanifest")) {
    event.respondWith(networkFirst(event, req, SHELL));
    return;
  }

  if (url.origin === self.location.origin && url.pathname.startsWith("/relief/")) {
    event.respondWith(cacheFirst(event, req, TILES));
  }
});

function lon2tile(lon, z) {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, z));
}

function lat2tile(lat, z) {
  const latRad = (lat * Math.PI) / 180;
  const n = Math.pow(2, z);
  return Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
}

function tilesForBBox(minLng, maxLng, minLat, maxLat, z, maxTiles) {
  const x0 = lon2tile(minLng, z);
  const x1 = lon2tile(maxLng, z);
  const yN = lat2tile(maxLat, z);
  const yS = lat2tile(minLat, z);
  const xmin = Math.min(x0, x1);
  const xmax = Math.max(x0, x1);
  const ymin = Math.min(yN, yS);
  const ymax = Math.max(yN, yS);
  const urls = [];
  const otmHosts = ["a.tile.opentopomap.org", "b.tile.opentopomap.org", "c.tile.opentopomap.org"];
  let i = 0;
  outer: for (let y = ymin; y <= ymax; y++) {
    for (let x = xmin; x <= xmax; x++) {
      if (urls.length >= maxTiles) break outer;
      urls.push(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
      const h = otmHosts[i % otmHosts.length];
      i++;
      urls.push(`https://${h}/${z}/${x}/${y}.png`);
    }
  }
  return urls;
}

async function notifyClients(payload) {
  const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of list) c.postMessage(payload);
}

/* ───────────── Aree offline (v2) ───────────── */

async function readIndex() {
  const cache = await caches.open(OFFLINE);
  const res = await cache.match(OFFLINE_INDEX);
  if (!res) return { areas: [] };
  try {
    return await res.json();
  } catch {
    return { areas: [] };
  }
}

async function writeIndex(index) {
  const cache = await caches.open(OFFLINE);
  await cache.put(OFFLINE_INDEX, new Response(JSON.stringify(index), { headers: { "Content-Type": "application/json" } }));
  invalidateOfflineTiles();
  void loadOfflineTiles();
}

/** Elenco aree senza gli URL (pesanti). */
function publicAreas(index) {
  return index.areas.map(({ urls: _urls, ...rest }) => rest);
}

let downloading = null;

async function downloadArea(area, urls) {
  const cache = await caches.open(OFFLINE);
  let done = 0;
  let failed = 0;
  let bytes = 0;
  const queue = urls.slice();
  const worker = async () => {
    while (queue.length) {
      if (downloading && downloading.cancel) return;
      const u = queue.shift();
      try {
        const existing = await cache.match(u);
        if (existing) {
          const b = await existing.clone().blob();
          bytes += b.size;
        } else {
          const r = await fetch(u, { mode: "cors", credentials: "omit" });
          if (r.ok) {
            const b = await r.clone().blob();
            bytes += b.size;
            await cache.put(u, r);
          } else if (r.status !== 404) failed++;
        }
      } catch {
        failed++;
      }
      done++;
      if (done % 25 === 0) await notifyClients({ type: "OFFLINE_PROGRESS", id: area.id, done, total: urls.length, bytes });
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const cancelled = downloading && downloading.cancel;
  const index = await readIndex();
  if (!cancelled) {
    index.areas = index.areas.filter((a) => a.id !== area.id);
    index.areas.push({ ...area, tiles: urls.length, bytes, failed, createdAt: Date.now(), urls });
    await writeIndex(index);
  }
  await notifyClients({ type: cancelled ? "OFFLINE_CANCELLED" : "OFFLINE_DONE", id: area.id, done, failed, bytes, areas: publicAreas(index) });
}

async function deleteArea(id) {
  const index = await readIndex();
  const target = index.areas.find((a) => a.id === id);
  index.areas = index.areas.filter((a) => a.id !== id);
  if (target) {
    // Si cancellano solo gli URL che nessun'altra area usa (le aree possono sovrapporsi).
    const keep = new Set();
    for (const a of index.areas) for (const u of a.urls || []) keep.add(u);
    const cache = await caches.open(OFFLINE);
    for (const u of target.urls || []) if (!keep.has(u)) await cache.delete(u);
  }
  await writeIndex(index);
  return publicAreas(index);
}

self.addEventListener("message", (event) => {
  const d = event.data;
  if (!d || typeof d !== "object") return;
  if (d.type === "SKIP_WAITING") {
    void self.skipWaiting();
    return;
  }
  // La pagina ha salvato o eliminato un pacchetto: l'indice in memoria va riletto.
  if (d.type === "OFFLINE_REFRESH") {
    invalidateOfflineTiles();
    event.waitUntil(loadOfflineTiles());
    return;
  }
  if (d.type === "OFFLINE_MODE") {
    event.waitUntil(setOfflineMode(d.enabled === true).catch(() => {}));
    return;
  }
  if (d.type === "OFFLINE_LIST") {
    event.waitUntil(
      (async () => {
        const index = await readIndex();
        await notifyClients({ type: "OFFLINE_AREAS", areas: publicAreas(index), downloading: downloading ? downloading.id : null });
      })()
    );
    return;
  }
  if (d.type === "OFFLINE_DOWNLOAD" && d.area && Array.isArray(d.urls)) {
    if (downloading) {
      void notifyClients({ type: "OFFLINE_BUSY", id: downloading.id });
      return;
    }
    const urls = d.urls.filter((u) => typeof u === "string" && /^https:\/\/tiles\.(openfreemap\.org|mapterhorn\.com)\//.test(u)).slice(0, 6000);
    downloading = { id: d.area.id, cancel: false };
    event.waitUntil(
      downloadArea(d.area, urls).finally(() => {
        downloading = null;
      })
    );
    return;
  }
  if (d.type === "OFFLINE_CANCEL") {
    if (downloading) downloading.cancel = true;
    return;
  }
  if (d.type === "OFFLINE_DELETE" && typeof d.id === "string") {
    event.waitUntil(
      (async () => {
        const areas = await deleteArea(d.id);
        await notifyClients({ type: "OFFLINE_AREAS", areas, downloading: downloading ? downloading.id : null });
      })()
    );
    return;
  }
  if (d.type === "PREFETCH_TILES" && d.bbox) {
    const { minLng, maxLng, minLat, maxLat } = d.bbox;
    const maxTiles = typeof d.maxTiles === "number" ? Math.min(600, Math.max(50, d.maxTiles)) : 400;
    const zooms = Array.isArray(d.zooms) && d.zooms.length > 0 ? d.zooms : [12, 13, 14];
    event.waitUntil(
      (async () => {
        const cache = await caches.open(TILES);
        let done = 0;
        let failed = 0;
        outer: for (const z of zooms) {
          const urls = tilesForBBox(minLng, maxLng, minLat, maxLat, z, maxTiles - done);
          for (const u of urls) {
            if (done >= maxTiles) break outer;
            try {
              const r = await fetch(u, { mode: "cors", credentials: "omit" });
              if (r.ok) await cache.put(u, r.clone());
              done++;
              if (done % 20 === 0) await notifyClients({ type: "PREFETCH_PROGRESS", done, max: maxTiles });
            } catch {
              failed++;
            }
          }
        }
        await notifyClients({ type: "PREFETCH_DONE", done, failed });
      })()
    );
  }
});
