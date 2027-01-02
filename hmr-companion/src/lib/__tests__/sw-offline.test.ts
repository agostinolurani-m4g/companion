import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    /** Apre una pagina come fa il browser (icona sulla Home, link, ricarica). */
    open: async (pathname: string) => {
      const { response } = await dispatch("fetch", { request: { url: ORIGIN + pathname, method: "GET", mode: "navigate", destination: "document" } });
      return response!;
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

describe("service worker: app apribile senza rete", () => {
  const SHELL = "hmr-sw-v7-shell";
  const STATIC = "hmr-sw-v7-static";
  const API = "hmr-sw-v7-api";
  let caches: FakeCaches;
  let net: { current: Network };

  beforeEach(() => {
    caches = new FakeCaches();
    net = { current: offline };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const html = (body: string, init?: ResponseInit) => new Response(body, { ...init, headers: { "Content-Type": "text/html; charset=utf-8" } });
  /** Server dell'app alla versione `build`, con un file per versione e uno comune. `broken`: file che non arrivano. */
  const server =
    (build: string, opts: { user?: string; broken?: string[] } = {}): Network =>
    async (url) => {
      const { pathname } = new URL(url);
      if (opts.broken?.includes(pathname)) throw new TypeError("Failed to fetch");
      if (pathname === "/sw-precache.json") {
        return Response.json({ id: build, assets: ["/_next/static/comune.js", `/_next/static/${build}.js`, "/vendor/worker.js"] });
      }
      if (/^\/(_next|vendor)\//.test(pathname)) return new Response(`file ${pathname} ${build}`);
      if (pathname.startsWith("/v2/") && !["/v2/sos", "/v2/aiuto"].includes(pathname) && !opts.user) {
        const login = html(`login ${build}`);
        Object.defineProperty(login, "redirected", { value: true });
        return login;
      }
      return html(`${pathname} ${build} ${opts.user ?? "ospite"}`);
    };
  const body = async (p: Promise<Response>) => (await p).text();

  it("aperta una volta con la rete, si apre senza: pagina iniziale, sezioni e file", async () => {
    net.current = server("B1", { user: "ago" });
    await startWorker(caches, net).message({ type: "KEEP_APP_OFFLINE", path: "/v2/gite/7", user: "ago" });

    net.current = offline;
    const sw = startWorker(caches, net);
    expect(await body(sw.open("/v2/plan"))).toBe("/v2/plan B1 ago");
    expect(await body(sw.open("/v2/plan?mode=explore"))).toBe("/v2/plan B1 ago");
    expect(await body(sw.open("/v2/bike"))).toBe("/v2/bike B1 ago");
    expect(await body(sw.open("/v2/gite/7"))).toBe("/v2/gite/7 B1 ago");
    expect((await sw.open("/")).headers.get("Location")).toBe(`${ORIGIN}/v2/plan`);
    expect(await sw.get(`${ORIGIN}/_next/static/B1.js`)).toBe("file /_next/static/B1.js B1");
    expect(await sw.get(`${ORIGIN}/vendor/worker.js`)).toBe("file /vendor/worker.js B1");
  });

  it("aggiornamento interrotto: resta apribile la versione di prima, poi passa alla nuova", async () => {
    net.current = server("B1", { user: "ago" });
    await startWorker(caches, net).message({ type: "KEEP_APP_OFFLINE", path: "/v2/plan", user: "ago" });

    net.current = server("B2", { user: "ago", broken: ["/_next/static/B2.js"] });
    let sw = startWorker(caches, net);
    expect(await body(sw.open("/v2/plan"))).toBe("/v2/plan B2 ago");
    await sw.message({ type: "KEEP_APP_OFFLINE", path: "/v2/plan", user: "ago" });
    net.current = offline;
    expect(await body(sw.open("/v2/plan"))).toBe("/v2/plan B1 ago");
    expect(await sw.get(`${ORIGIN}/_next/static/B1.js`)).toBe("file /_next/static/B1.js B1");

    net.current = server("B2", { user: "ago" });
    sw = startWorker(caches, net);
    await sw.message({ type: "KEEP_APP_OFFLINE", path: "/v2/plan", user: "ago" });
    net.current = offline;
    expect(await body(sw.open("/v2/plan"))).toBe("/v2/plan B2 ago");
    expect(await sw.get(`${ORIGIN}/vendor/worker.js`)).toBe("file /vendor/worker.js B2");
  });

  it("rete che non risponde o app in riavvio: copia salvata", async () => {
    net.current = server("B1", { user: "ago" });
    await startWorker(caches, net).message({ type: "KEEP_APP_OFFLINE", path: "/v2/plan", user: "ago" });
    vi.useFakeTimers();
    const sw = startWorker(caches, net);
    net.current = async () => html("errore", { status: 502 });
    expect(await body(sw.open("/v2/plan"))).toBe("/v2/plan B1 ago");
    net.current = () => new Promise(() => {});
    const page = body(sw.open("/v2/plan"));
    await vi.advanceTimersByTimeAsync(4000);
    expect(await page).toBe("/v2/plan B1 ago");
  });

  it("senza accesso non salva il login al posto delle pagine", async () => {
    net.current = server("B1");
    const sw = startWorker(caches, net);
    await sw.message({ type: "KEEP_APP_OFFLINE" });
    net.current = offline;
    const res = await sw.open("/v2/plan");
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("Questa pagina non è salvata sul telefono");
    expect(await body(sw.open("/v2/sos"))).toBe("/v2/sos B1 ospite");
    expect(await body(sw.open("/"))).toBe("/ B1 ospite");
  });

  it("dopo l'uscita restano app, SOS e mappe, non le pagine e i dati dell'account", async () => {
    net.current = server("B1", { user: "ago" });
    const sw = startWorker(caches, net);
    await sw.message({ type: "KEEP_APP_OFFLINE", path: "/v2/gite/7", user: "ago" });
    await (await caches.open(API)).put(`${ORIGIN}/api/v2/routes`, new Response("gite di ago"));
    await (await caches.open(FIELD_CACHE_NAME)).put(DEM, new Response("rilievo"));
    await sw.message({ type: "FORGET_ACCOUNT" });

    net.current = offline;
    for (const p of ["/v2/plan", "/v2/gite/7", "/v2/me"]) expect((await sw.open(p)).status).toBe(503);
    await expect(sw.get(`${ORIGIN}/api/v2/routes`)).rejects.toThrow();
    expect((await sw.open("/v2/sos")).status).toBe(200);
    expect(await sw.get(`${ORIGIN}/_next/static/B1.js`)).toContain("B1.js");
    await sw.message({ type: "OFFLINE_REFRESH" });
    expect(await sw.get(DEM)).toBe("rilievo");
  });

  it("se entra un'altra persona spariscono le pagine della precedente", async () => {
    net.current = server("B1", { user: "ago" });
    const sw = startWorker(caches, net);
    await sw.message({ type: "KEEP_APP_OFFLINE", path: "/v2/gite/7", user: "ago" });
    net.current = server("B1", { user: "ale" });
    await sw.message({ type: "KEEP_APP_OFFLINE", path: "/v2/plan", user: "ale" });
    net.current = offline;
    expect(await body(sw.open("/v2/bike"))).toBe("/v2/bike B1 ale");
    expect((await sw.open("/v2/gite/7")).status).toBe(503);
  });

  it("amministrazione e feed non si salvano", async () => {
    net.current = server("B1", { user: "ago" });
    const sw = startWorker(caches, net);
    for (const p of ["/v2/admin", "/v2/feed"]) {
      await sw.open(p);
      await sw.message({ type: "KEEP_APP_OFFLINE", path: p, user: "ago" });
    }
    expect([...caches.stores.get(SHELL)!.keys()].filter((u) => /admin|feed/.test(u))).toEqual([]);
  });

  it("la pulizia dei file vecchi non tocca quelli che servono ad aprire l'app", async () => {
    net.current = server("B1", { user: "ago" });
    const sw = startWorker(caches, net);
    await sw.message({ type: "KEEP_APP_OFFLINE", path: "/v2/plan", user: "ago" });
    for (let i = 0; i < 520; i++) await sw.get(`${ORIGIN}/_next/static/vecchio-${i}.js`);
    await new Promise((r) => setTimeout(r, 20));
    const files = [...caches.stores.get(STATIC)!.keys()];
    expect(files.length).toBeLessThanOrEqual(440);
    expect(files).toContain(`${ORIGIN}/_next/static/B1.js`);
    expect(files).toContain(`${ORIGIN}/_next/static/comune.js`);
  });
});
