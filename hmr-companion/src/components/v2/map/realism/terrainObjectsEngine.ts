import type { CustomLayerInterface, CustomRenderMethodInput, Map as MaplibreMap } from "maplibre-gl";
import {
  EARTH_CIRCUMFERENCE_M,
  FINAL_STRIDE,
  tileCenterLat,
  treelineM,
} from "@/lib/map/scatter";
import { addBuildings, firstSymbolLayerId, removeBuildings, setBuildingsDark, setBuildingsVisible } from "./buildings";
import { MESH_STRIDE, buildBoulder, buildConifer, buildRound, type MeshData } from "./meshes";
import { seasonFor, type SeasonState } from "./palette";
import { FRAG, SHADOW_FRAG, SHADOW_VERT, VERT } from "./shaders";
import type { WorkerIn, WorkerOut } from "./objects.worker";

/*
 * Alberi / arbusti / massi sul terreno, in 3D e nella vista 2D piatta (dall'alto), con ombre proiettate.
 * ONESTA': le posizioni degli alberi sono generate in modo procedurale dentro le aree boschive mappate da OSM
 * (OpenMapTiles `landcover`), non sono alberi reali singoli.
 * La quota reale di ogni istanza viene dal DEM Mapterhorn z12 campionato nel worker (specie, limite del bosco,
 * neve e taglie non dipendono dal terreno 3D). In 3D la quota di posa = quota reale * esagerazione; in 2D z = 0.
 */

export const OBJECTS_LAYER_ID = "v2-obj-trees";
const TILE_Z = 14;
/** Zoom di attivazione / dissolvenza: 3D (alberi anche sui versanti lontani) e 2D (a z14 un albero e' 1-2 px: rumore). */
const ZOOMS = {
  d3: { min: 13.2, from: 13.4, to: 14.2 },
  d2: { min: 14.2, from: 14.3, to: 15.0 },
};
const TILEJSON = "https://tiles.openfreemap.org/planet";
/** Stessa sorgente DEM del terreno 3D (Mapterhorn terrarium, z <= 12). */
const DEM_URL = "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp";
/** Pattern "alberelli" disegnato a mano dello stile Swiss: sostituito dagli alberi veri. */
const PATTERN_LAYER = "landcover-wood-trees";
// sole da NW (azimut 315, altezza 40): ombra verso SE
const SUN_ALT = (40 * Math.PI) / 180;

type Budget = { cap: number; ring: number; spacingScale: number; maxPerTile: number; cacheMax: number };

