import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";
import { FIELD_CACHE_NAME } from "@/lib/offline/field-bundle";

const ORIGIN = "https://app.test";
const AREAS_CACHE = "hmr-offline-areas-v1";
const SW_SOURCE = readFileSync(path.resolve(__dirname, "../../../public/sw.js"), "utf8");

const TILE = (version: string, zxy = "12/2150/1450") => `https://tiles.openfreemap.org/planet/${version}/${zxy}.pbf`;
const DEM = "https://tiles.mapterhorn.com/12/2150/1450.webp";

type ReqLike = string | { url: string };
const urlOf = (r: ReqLike) => new URL(typeof r === "string" ? r : r.url, ORIGIN).href;

/** CacheStorage in memoria con le sole operazioni usate dal service worker. */
class FakeCaches {
  stores = new Map<string, Map<string, Response>>();
  async open(name: string) {
    const store = this.stores.get(name) ?? new Map<string, Response>();
    this.stores.set(name, store);
    return {
      match: async (r: ReqLike) => store.get(urlOf(r))?.clone(),
      put: async (r: ReqLike, res: Response) => void store.set(urlOf(r), res),
      delete: async (r: ReqLike) => store.delete(urlOf(r)),
      keys: async () => [...store.keys()].map((url) => ({ url })),
      add: async () => {},
    };
  }
  async has(name: string) {
    return this.stores.has(name);
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
  async match(r: ReqLike, opts?: { cacheName?: string }) {
    for (const [name, store] of this.stores) {
      if (opts?.cacheName && opts.cacheName !== name) continue;
      const hit = store.get(urlOf(r));
      if (hit) return hit.clone();
    }
    return undefined;
  }
}

type Network = (url: string) => Promise<Response>;
const offline: Network = async () => {
  throw new TypeError("Failed to fetch");
};

/** Avvia public/sw.js su una CacheStorage data: richiamarla simula il riavvio del worker. */
function startWorker(caches: FakeCaches, net: { current: Network }) {
  const listeners = new Map<string, (ev: unknown) => void>();
  const self = {
    location: new URL(ORIGIN),
    addEventListener: (type: string, fn: (ev: unknown) => void) => listeners.set(type, fn),
    clients: { matchAll: async () => [], claim: async () => {} },
    skipWaiting: async () => {},
  };
  const fetch = (r: ReqLike) => net.current(urlOf(r));
  vm.runInNewContext(SW_SOURCE, { self, caches, fetch, URL, Response, setTimeout, console });

  const dispatch = async (type: string, init: object) => {
    const pending: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    listeners.get(type)!({
      ...init,
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      respondWith: (p: Promise<Response>) => (response = Promise.resolve(p)),
    });
    return { response, pending };
  };
  return {
    /** Testo della risposta; se il SW non interviene risponde la rete, come nel browser. */
    get: async (url: string) => {
      const { response } = await dispatch("fetch", { request: { url, method: "GET", mode: "cors", destination: "" } });
      return (await (response ?? net.current(url))).text();
    },
    message: async (data: object) => {
      await Promise.all((await dispatch("message", { data })).pending);
    },
  };
}

describe("service worker: mappe offline", () => {
  let caches: FakeCaches;
  let net: { current: Network };
  const save = async (cache: string, url: string, body: string) => (await caches.open(cache)).put(url, new Response(body));

  beforeEach(() => {
    caches = new FakeCaches();
    net = { current: offline };
  });

  it("senza rete usa le tile dei pacchetti già salvati sul telefono", async () => {
    await save(FIELD_CACHE_NAME, TILE("v1"), "carta");
    await save(FIELD_CACHE_NAME, DEM, "rilievo");
    const sw = startWorker(caches, net);
    expect(await sw.get(TILE("v1"))).toBe("carta");
    expect(await sw.get(DEM)).toBe("rilievo");
    await expect(sw.get(TILE("v1", "12/1/1"))).rejects.toThrow("Failed to fetch");
  });

  it("continua a leggere le aree scaricate dal service worker", async () => {
    await save(AREAS_CACHE, TILE("v1"), "area");
    await save(AREAS_CACHE, "/__offline/areas.json", JSON.stringify({ areas: [{ id: "a", urls: [TILE("v1")] }] }));
    expect(await startWorker(caches, net).get(TILE("v1"))).toBe("area");
  });

  it("vede un pacchetto scaricato a worker acceso", async () => {
    const sw = startWorker(caches, net);
    await expect(sw.get(DEM)).rejects.toThrow();
    await save(FIELD_CACHE_NAME, DEM, "rilievo");
    await sw.message({ type: "OFFLINE_REFRESH" });
    expect(await sw.get(DEM)).toBe("rilievo");
  });

  it("nuova versione della carta: rete se c'è, altrimenti la copia scaricata", async () => {
    await save(FIELD_CACHE_NAME, TILE("v1"), "vecchia");
    const sw = startWorker(caches, net);
    expect(await sw.get(TILE("v2"))).toBe("vecchia");
    net.current = async () => new Response("nuova");
    expect(await sw.get(TILE("v2"))).toBe("nuova");
    net.current = async () => new Response("errore", { status: 503 });
    expect(await sw.get(TILE("v2"))).toBe("vecchia");
  });

  it("font del pacchetto disponibili senza rete", async () => {
    const font = "https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf";
    await save(FIELD_CACHE_NAME, font, "font");
    expect(await startWorker(caches, net).get(font)).toBe("font");
  });

  it("chi non ha pacchetti non si ritrova la cache creata", async () => {
    await expect(startWorker(caches, net).get(DEM)).rejects.toThrow();
    expect(await caches.has(FIELD_CACHE_NAME)).toBe(false);
  });

  it("modalità offline: rete bloccata → copia salvata, anche dopo il riavvio del worker", async () => {
    const api = `${ORIGIN}/api/v2/routes/1`;
    await save("hmr-sw-v7-api", api, "salvata");
    await startWorker(caches, net).message({ type: "OFFLINE_MODE", enabled: true });

    const sw = startWorker(caches, net);
    net.current = () => new Promise(() => {});
    expect(await sw.get(api)).toBe("salvata");
    net.current = async () => new Response("fresca");
    expect(await sw.get(api)).toBe("fresca");
  });

  it("modalità offline: i dati personali non passano mai dalla cache", async () => {
    const api = `${ORIGIN}/api/v2/safety/contacts`;
    await save("hmr-sw-v7-api", api, "salvata");
    const sw = startWorker(caches, net);
    await sw.message({ type: "OFFLINE_MODE", enabled: true });
    await expect(sw.get(api)).rejects.toThrow("Failed to fetch");
  });
});
