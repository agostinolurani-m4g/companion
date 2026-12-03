/**
 * Scatter procedurale (PURO, deterministico) di alberi / arbusti / massi dentro i poligoni di copertura del
 * suolo (OpenMapTiles `landcover`). Le posizioni NON sono alberi reali: sono generate dentro le aree
 * boschive mappate da OSM con una griglia jitterata e rumore a bassa frequenza (radure).
 *
 * Coordinate in ingresso: unita' tile MVT (0..extent, y verso il basso). Uscita: metri "equatoriali"
 * (Web Mercator, non scalati per cos(lat)) relativi all'angolo NW della tile, x est, y sud.
 */

export const TILE_EXTENT = 4096;
export const EARTH_CIRCUMFERENCE_M = 40075016.686;

/** Metri equatoriali (mercator) per unita' di tile allo zoom z. */
export function unitEquatorM(z: number, extent = TILE_EXTENT): number {
  return EARTH_CIRCUMFERENCE_M / (2 ** z * extent);
}

/** Latitudine (gradi) del centro della tile XYZ. */
export function tileCenterLat(z: number, y: number): number {
  const n = Math.PI - (2 * Math.PI * (y + 0.5)) / 2 ** z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x: number, y: number, seed = 0): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise 2D in [0,1], continuo; coordinate in unita arbitrarie (1 = una cella). */
export function valueNoise2D(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Poligono con buchi: anelli come array piatti [x0,y0,x1,y1,...]; (even-odd) copre i buchi. */
export type Polygon = { rings: number[][]; minX: number; minY: number; maxX: number; maxY: number };

function ringArea(r: number[]): number {
  let s = 0;
  for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) {
    s += r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
  }
  return s / 2;
}

function makePolygon(rings: number[][]): Polygon {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const outer = rings[0];
  for (let i = 0; i < outer.length; i += 2) {
    if (outer[i] < minX) minX = outer[i];
    if (outer[i] > maxX) maxX = outer[i];
    if (outer[i + 1] < minY) minY = outer[i + 1];
    if (outer[i + 1] > maxY) maxY = outer[i + 1];
  }
  return { rings, minX, minY, maxX, maxY };
}

/** Raggruppa gli anelli di una geometria MVT in poligoni (outer + buchi) in base al verso di avvolgimento. */
export function classifyRings(rings: number[][]): Polygon[] {
  const out: number[][][] = [];
  let cur: number[][] | null = null;
  let outerSign = 0;
  for (const r of rings) {
    if (r.length < 6) continue;
    const a = ringArea(r);
    if (a === 0) continue;
    const sign = a > 0 ? 1 : -1;
    if (outerSign === 0) outerSign = sign;
    if (sign === outerSign || !cur) {
      cur = [r];
      out.push(cur);
    } else {
      cur.push(r);
    }
  }
  return out.map(makePolygon);
}