function deviceBudget(): Budget {
  let coarse = false;
  try {
    coarse = window.matchMedia("(pointer: coarse)").matches;
  } catch {
    /* ignore */
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const weak = coarse || (nav.deviceMemory ?? 8) <= 4 || (nav.hardwareConcurrency ?? 8) <= 4;
  const devCap = process.env.NODE_ENV !== "production" ? (window as unknown as { __v2objCap?: number }).__v2objCap : undefined;
  const b: Budget = weak
    ? { cap: 20000, ring: 1, spacingScale: 1.5, maxPerTile: 9000, cacheMax: 12 }
    : { cap: 45000, ring: 2, spacingScale: 1, maxPerTile: 16000, cacheMax: 30 };
  if (devCap) b.cap = devCap;
  return b;
}

type GroupGpu = { buf: WebGLBuffer | null; count: number };

type Tile = {
  key: string;
  x: number;
  y: number;
  ox: number; // angolo NW, mercator 0..1
  oy: number;
  cx: number; // centro, mercator
  cy: number;
  lat: number;
  k: number; // 1/cos(lat)
  treeline: number;
  received: boolean; // risposta del worker arrivata (anche vuota)
  requested: boolean;
  demOk: boolean;
  final: Float32Array | null; // stride FINAL_STRIDE (dal worker: specie/taglie gia' calcolate)
  grp: Uint8Array | null; // gruppo mesh (0 conifere, 1 latifoglie/arbusti, 2 massi), 255 = scartato
  cls: Uint8Array | null; // gruppo effettivo (255/254 = non disegnare)
  layoutKey: number; // modalita' (2D/3D+esagerazione) con cui e' stata posata
  groups: GroupGpu[];
  total: number;
  lastUsed: number;
  dist: number; // m dal centro mappa
  f: number; // frazione istanze disegnate nel frame corrente (LOD distanza * scala globale)
};

type MeshGpu = { vao: WebGLVertexArrayObject; vbo: WebGLBuffer; vertices: number };

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export type EngineOptions = { snowlineM: number | null; dark: boolean };

export class TerrainObjectsEngine implements CustomLayerInterface {
  readonly id = OBJECTS_LAYER_ID;
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;

  private map: MaplibreMap;
  private opts: EngineOptions;
  private budget = deviceBudget();
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private shProg: WebGLProgram | null = null;
  private shVao: WebGLVertexArrayObject | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private shLoc: Record<string, WebGLUniformLocation | null> = {};
  private attr: Record<string, number> = {};
  private shAttr: Record<string, number> = {};
  private meshes: MeshGpu[] = []; // conifer0, conifer1, round0, round1, boulder
  private tiles = new Map<string, Tile>();
  private worker: Worker | null = null;
  private inflight = new Set<string>();
  private disposed = false;
  private season: SeasonState;
  private seasonAt = 0;
  private mvp = new Float32Array(16);
  private moveTimer = 0;
  private lastUpdate = 0;
  private relayoutTimer = 0;
  private listeners: [string, (...a: never[]) => void][] = [];
  private patternHidden = false;
  // modalita' di posa: 2D (z = 0) o 3D (z = quota reale * esagerazione)
  private is3d = false;
  private exag = 1;
  private modeKey = 0;
  private vis: Tile[] = [];
  // perfomance adattiva
  private perfScale = 0.7; // parte prudente, cresce se i frame sono buoni
  private lastDrawn = 0;
  private lastShadowTiles = 0;
  private layoutQueue: Tile[] = [];
  private queueRaf = 0;
  private lastFrame = 0;
  private emaDt = 16;
  private emaN = 0;
  private goodStreak = 0;

  constructor(map: MaplibreMap, opts: EngineOptions) {
    this.map = map;
    this.opts = opts;
    this.season = seasonFor(new Date(), map.getCenter().lat);
    this.readMode();
  }

  /* ───────────────────────────── ciclo di vita ───────────────────────────── */

  start(): void {
    const map = this.map;
    try {
      map.addLayer(this, firstSymbolLayerId(map));
    } catch (e) {
      console.warn("[objects3d] custom layer non aggiunto", e);
      return;
    }
    addBuildings(map, this.opts.dark, this.is3d || map.getPitch() > 20);
    this.setPattern(false);
    if (process.env.NODE_ENV !== "production") (window as unknown as { __v2obj?: unknown }).__v2obj = this;
    const on = (ev: string, fn: (...a: never[]) => void) => {
      (map as unknown as { on(e: string, f: unknown): void }).on(ev, fn);
      this.listeners.push([ev, fn]);
    };
    on("pitchend", () => this.syncBuildings());
    on("move", () => this.scheduleUpdate(false));
    on("moveend", () => this.scheduleUpdate(true));
    on("zoomend", () => this.scheduleUpdate(true));
    on("terrain", () => this.scheduleRelayout(30));
    // stile ricaricato sotto lo stesso engine: il pattern a mano torna visibile, rinascondilo
    on("styledata", () => {
      if (!this.disposed && !this.patternHidden) this.setPattern(false);
    });
    this.scheduleUpdate(true);
  }

  /** Edifici estrusi solo in 3D / inclinato. */
  private syncBuildings(): void {
    if (this.disposed) return;
    setBuildingsVisible(this.map, this.is3d || this.map.getPitch() > 20);
  }

  /** Mostra / nasconde il pattern "alberelli" del tema Swiss (esiste solo sulla base topo). */
  private setPattern(visible: boolean): void {
    const map = this.map;
    try {
      if (!map.getLayer(PATTERN_LAYER)) {
        this.patternHidden = false;
        return;
      }
      map.setLayoutProperty(PATTERN_LAYER, "visibility", visible ? "visible" : "none");
      this.patternHidden = !visible;
    } catch {
      /* stile in ricarica */
    }
  }

  /** Diagnostica (dev). */
  stats(): Record<string, unknown> {
    const tiles = Array.from(this.tiles.values()).map((t) => ({ k: t.key, raw: t.final ? t.final.length / FINAL_STRIDE : null, total: t.total, dem: t.demOk, d: Math.round(t.dist) }));
    return { gl: !!this.gl, prog: !!this.prog, worker: !!this.worker, is3d: this.is3d, exag: this.exag, perf: this.perfScale, ema: this.emaDt, drawn: this.lastDrawn, shadowTiles: this.lastShadowTiles, visTiles: this.vis.length, queue: this.layoutQueue.length, patternHidden: this.patternHidden, tiles };
  }

  setOptions(o: EngineOptions): void {
    const changedSnow = o.snowlineM !== this.opts.snowlineM;
    const darkChanged = o.dark !== this.opts.dark;
    this.opts = o;
    if (darkChanged) setBuildingsDark(this.map, o.dark);
    if (changedSnow || darkChanged) this.map.triggerRepaint();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const map = this.map;
    for (const [ev, fn] of this.listeners) {
      try {
        (map as unknown as { off(e: string, f: unknown): void }).off(ev, fn);
      } catch {
        /* ignore */
      }
    }
    this.listeners = [];
    window.clearTimeout(this.moveTimer);
    window.clearTimeout(this.relayoutTimer);
    if (this.queueRaf) cancelAnimationFrame(this.queueRaf);
    this.queueRaf = 0;
    this.layoutQueue = [];
    this.worker?.terminate();
    this.worker = null;
    try {
      if (map.getLayer(this.id)) map.removeLayer(this.id);
    } catch {
      /* stile gia' ricaricato */
    }
    this.setPattern(true);
    removeBuildings(map);
    this.freeGl();
    this.tiles.clear();
  }

  /* ───────────────────────────── CustomLayerInterface ───────────────────────────── */

  onAdd(_map: MaplibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    if (typeof WebGL2RenderingContext === "undefined" || !(gl instanceof WebGL2RenderingContext)) {
      console.warn("[objects3d] WebGL2 non disponibile: alberi disattivati");
      return;
    }
    this.gl = gl;
    try {
      this.initGl(gl);
    } catch (e) {
      console.warn("[objects3d] init GL fallita", e);
      this.freeGl();
    }
  }

  onRemove(): void {
    this.freeGl();
  }

  private initGl(gl: WebGL2RenderingContext): void {
    const compile = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const link = (vs: string, fs: string): WebGLProgram => {
      const p = gl.createProgram()!;
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
      return p;
    };
    const p = link(VERT, FRAG);
    this.prog = p;
    for (const n of [
      "u_mvp", "u_k", "u_scale", "u_wScale", "u_pal", "u_sun", "u_sunCol", "u_skyAmb", "u_gndAmb", "u_fogCol",
      "u_fogRange", "u_fogMax", "u_fade", "u_broadLeaf", "u_larchLeaf", "u_snow", "u_snowOn",
    ]) {
      this.loc[n] = gl.getUniformLocation(p, n);
    }
    for (const n of ["a_pos", "a_nrm", "a_part", "a_ipos", "a_idim", "a_iseed", "a_ielev"]) this.attr[n] = gl.getAttribLocation(p, n);
    const defs: MeshData[] = [buildConifer(0), buildConifer(1), buildRound(0), buildRound(1), buildBoulder()];
    this.meshes = defs.map((m) => this.makeMesh(gl, m));

    const sp = link(SHADOW_VERT, SHADOW_FRAG);
    this.shProg = sp;
    for (const n of ["u_mvp", "u_k", "u_scale", "u_fade", "u_sdir", "u_slen", "u_lift", "u_broadLeaf", "u_larchLeaf", "u_shCol", "u_shAlpha"]) {
      this.shLoc[n] = gl.getUniformLocation(sp, n);
    }
    for (const n of ["a_ipos", "a_idim", "a_iseed"]) this.shAttr[n] = gl.getAttribLocation(sp, n);
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    for (const n of ["a_ipos", "a_idim", "a_iseed"]) {
      gl.enableVertexAttribArray(this.shAttr[n]);
      gl.vertexAttribDivisor(this.shAttr[n], 1);
    }
    gl.bindVertexArray(null);
    this.shVao = vao;
  }

  private makeMesh(gl: WebGL2RenderingContext, m: MeshData): MeshGpu {
    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
    const stride = MESH_STRIDE * 4;
    const a = this.attr;
    gl.enableVertexAttribArray(a.a_pos);
    gl.vertexAttribPointer(a.a_pos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(a.a_nrm);
    gl.vertexAttribPointer(a.a_nrm, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(a.a_part);
    gl.vertexAttribPointer(a.a_part, 1, gl.FLOAT, false, stride, 24);
    for (const n of ["a_ipos", "a_idim", "a_iseed", "a_ielev"]) {
      gl.enableVertexAttribArray(a[n]);
      gl.vertexAttribDivisor(a[n], 1);
    }
    gl.bindVertexArray(null);
    return { vao, vbo, vertices: m.vertices };
  }

  private freeGl(): void {
    const gl = this.gl;
    if (gl) {
      for (const t of this.tiles.values()) {
        for (const g of t.groups) if (g.buf) gl.deleteBuffer(g.buf);
        t.groups = [];
        t.total = 0;
      }
      for (const m of this.meshes) {
        gl.deleteVertexArray(m.vao);
        gl.deleteBuffer(m.vbo);
      }
      if (this.prog) gl.deleteProgram(this.prog);
      if (this.shProg) gl.deleteProgram(this.shProg);
      if (this.shVao) gl.deleteVertexArray(this.shVao);
    }
    this.meshes = [];
    this.prog = null;
    this.shProg = null;
    this.shVao = null;
    this.gl = null;
  }

  /* ───────────────────────────── modalita' 2D / 3D ───────────────────────────── */

  /** Aggiorna `is3d` / `exag` dal terreno attuale; true se la modalita' di posa e' cambiata. */
  private readMode(): boolean {
    const terr = this.map.getTerrain();
    const is3d = !!terr;
    const exag = terr?.exaggeration ?? 1;
    const key = is3d ? 1 + exag : 0;
    const changed = key !== this.modeKey;
    this.is3d = is3d;
    this.exag = exag;
    this.modeKey = key;
    return changed;
  }

  private zooms(): { min: number; from: number; to: number } {
    return this.is3d ? ZOOMS.d3 : ZOOMS.d2;
  }

  /** Riposa tutte le tile in cache con la modalita' corrente (a fette di tempo). */
  private scheduleRelayout(delay: number): void {
    if (this.disposed) return;
    window.clearTimeout(this.relayoutTimer);
    this.relayoutTimer = window.setTimeout(() => this.relayoutSlice(), delay);
  }

  private relayoutSlice(): void {
    if (this.disposed) return;
    this.readMode();
    const t0 = performance.now();
    const list = Array.from(this.tiles.values())
      .filter((t) => t.final && t.layoutKey !== this.modeKey)
      .sort((a, b) => a.dist - b.dist);
    for (const t of list) {
      if (performance.now() - t0 > 10) {
        this.scheduleRelayout(8);
        break;
      }
      this.layout(t);
    }
    this.map.triggerRepaint();
    this.update();
  }

  /* ───────────────────────────── tile: richiesta / cache ───────────────────────────── */

  private scheduleUpdate(final: boolean): void {
    if (this.disposed) return;
    const now = performance.now();
    if (final) {
      window.clearTimeout(this.moveTimer);
      this.moveTimer = window.setTimeout(() => this.update(), 60);
    } else if (now - this.lastUpdate > 400 && !this.moveTimer) {
      this.moveTimer = window.setTimeout(() => {
        this.moveTimer = 0;
        this.update();
      }, 0);
    }
  }

  private active(): boolean {
    return this.map.getZoom() >= this.zooms().min;
  }

  private update(): void {
    this.moveTimer = 0;
    if (this.disposed) return;
    if (this.readMode()) this.scheduleRelayout(0);
    this.syncBuildings();
    this.lastUpdate = performance.now();
    if (!this.active() || !this.gl) {
      // niente lavoro fuori dallo zoom utile: annulla le richieste in corso
      for (const k of this.inflight) this.worker?.postMessage({ type: "cancel", key: k });
      for (const k of this.inflight) {
        const t = this.tiles.get(k);
        if (t) t.requested = false;
      }
      this.inflight.clear();
      return;
    }
    const map = this.map;
    const c = map.getCenter();
    const mx = (c.lng + 180) / 360;
    const sinLat = Math.sin((c.lat * Math.PI) / 180);
    const my = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
    const n = 2 ** TILE_Z;
    // con inclinazione elevata la vista si estende davanti al centro: sposta il fuoco nella direzione del bearing
    const pitch = map.getPitch();
    const bearing = (map.getBearing() * Math.PI) / 180;
    const bias = pitch > 45 ? ((pitch - 45) / 40) * 0.9 : 0;
    const fx = mx * n + Math.sin(bearing) * bias;
    const fy = my * n - Math.cos(bearing) * bias;
    const cosLat = Math.cos((c.lat * Math.PI) / 180);
    const tileM = (EARTH_CIRCUMFERENCE_M / n) * cosLat;
    // 2D piatto a zoom alto: il rettangolo visibile e' piccolo, bastano le tile vicine
    const R = this.is3d || pitch > 30 || map.getZoom() < 15.2 ? this.budget.ring : 1;
    const tx0 = Math.floor(fx);
    const ty0 = Math.floor(fy);
    const wanted: Tile[] = [];
    const now = performance.now();
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const x = tx0 + dx;
        const y = ty0 + dy;
        if (y < 0 || y >= n) continue;
        const xw = ((x % n) + n) % n;
        const key = `${xw}/${y}`;
        let t = this.tiles.get(key);
        if (!t) {
          t = this.newTile(key, xw, y);
          this.tiles.set(key, t);
        }
        t.lastUsed = now;
        t.dist = Math.hypot(x + 0.5 - fx, y + 0.5 - fy) * tileM;
        wanted.push(t);
      }
    }
    wanted.sort((a, b) => a.dist - b.dist);
    // annulla richieste fuori dal set
    const wantedKeys = new Set(wanted.map((t) => t.key));
    for (const k of Array.from(this.inflight)) {
      if (!wantedKeys.has(k)) {
        this.worker?.postMessage({ type: "cancel", key: k });
        this.inflight.delete(k);
        const t = this.tiles.get(k);
        if (t) t.requested = false;
      }
    }
    this.ensureWorker();
    this.requestTiles(wanted);
    this.evict();
    this.map.triggerRepaint();
  }

  private newTile(key: string, x: number, y: number): Tile {
    const n = 2 ** TILE_Z;
    const lat = tileCenterLat(TILE_Z, y);
    return {
      key, x, y,
      ox: x / n, oy: y / n, cx: (x + 0.5) / n, cy: (y + 0.5) / n,
      lat,
      k: 1 / Math.max(0.05, Math.cos((lat * Math.PI) / 180)),
      treeline: treelineM(lat),
      received: false, requested: false, demOk: false, final: null, grp: null, cls: null, layoutKey: -1,
      groups: [], total: 0, lastUsed: performance.now(), dist: 0, f: 0,
    };
  }

  private ensureWorker(): void {
    if (this.worker || this.disposed) return;
    try {
      const w = new Worker(new URL("./objects.worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (ev: MessageEvent<WorkerOut>) => this.onWorker(ev.data);
      w.onerror = (e) => console.warn("[objects3d] worker error", e.message);
      const init: WorkerIn = {
        type: "init",
        tilejsonUrl: TILEJSON,
        demUrl: DEM_URL,
        spacingScale: this.budget.spacingScale,
        maxPerTile: this.budget.maxPerTile,
      };
      w.postMessage(init);
      this.worker = w;
    } catch (e) {
      console.warn("[objects3d] worker non creato", e);
    }
  }

  private requestTiles(wanted: Tile[]): void {
    if (!this.worker) return;
    for (const t of wanted) {
      if (this.inflight.size >= 3) return;
      if (t.received || t.requested) continue;
      t.requested = true;
      this.inflight.add(t.key);
      this.worker.postMessage({ type: "tile", key: t.key, z: TILE_Z, x: t.x, y: t.y } satisfies WorkerIn);
    }
  }

  private onWorker(m: WorkerOut): void {
    if (this.disposed || m.type !== "tile") return;
    this.inflight.delete(m.key);
    const t = this.tiles.get(m.key);
    if (t) {
      t.requested = false;
      t.received = true;
      t.demOk = m.demOk === true;
      if (m.data && m.grp && m.data.length > 0) {
        t.final = m.data;
        t.grp = m.grp;
        t.cls = new Uint8Array(m.grp.length);
        // posa + upload: al massimo una tile per frame (niente picchi sul main thread)
        this.layoutQueue.push(t);
        this.pumpQueue();
      }
    }
    // prossime tile piu' vicine
    const wanted = Array.from(this.tiles.values())
      .filter((x) => !x.received && !x.requested && performance.now() - x.lastUsed < 1500)
      .sort((a, b) => a.dist - b.dist);
    this.requestTiles(wanted);
  }

  private pumpQueue(): void {
    if (this.queueRaf || this.disposed) return;
    this.queueRaf = requestAnimationFrame(() => {
      this.queueRaf = 0;
      if (this.disposed) return;
      // la piu' vicina per prima
      let bi = -1;
      for (let i = 0; i < this.layoutQueue.length; i++) {
        if (this.tiles.get(this.layoutQueue[i].key) !== this.layoutQueue[i]) continue;
        if (bi < 0 || this.layoutQueue[i].dist < this.layoutQueue[bi].dist) bi = i;
      }
      if (bi >= 0) {
        const t = this.layoutQueue[bi];
        this.readMode();
        this.layout(t);
        this.map.triggerRepaint();
      }
      this.layoutQueue = bi >= 0 ? this.layoutQueue.filter((_, i) => i !== bi) : [];
      if (this.layoutQueue.length > 0) this.pumpQueue();
    });
  }

  private evict(): void {
    if (this.tiles.size <= this.budget.cacheMax) return;
    const list = Array.from(this.tiles.values()).sort((a, b) => a.lastUsed - b.lastUsed);
    const gl = this.gl;
    for (const t of list) {
      if (this.tiles.size <= this.budget.cacheMax) break;
      if (performance.now() - t.lastUsed < 1500) continue;
      if (gl) for (const g of t.groups) if (g.buf) gl.deleteBuffer(g.buf);
      this.tiles.delete(t.key);
      if (t.requested) {
        this.inflight.delete(t.key);
        this.worker?.postMessage({ type: "cancel", key: t.key });
      }
    }
  }

  /* ───────────────────────────── istanze: dimensioni, specie, posa ───────────────────────────── */

  /** Posa verticale (2D: piano z = 0; 3D: quota reale * esagerazione) e carica sul GPU. */
  private layout(t: Tile): void {
    if (!t.final || !t.grp || !t.cls) return;
    const fin = t.final;
    const grp = t.grp;
    const cls = t.cls;
    const count = grp.length;
    const is3d = this.is3d;
    const exag = this.exag;
    const slow = is3d && !t.demOk; // DEM mancante: interroga il terreno renderizzato (lento, raro)
    for (let i = 0; i < count; i++) {
      const g = grp[i];
      if (g === 255) {
        cls[i] = 255;
        continue;
      }
      const f = i * FINAL_STRIDE;
      if (!is3d) {
        fin[f + 2] = 0;
        cls[i] = g;
      } else if (!slow) {
        fin[f + 2] = fin[f + 8] * exag;
        cls[i] = g;
      } else {
        const mx = t.ox + fin[f] / EARTH_CIRCUMFERENCE_M;
        const my = t.oy + fin[f + 1] / EARTH_CIRCUMFERENCE_M;
        const lng = mx * 360 - 180;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI;
        const q = this.map.queryTerrainElevation([lng, lat]);
        if (q === null || !Number.isFinite(q)) {
          cls[i] = 254;
        } else {
          fin[f + 2] = q;
          fin[f + 8] = q / exag;
          cls[i] = g;
        }
      }
    }
    t.layoutKey = this.modeKey;
    this.upload(t);
  }

  /** Ordina per gruppo mesh (conteggio) e carica sul GPU. Ordine interno preservato: prefisso = sottocampione. */
  private upload(t: Tile): void {
    const gl = this.gl;
    if (!gl || !t.final || !t.cls) return;
    const counts = [0, 0, 0];
    const cls = t.cls;
    for (let i = 0; i < cls.length; i++) if (cls[i] < 3) counts[cls[i]]++;
    const outs = counts.map((c) => new Float32Array(c * FINAL_STRIDE));
    const pos = [0, 0, 0];
    const fin = t.final;
    for (let i = 0; i < cls.length; i++) {
      const g = cls[i];
      if (g > 2) continue;
      outs[g].set(fin.subarray(i * FINAL_STRIDE, i * FINAL_STRIDE + FINAL_STRIDE), pos[g]);
      pos[g] += FINAL_STRIDE;
    }
    if (t.groups.length === 0) t.groups = [0, 1, 2].map(() => ({ buf: gl.createBuffer(), count: 0 }));
    let total = 0;
    for (let g = 0; g < 3; g++) {
      gl.bindBuffer(gl.ARRAY_BUFFER, t.groups[g].buf);
      gl.bufferData(gl.ARRAY_BUFFER, outs[g], gl.DYNAMIC_DRAW);
      t.groups[g].count = counts[g];
      total += counts[g];
    }
    t.total = total;
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  /* ───────────────────────────── render ───────────────────────────── */

  /** Test di visibilita' (bounding box della tile in clip space, margine 6%); conservativo se un angolo e' dietro la camera. */
  private tileVisible(m: ArrayLike<number>, t: Tile, zTopM: number): boolean {
    const s = 1 / 2 ** TILE_Z;
    const zt = (zTopM * t.k) / EARTH_CIRCUMFERENCE_M;
    let allL = true;
    let allR = true;
    let allB = true;
    let allT = true;
    for (let c = 0; c < 8; c++) {
      const x = t.ox + (c & 1 ? s : 0);
      const y = t.oy + (c & 2 ? s : 0);
      const z = c & 4 ? zt : 0;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0) return true;
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const lim = w * 1.06;
      if (cx >= -lim) allL = false;
      if (cx <= lim) allR = false;
      if (cy >= -lim) allB = false;
      if (cy <= lim) allT = false;
    }
    return !(allL || allR || allB || allT);
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    if (!this.prog || !this.shProg || this.gl !== gl || this.disposed) return;
    const map = this.map;
    if (this.readMode()) this.scheduleRelayout(0);
    const zoom = map.getZoom();
    const zr = this.zooms();
    const fade = smoothstep(zr.from, zr.to, zoom);
    if (fade <= 0.01) return;
    const g2 = gl as WebGL2RenderingContext;

    // misura frame e adatta la densita'
    const now = performance.now();
    const dt = now - this.lastFrame;
    this.lastFrame = now;
    const fixedPerf = process.env.NODE_ENV !== "production" && (window as unknown as { __v2objFixed?: boolean }).__v2objFixed;
    if (dt > 0 && dt < 250 && !fixedPerf) {
      this.emaDt = this.emaDt * 0.94 + dt * 0.06;
      if (++this.emaN >= 60) {
        this.emaN = 0;
        if (this.emaDt > 34 && this.perfScale > 0.15) {
          this.perfScale = Math.max(0.15, this.perfScale * 0.7);
          this.goodStreak = 0;
        } else if (this.emaDt < 20 && this.perfScale < 1) {
          if (++this.goodStreak >= 4) {
            this.perfScale = Math.min(1, this.perfScale * 1.25);
            this.goodStreak = 0;
          }
        } else this.goodStreak = 0;
      }
    }

    // stagione (ricalcolata solo quando cambia il giorno)
    if (now - this.seasonAt > 60000) {
      this.seasonAt = now;
      this.season = seasonFor(new Date(), map.getCenter().lat);
    }

    const m = args.defaultProjectionData.mainMatrix as unknown as ArrayLike<number>;
    const pitch = map.getPitch();
    const is3d = this.is3d;
    const thin = is3d || pitch > 30;
    const zTop = is3d ? 4500 * this.exag : 120;

    // tile visibili + LOD: frazione di istanze per tile in base alla distanza (solo 3D / inclinato), poi cap globale
    const vis = this.vis;
    vis.length = 0;
    const caps = this.budget.cap * this.perfScale;
    let wantedTotal = 0;
    for (const t of this.tiles.values()) {
      if (t.total === 0 || t.layoutKey !== this.modeKey) continue;
      if (!this.tileVisible(m, t, zTop)) continue;
      t.f = thin ? 1 - 0.8 * smoothstep(900, 4200, t.dist) : 1;
      vis.push(t);
      wantedTotal += t.total * t.f;
    }
    this.lastDrawn = 0;
    this.lastShadowTiles = 0;
    if (vis.length === 0) return;
    const globalScale = wantedTotal > caps ? caps / wantedTotal : 1;

    const dark = this.opts.dark;
    const c = map.getCenter();
    const cosLat = Math.cos((c.lat * Math.PI) / 180);
    const S = 1 / EARTH_CIRCUMFERENCE_M;
    const mvp = this.mvp;
    const st = FINAL_STRIDE * 4;

    /* ── pass 1: ombre proiettate (quad a terra, blend premoltiplicato, niente scrittura della profondita') ── */
    const sl = this.shLoc;
    const sa = this.shAttr;
    g2.useProgram(this.shProg);
    g2.enable(g2.DEPTH_TEST);
    g2.depthFunc(g2.LEQUAL);
    g2.depthMask(false);
    g2.enable(g2.BLEND);
    g2.blendFunc(g2.ONE, g2.ONE_MINUS_SRC_ALPHA);
    g2.disable(g2.CULL_FACE);
    g2.uniform2f(sl.u_sdir, 0.7071, 0.7071); // SE: opposto al sole (NW)
    g2.uniform1f(sl.u_slen, 1 / Math.tan(SUN_ALT));
    g2.uniform1f(sl.u_lift, is3d ? 1.2 : 0.35);
    g2.uniform1f(sl.u_fade, fade);
    g2.uniform1f(sl.u_broadLeaf, this.season.broadLeaf);
    g2.uniform1f(sl.u_larchLeaf, this.season.larchLeaf);
    g2.uniform3f(sl.u_shCol, dark ? 0.0 : 0.03, dark ? 0.02 : 0.05, dark ? 0.05 : 0.1);
    const shA = dark ? 0.24 : 0.4;
    g2.bindVertexArray(this.shVao);
    for (const t of vis) {
      const f = t.f * globalScale;
      if (f <= 0.005) continue;
      // ombre lontane in 3D sono sub-pixel: dissolvi tra 1800 e 2500 m e salta oltre
      const shFade = thin ? 1 - smoothstep(1800, 2500, t.dist) : 1;
      if (shFade <= 0.01) continue;
      g2.uniform1f(sl.u_shAlpha, shA * shFade);
      this.lastShadowTiles++;
      this.setMvp(mvp, m, S, t);
      g2.uniformMatrix4fv(sl.u_mvp, false, mvp);
      g2.uniform1f(sl.u_k, t.k);
      g2.uniform1f(sl.u_scale, Math.min(1.7, 1 / Math.sqrt(Math.max(0.05, f))));
      for (let g = 0; g < 3; g++) {
        const grp = t.groups[g];
        if (!grp || grp.count === 0 || !grp.buf) continue;
        const n = Math.floor(grp.count * f);
        if (n <= 0) continue;
        g2.bindBuffer(g2.ARRAY_BUFFER, grp.buf);
        g2.vertexAttribPointer(sa.a_ipos, 3, g2.FLOAT, false, st, 0);
        g2.vertexAttribPointer(sa.a_idim, 4, g2.FLOAT, false, st, 12);
        g2.vertexAttribPointer(sa.a_iseed, 1, g2.FLOAT, false, st, 28);
        g2.drawArraysInstanced(g2.TRIANGLES, 0, 6, n);
      }
    }

    /* ── pass 2: alberi / arbusti / massi ── */
    const loc = this.loc;
    const a = this.attr;
    g2.useProgram(this.prog);
    g2.depthMask(true);
    g2.disable(g2.BLEND);
    g2.uniform3fv(loc.u_pal, this.season.palette);
    // sole da NW (azimut 315, altezza 40): x est, y sud, z su
    g2.uniform3f(loc.u_sun, -0.7071 * Math.cos(SUN_ALT), -0.7071 * Math.cos(SUN_ALT), Math.sin(SUN_ALT));
    if (dark) {
      g2.uniform3f(loc.u_sunCol, 0.3, 0.32, 0.4);
      g2.uniform3f(loc.u_skyAmb, 0.22, 0.26, 0.36);
      g2.uniform3f(loc.u_gndAmb, 0.1, 0.1, 0.12);
      g2.uniform3f(loc.u_fogCol, 0.067, 0.102, 0.173);
    } else {
      g2.uniform3f(loc.u_sunCol, 0.82, 0.74, 0.6);
      g2.uniform3f(loc.u_skyAmb, 0.46, 0.53, 0.64);
      g2.uniform3f(loc.u_gndAmb, 0.24, 0.23, 0.2);
      g2.uniform3f(loc.u_fogCol, 0.918, 0.941, 0.965);
    }
    g2.uniform2f(loc.u_fogRange, 2500, 9500);
    // dall'alto (pitch ~0) niente nebbia atmosferica: tinta uniforme su tutta la mappa
    g2.uniform1f(loc.u_fogMax, 0.8 * smoothstep(5, 35, pitch));
    g2.uniform1f(loc.u_fade, fade);
    g2.uniform1f(loc.u_broadLeaf, this.season.broadLeaf);
    g2.uniform1f(loc.u_larchLeaf, this.season.larchLeaf);
    // la quota nello shader e' reale (a_ielev): linea neve in metri reali
    g2.uniform1f(loc.u_snow, this.opts.snowlineM ?? 0);
    g2.uniform1f(loc.u_snowOn, this.opts.snowlineM === null ? 0 : 1);
    // metri per unita' di clip.w: w e' in pixel di mondo (512 * 2^zoom per giro equatoriale)
    g2.uniform1f(loc.u_wScale, (EARTH_CIRCUMFERENCE_M * cosLat) / (512 * 2 ** zoom));

    for (const t of vis) {
      const f = t.f * globalScale;
      if (f <= 0.005) continue;
      this.setMvp(mvp, m, S, t);
      g2.uniformMatrix4fv(loc.u_mvp, false, mvp);
      g2.uniform1f(loc.u_k, t.k);
      g2.uniform1f(loc.u_scale, Math.min(1.7, 1 / Math.sqrt(Math.max(0.05, f))));
      // dettaglio alto: 3D vicino alla camera; 2D a zoom alto (pochi alberi in vista, ben visibili)
      const near = (is3d ? t.dist < 700 : zoom >= 15.8) ? 0 : 1;
      for (let g = 0; g < 3; g++) {
        const grp = t.groups[g];
        if (!grp || grp.count === 0 || !grp.buf) continue;
        const n = Math.floor(grp.count * f);
        if (n <= 0) continue;
        const mesh = this.meshes[g === 2 ? 4 : g * 2 + near];
        g2.bindVertexArray(mesh.vao);
        g2.bindBuffer(g2.ARRAY_BUFFER, grp.buf);
        g2.vertexAttribPointer(a.a_ipos, 3, g2.FLOAT, false, st, 0);
        g2.vertexAttribPointer(a.a_idim, 4, g2.FLOAT, false, st, 12);
        g2.vertexAttribPointer(a.a_iseed, 1, g2.FLOAT, false, st, 28);
        g2.vertexAttribPointer(a.a_ielev, 1, g2.FLOAT, false, st, 32);
        g2.drawArraysInstanced(g2.TRIANGLES, 0, mesh.vertices, n);
        this.lastDrawn += n;
      }
    }
    g2.bindVertexArray(null);
    g2.bindBuffer(g2.ARRAY_BUFFER, null);
  }

  /** M = mainMatrix * T(origine tile) * S (metri equatoriali locali -> mercator). */
  private setMvp(out: Float32Array, m: ArrayLike<number>, S: number, t: Tile): void {
    for (let r = 0; r < 4; r++) {
      out[r] = m[r] * S;
      out[4 + r] = m[4 + r] * S;
      out[8 + r] = m[8 + r] * S;
      out[12 + r] = m[r] * t.ox + m[4 + r] * t.oy + m[12 + r];
    }
  }
}