export function pointInPolygon(x: number, y: number, poly: Polygon): boolean {
  if (x < poly.minX || x > poly.maxX || y < poly.minY || y > poly.maxY) return false;
  let inside = false;
  for (const r of poly.rings) {
    const n = r.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = r[i * 2];
      const yi = r[i * 2 + 1];
      const xj = r[j * 2];
      const yj = r[j * 2 + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export type ScatterClass = "wood" | "scrub" | "heath" | "scree" | "rock";

export type ScatterInput = {
  z: number;
  x: number;
  y: number;
  extent?: number;
  areas: { cls: ScatterClass; poly: Polygon }[];
  /** Specchi d'acqua: nessun punto qui dentro. */
  water?: Polygon[];
  /** Moltiplicatore della spaziatura (>1 = piu' rado, per dispositivi deboli). */
  spacingScale?: number;
  /** Tetto istanze per tile (tagliate dopo il rimescolamento: sottocampione uniforme). */
  maxInstances?: number;
};

export const INSTANCE_STRIDE = 8;
/** Stride delle istanze finali sul GPU: [ex, sy, quotaTerreno, altezza, raggio, rotazione, specie, seme, quotaReale]. */
export const FINAL_STRIDE = 9;
/** Zoom delle tile DEM (Mapterhorn) usate per la quota reale. */
export const DEM_ZOOM = 12;
/** Tipi in uscita (indice 2 dello stride). */
export const KIND_TREE = 0;
export const KIND_SHRUB = 1;
export const KIND_BOULDER = 2;

type ClassSpec = { spacingM: number; keep: number; noiseAmp: number; kind: number };
const SPECS: Record<ScatterClass, ClassSpec> = {
  wood: { spacingM: 8, keep: 0.78, noiseAmp: 0.7, kind: KIND_TREE },
  scrub: { spacingM: 9, keep: 0.42, noiseAmp: 0.8, kind: KIND_SHRUB },
  heath: { spacingM: 11, keep: 0.2, noiseAmp: 0.8, kind: KIND_SHRUB },
  scree: { spacingM: 6, keep: 0.4, noiseAmp: 0.7, kind: KIND_BOULDER },
  rock: { spacingM: 13, keep: 0.2, noiseAmp: 0.7, kind: KIND_BOULDER },
};

/**
 * Genera le istanze di una tile. Uscita: Float32Array stride 8
 * [ex, sy, kind, r1, r2, r3, r4, elev]   ex/sy = metri equatoriali dall'angolo NW della tile.
 * `elev` (quota reale s.l.m., m) e' 0 qui: la riempie `attachElevation` nel worker (NaN = DEM non disponibile).
 * r1..r4 sono casuali uniformi [0,1) per dimensione / specie / rotazione / diradamento.
 * L'ordine e' rimescolato: qualsiasi prefisso e' un sottocampione uniforme (LOD per "primi N").
 */
export function scatterTile(input: ScatterInput): Float32Array {
  const extent = input.extent ?? TILE_EXTENT;
  const unit = unitEquatorM(input.z, extent);
  const cosLat = Math.max(0.05, Math.cos((tileCenterLat(input.z, input.y) * Math.PI) / 180));
  const mPerUnit = unit * cosLat; // metri reali per unita' di tile
  const scale = input.spacingScale ?? 1;
  const seed = (Math.imul(input.x, 73856093) ^ Math.imul(input.y, 19349663) ^ Math.imul(input.z, 83492791)) >>> 0;
  const rng = mulberry32(seed);
  const noiseCell = 180 / unit; // cella rumore ~180 m (in unita' tile)
  const nx0 = input.x * (extent / noiseCell);
  const ny0 = input.y * (extent / noiseCell);
  const water = input.water?.filter((w) => w.maxX >= 0 && w.minX <= extent && w.maxY >= 0 && w.minY <= extent) ?? [];

  const buf: number[] = [];
  for (const area of input.areas) {
    const spec = SPECS[area.cls];
    const step = (spec.spacingM * scale) / mPerUnit;
    const poly = area.poly;
    const x0 = Math.max(0, Math.floor(poly.minX / step) * step);
    const y0 = Math.max(0, Math.floor(poly.minY / step) * step);
    const x1 = Math.min(extent, poly.maxX);
    const y1 = Math.min(extent, poly.maxY);
    for (let gy = y0; gy < y1; gy += step) {
      for (let gx = x0; gx < x1; gx += step) {
        const px = gx + (0.1 + 0.8 * rng()) * step;
        const py = gy + (0.1 + 0.8 * rng()) * step;
        const keepRoll = rng();
        const r1 = rng();
        const r2 = rng();
        const r3 = rng();
        const r4 = rng();
        if (px < 0 || py < 0 || px >= extent || py >= extent) continue;
        const n = valueNoise2D(nx0 + (px / extent) * (extent / noiseCell), ny0 + (py / extent) * (extent / noiseCell), 7);
        const p = Math.min(1, Math.max(0, spec.keep + spec.noiseAmp * (n - 0.5) * 1.6));
        if (keepRoll > p) continue;
        if (!pointInPolygon(px, py, poly)) continue;
        let wet = false;
        for (const w of water) {
          if (pointInPolygon(px, py, w)) {
            wet = true;
            break;
          }
        }
        if (wet) continue;
        buf.push(px * unit, py * unit, spec.kind, r1, r2, r3, r4, 0);
      }
    }
  }
  const count = buf.length / INSTANCE_STRIDE;
  // Fisher-Yates sulle istanze (prefisso = sottocampione uniforme)
  const idx = new Uint32Array(count);
  for (let i = 0; i < count; i++) idx[i] = i;
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = idx[i];
    idx[i] = idx[j];
    idx[j] = t;
  }
  const n = Math.min(count, input.maxInstances ?? count);
  const out = new Float32Array(n * INSTANCE_STRIDE);
  for (let i = 0; i < n; i++) {
    const s = idx[i] * INSTANCE_STRIDE;
    for (let k = 0; k < INSTANCE_STRIDE; k++) out[i * INSTANCE_STRIDE + k] = buf[s + k];
  }
  return out;
}

/** Quota del limite del bosco (m s.l.m.) per latitudine, stile Alpi: ~2300 m a 46 N, scende verso nord. */
export function treelineM(latDeg: number): number {
  const a = Math.abs(latDeg);
  const t = a >= 46 ? 2300 - (a - 46) * 85 : 2300 + (46 - a) * 60;
  return Math.min(3900, Math.max(150, t));
}

export type TreeSpecies = 0 | 1 | 2 | 3;
/** 0 abete rosso/bianco, 1 larice, 2 pino cembro/mugo, 3 latifoglia */
export const SPECIES_SPRUCE = 0;
export const SPECIES_LARCH = 1;
export const SPECIES_PINE = 2;
export const SPECIES_BROADLEAF = 3;

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Specie scelta dalla quota (pesi sovrapposti, `roll` in [0,1)). */
export function pickSpecies(elevM: number, treeline: number, roll: number): TreeSpecies {
  const wBroad = 1 - smooth(0.38 * treeline, 0.68 * treeline, elevM);
  const wSpruce = (0.1 + 0.9 * smooth(0.3 * treeline, 0.55 * treeline, elevM)) * (1 - smooth(0.8 * treeline, 0.98 * treeline, elevM));
  const wLarch = 0.9 * smooth(0.62 * treeline, 0.85 * treeline, elevM);
  const wPine = 0.4 * smooth(0.7 * treeline, 0.88 * treeline, elevM);
  const total = wBroad + wSpruce + wLarch + wPine;
  if (total <= 1e-6) return SPECIES_LARCH;
  let r = roll * total;
  if ((r -= wBroad) < 0) return SPECIES_BROADLEAF;
  if ((r -= wSpruce) < 0) return SPECIES_SPRUCE;
  if ((r -= wLarch) < 0) return SPECIES_LARCH;
  return SPECIES_PINE;
}

/** Probabilita' di tenere un albero vicino al limite del bosco (0 sopra). */
export function treelineKeep(elevM: number, treeline: number): number {
  return 1 - smooth(0.86 * treeline, treeline, elevM);
}

/** Altezza (m) e raggio chioma (m) di un albero data specie, quota e casuale r1. */
export function treeDims(species: TreeSpecies, elevM: number, treeline: number, r1: number): { height: number; radius: number } {
  const shrink = smooth(0.55 * treeline, treeline, elevM);
  const base = 26 - 20 * shrink; // 26 m in basso, 6 m al limite
  const height = Math.max(3, base * (0.65 + 0.7 * r1));
  const radius =
    species === SPECIES_BROADLEAF
      ? height * 0.36 + 0.6
      : species === SPECIES_LARCH
        ? height * 0.18 + 0.9
        : species === SPECIES_PINE
          ? height * 0.23 + 1.0
          : height * 0.2 + 1.0;
  return { height, radius };
}

/** Quota (m) da un pixel Terrarium (R*256 + G + B/256 - 32768). */
export function terrariumElev(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Campionamento bilineare di una griglia size x size (u, v in 0..1 sull'intera tile; bordi: clamp).
 * Convenzione di MapLibre (DEMData): il pixel i vale alla coordinata i (non i + 0.5); usarla garantisce che
 * la quota coincida con quella del terreno 3D renderizzato (con -0.5 gli alberi risultavano ~5 m piu' bassi).
 */
export function sampleGrid(grid: ArrayLike<number>, size: number, u: number, v: number): number {
  const px = Math.min(size - 1, Math.max(0, u * size));
  const py = Math.min(size - 1, Math.max(0, v * size));
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(size - 1, x0 + 1);
  const y1 = Math.min(size - 1, y0 + 1);
  const fx = px - x0;
  const fy = py - y0;
  const a = grid[y0 * size + x0];
  const b = grid[y0 * size + x1];
  const c = grid[y1 * size + x0];
  const d = grid[y1 * size + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Tile DEM antenata (zoom `demZoom`) di una tile z/x/y e frazione (u,v) nella tile antenata per una frazione (fx,fy) nella tile. */
export function ancestorUV(z: number, x: number, y: number, fx: number, fy: number, demZoom = DEM_ZOOM): { ax: number; ay: number; u: number; v: number } {
  const sub = 2 ** Math.max(0, z - demZoom);
  const ax = Math.floor(x / sub);
  const ay = Math.floor(y / sub);
  return { ax, ay, u: (x - ax * sub + fx) / sub, v: (y - ay * sub + fy) / sub };
}

/**
 * Scrive la quota reale s.l.m. in `elev` (indice 7) di ogni istanza e scarta quelle sopra il limite del
 * bosco (alberi sopra la fascia di diradamento, arbusti oltre treeline+150 m). I massi restano sempre.
 * `dem` = griglia Terrarium gia' decodificata della tile antenata (null: quota NaN, nessun filtro).
 */
export function attachElevation(
  data: Float32Array,
  z: number,
  x: number,
  y: number,
  dem: { grid: ArrayLike<number>; size: number } | null,
  demZoom = DEM_ZOOM,
): Float32Array {
  const S = INSTANCE_STRIDE;
  const n = data.length / S;
  const fe = EARTH_CIRCUMFERENCE_M / 2 ** z;
  const sub = 2 ** Math.max(0, z - demZoom);
  const ax = Math.floor(x / sub);
  const ay = Math.floor(y / sub);
  const tl = treelineM(tileCenterLat(z, y));
  let w = 0;
  for (let i = 0; i < n; i++) {
    const o = i * S;
    let e = NaN;
    if (dem) e = sampleGrid(dem.grid, dem.size, (x - ax * sub + data[o] / fe) / sub, (y - ay * sub + data[o + 1] / fe) / sub);
    const kind = data[o + 2];
    if (Number.isFinite(e)) {
      if (kind === KIND_TREE && (e >= tl || data[o + 6] > treelineKeep(e, tl))) continue;
      if (kind === KIND_SHRUB && e > tl + 150) continue;
    }
    if (w !== i) for (let k = 0; k < S; k++) data[w * S + k] = data[o + k];
    data[w * S + 7] = e;
    w++;
  }
  return data.slice(0, w * S);
}

/**
 * Specie / taglie / gruppo mesh da quota reale (stride FINAL_STRIDE; z di posa lasciata a 0, la imposta il layout).
 * Gli scartati (sopra il limite del bosco con quota di ripiego) sono rimossi: l'ordine dei rimasti e' preservato.
 * grp: 0 conifere, 1 latifoglie/arbusti, 2 massi.
 */
export function finalizeInstances(raw: Float32Array, treeline: number): { fin: Float32Array; grp: Uint8Array } {
  const count = raw.length / INSTANCE_STRIDE;
  const fin = new Float32Array(count * FINAL_STRIDE);
  const grp = new Uint8Array(count);
  let w = 0;
  for (let i = 0; i < count; i++) {
    const o = i * INSTANCE_STRIDE;
    const eRaw = raw[o + 7];
    const eReal = Number.isFinite(eRaw) ? eRaw : 1500; // DEM assente: quota di ripiego plausibile
    const kind = raw[o + 2];
    const r1 = raw[o + 3];
    const r2 = raw[o + 4];
    const r3 = raw[o + 5];
    const r4 = raw[o + 6];
    let height: number;
    let radius: number;
    let species: number;
    let group: number;
    if (kind === KIND_BOULDER) {
      radius = 0.45 + 2.8 * r1 * r1 * r1;
      height = radius * (0.55 + 0.45 * r2);
      species = 5;
      group = 2;
    } else if (kind === KIND_SHRUB) {
      if (eReal > treeline + 150) continue;
      height = 0.8 + 1.6 * r1;
      radius = 0.9 + 1.3 * r1;
      species = 4;
      group = 1;
    } else {
      if (eReal >= treeline || r4 > treelineKeep(eReal, treeline)) continue;
      const sp = pickSpecies(eReal, treeline, r2);
      const d = treeDims(sp, eReal, treeline, r1);
      height = d.height;
      radius = d.radius;
      species = sp;
      group = sp === SPECIES_BROADLEAF ? 1 : 0;
    }
    const f = w * FINAL_STRIDE;
    fin[f] = raw[o];
    fin[f + 1] = raw[o + 1];
    fin[f + 3] = height;
    fin[f + 4] = radius;
    fin[f + 5] = r3 * Math.PI * 2;
    fin[f + 6] = species;
    fin[f + 7] = r4;
    fin[f + 8] = eReal;
    grp[w] = group;
    w++;
  }
  return { fin: fin.slice(0, w * FINAL_STRIDE), grp: grp.slice(0, w) };
}
