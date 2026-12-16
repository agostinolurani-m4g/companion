/**
 * Esposizione valanghiva di una traccia, dal modello fisico sul DEM.
 *
 * Per ogni punto della traccia risponde a tre domande distinte:
 *  1. SONO in una zona di distacco? (appartenenza alla zona, pendenza del punto più ripido)
 *  2. Cosa può arrivarmi DA MONTE? Si instradano tutte le zone di distacco dell'area
 *     (Flow-Py, D'Amboise et al. 2022) e si legge nel punto: da quale zona, dislivello,
 *     distanza, altezza della linea d'energia → velocità e pressione d'impatto.
 *  3. Se il pendio parte SOTTO di me, dove finisco? Si instrada un distacco dal punto e si
 *     segue il percorso principale: lunghezza e dislivello della corsa, velocità (PCM),
 *     trappole del terreno (canale, salto di roccia, arresto brusco in piano).
 *
 * È un modello del TERRENO: non conosce il manto nevoso. Dice dove una valanga può
 * staccarsi e arrivare, non se oggi si stacca.
 */
import { alphaBeta, runPCM, DYNAMICS_PARAMS } from "@/lib/avalanche-sim/dynamics";
import { mainPath, routeAll, routeRelease, velocityFromZDelta, type FlowField, type FlowOptions } from "@/lib/avalanche-sim/flow";
import { lngLatToCell, type ElevGrid } from "@/lib/avalanche-sim/grid";
import { findReleaseAreas, type ReleaseOptions, type ReleaseResult } from "@/lib/avalanche-sim/release";
import { curvatures, slopeAspect, tpi } from "@/lib/avalanche-sim/terrain";

export type AvalancheModel = {
  grid: ElevGrid;
  slope: Float32Array;
  aspect: Float32Array;
  /** Curvatura planare (1/m): negativa = concava (canale). */
  planCurv: Float32Array;
  /** Indice di posizione topografica a 60 m (m): negativo = conca/canale. */
  tpi: Float32Array;
  release: ReleaseResult;
  flow: FlowField;
};

export type ModelOptions = { release?: ReleaseOptions; flow?: FlowOptions };

/** Raggio del TPI (m): stessa scala dei canali che contano per uno sciatore. */
export const TPI_RADIUS_M = 60;

export function buildModel(grid: ElevGrid, opts: ModelOptions = {}): AvalancheModel {
  const { slope, aspect } = slopeAspect(grid);
  const { plan } = curvatures(grid);
  const release = findReleaseAreas(grid, opts.release);
  const flow = routeAll(grid, release.labels, release.zones.length, opts.flow);
  return { grid, slope, aspect, planCurv: plan, tpi: tpi(grid, TPI_RADIUS_M), release, flow };
}

/* ------------------------------------------------------------------ */
/* Soglie                                                              */
/* ------------------------------------------------------------------ */

export const EXPOSURE_PARAMS = {
  /** Densità della neve in movimento (kg/m³) per la pressione d'impatto p = ρ·v². */
  rho: 300,
  /** Sotto questo dislivello (m) la zona di distacco è "il pendio su cui sono", non un pericolo da monte. */
  minDropAbove: 15,
  /** Flusso minimo perché l'arrivo conti (frazione della massa del distacco). */
  minFluxAbove: 0.002,
  /** Sopra questa quota di massa la cella è sul flusso principale; sotto è un margine (circa il 20% dell'area negli incidenti SLF). */
  mainFlux: 0.01,
  /** TPI (m) sotto cui la cella è in un canale/conca: stessa soglia di `shapeAt` (4 m a 60 m). */
  gullyTpi: -4,
  /** Pendenza (°) oltre cui un tratto del percorso è un salto di roccia. */
  cliffSlope: 50,
  /** Dislivello minimo (m) di un salto perché conti. */
  cliffDrop: 8,
  /** Arresto brusco: da ≥ 30° a ≤ 12° in meno di questa distanza (m) → accumulo profondo. */
  abruptRunM: 40,
  /** Raggio (m) del lastrone innescato dallo sciatore attorno al punto. */
  slabRadiusM: 25,
  /** Pendenza minima (°) per simulare un distacco dal punto. */
  minTriggerSlope: 28,
} as const;

/* ------------------------------------------------------------------ */
/* Da monte                                                            */
/* ------------------------------------------------------------------ */

export type AboveExposure = {
  zoneId: number;
  /** Pendenza massima e area della zona di distacco. */
  releaseSlope: number;
  releaseAreaM2: number;
  /** Dislivello e distanza orizzontale dal distacco al punto (m). */
  drop: number;
  distance: number;
  /** Angolo di percorrenza dal distacco al punto (°). */
  travelAngle: number;
  /** Altezza della linea d'energia nel punto (m) e velocità che ne segue (m/s). */
  zDelta: number;
  velocity: number;
  /** Pressione d'impatto ρ·v² (kPa). */
  pressureKPa: number;
  /** Quota di massa del distacco che passa dalla cella: alta = flusso incanalato. */
  flux: number;
  channelled: boolean;
  /** Zone di distacco diverse che raggiungono il punto. */
  zones: number;
};

const DEG = 180 / Math.PI;

/** Cosa arriva nella cella da monte secondo il campo di scorrimento. */
export function aboveAtCell(m: AvalancheModel, idx: number): AboveExposure | null {
  const f = m.flow;
  const zd = f.zDelta[idx];
  const id = f.zone[idx];
  if (!(zd > 0) || id <= 0) return null;
  const drop = f.drop[idx];
  const dist = f.dist[idx];
  if (drop < EXPOSURE_PARAMS.minDropAbove || f.flux[idx] < EXPOSURE_PARAMS.minFluxAbove) return null;
  const zone = m.release.zones[id - 1];
  if (!zone) return null;
  const v = velocityFromZDelta(zd);
  return {
    zoneId: id,
    releaseSlope: zone.maxSlope,
    releaseAreaM2: zone.areaM2,
    drop,
    distance: dist,
    travelAngle: dist > 0 ? Math.atan2(drop, dist) * DEG : 90,
    zDelta: zd,
    velocity: v,
    pressureKPa: (EXPOSURE_PARAMS.rho * v * v) / 1000,
    flux: f.flux[idx],
    channelled: m.tpi[idx] <= EXPOSURE_PARAMS.gullyTpi,
    zones: f.count[idx],
  };
}

/* ------------------------------------------------------------------ */
/* A valle                                                             */
/* ------------------------------------------------------------------ */

export type TerrainTrap = "gully" | "cliff" | "abrupt";
export const TRAP_LABELS: Record<TerrainTrap, string> = {
  gully: "canale o conca a valle",
  cliff: "salto di roccia a valle",
  abrupt: "arresto brusco in piano",
};

export type BelowExposure = {
  /** Lunghezza orizzontale (m) e dislivello (m) della corsa dal punto all'arresto. */
  runout: number;
  drop: number;
  /** Velocità massima lungo il percorso (m/s), modello PCM per valanga di taglia 2. */
  vMax: number;
  /** Angolo di percorrenza dal punto all'arresto (°). */
  travelAngle: number;
  /** Arresto previsto dal modello statistico alfa-beta (m), se il profilo arriva ai 10°. */
  runoutAlphaBeta: number | null;
  traps: TerrainTrap[];
  /** Altezza del salto più alto sul percorso (m), 0 se non c'è. */
  cliffDrop: number;
  /** Metri di percorso in canale. */
  gullyM: number;
  /** Il percorso esce dall'area analizzata: i valori sono un minimo. */
  truncated: boolean;
};

/** Celle di partenza del lastrone: quelle ripide entro `slabRadiusM` dal punto (sempre almeno la cella). */
function slabCells(m: AvalancheModel, col: number, row: number): number[] {
  const g = m.grid;
  const r = Math.max(1, Math.round(EXPOSURE_PARAMS.slabRadiusM / g.cell));
  const out: number[] = [];
  for (let dj = -r; dj <= r; dj++) {
    for (let di = -r; di <= r; di++) {
      if (di * di + dj * dj > r * r) continue;
      const c = col + di;
      const w = row + dj;
      if (c < 1 || w < 1 || c >= g.w - 1 || w >= g.h - 1) continue;
      const k = w * g.w + c;
      if (m.slope[k] >= EXPOSURE_PARAMS.minTriggerSlope) out.push(k);
    }
  }
  if (!out.length) out.push(row * g.w + col);
  return out;
}

/** Simula il distacco dal punto e descrive la corsa a valle. null se il punto non è ripido. */
export function belowAtCell(m: AvalancheModel, col: number, row: number, flowOpts?: FlowOptions): BelowExposure | null {
  const g = m.grid;
  const idx = row * g.w + col;
  let steep = false;
  for (let dj = -1; dj <= 1 && !steep; dj++) {
    for (let di = -1; di <= 1; di++) {
      const c = col + di;
      const w = row + dj;
      if (c < 0 || w < 0 || c >= g.w || w >= g.h) continue;
      if (m.slope[w * g.w + c] >= EXPOSURE_PARAMS.minTriggerSlope) {
        steep = true;
        break;
      }
    }
  }
  if (!steep || g.z[idx] !== g.z[idx]) return null;
  const path = routeRelease(g, slabCells(m, col, row), flowOpts);
  const main = mainPath(g, path);
  const n = main.cells.length;
  if (n < 2) return null;
  const s = main.s;
  const z = main.z;
  const runout = s[n - 1];
  const drop = z[0] - z[n - 1];
  const dyn = runPCM({ s, z }, DYNAMICS_PARAMS[2]);
  const ab = alphaBeta({ s, z });

  let gullyM = 0;
  let cliffDrop = 0;
  let curCliff = 0;
  let abrupt = false;
  let lastSteepS = -1;
  for (let i = 1; i < n; i++) {
    const k = main.cells[i];
    const ds = s[i] - s[i - 1];
    const dz = z[i - 1] - z[i];
    const seg = ds > 0 ? Math.atan2(dz, ds) * DEG : 0;
    // I primi metri sono il lastrone stesso: le trappole contano a valle.
    if (s[i] > EXPOSURE_PARAMS.slabRadiusM && m.tpi[k] <= EXPOSURE_PARAMS.gullyTpi) gullyM += ds;
    if (seg >= EXPOSURE_PARAMS.cliffSlope && s[i] > g.cell) {
      curCliff += dz;
      if (curCliff > cliffDrop) cliffDrop = curCliff;
    } else {
      curCliff = 0;
    }
    if (seg >= 30) lastSteepS = s[i];
    else if (seg <= 12 && lastSteepS >= 0 && s[i] - lastSteepS <= EXPOSURE_PARAMS.abruptRunM && dyn.v[i - 1] > 8) abrupt = true;
  }
  const traps: TerrainTrap[] = [];
  if (cliffDrop >= EXPOSURE_PARAMS.cliffDrop) traps.push("cliff");
  if (gullyM >= 2 * g.cell) traps.push("gully");
  if (abrupt) traps.push("abrupt");

  const last = main.cells[n - 1];
  const lc = last % g.w;
  const lr = (last - lc) / g.w;
  const truncated = lc <= 1 || lr <= 1 || lc >= g.w - 2 || lr >= g.h - 2;
  return {
    runout,
    drop,
    vMax: dyn.vMax,
    travelAngle: runout > 0 ? Math.atan2(drop, runout) * DEG : 0,
    runoutAlphaBeta: ab.runoutS,
    traps,
    cliffDrop: cliffDrop >= EXPOSURE_PARAMS.cliffDrop ? cliffDrop : 0,
    gullyM,
    truncated,
  };
}

/* ------------------------------------------------------------------ */
/* Lungo la traccia                                                    */
/* ------------------------------------------------------------------ */

export type PointExposure = {
  /** Appartenenza alla zona di distacco (0..1) nella cella o nelle vicine. */
  release: number;
  /** Area (m²) della zona di distacco su cui sta il punto, null se fuori. */
  releaseAreaM2: number | null;
  above: AboveExposure | null;
  below: BelowExposure | null;
};

/**
 * Esposizione in ogni punto della traccia. La corsa a valle costa un instradamento:
 * si calcola una volta per cella e si riusa per i campioni che ci cadono dentro.
 */
export function exposureAlongTrack(m: AvalancheModel, points: ReadonlyArray<{ lng: number; lat: number }>, flowOpts?: FlowOptions): Array<PointExposure | null> {
  const g = m.grid;
  const belowCache = new Map<number, BelowExposure | null>();
  return points.map((p) => {
    const c = lngLatToCell(g, p.lng, p.lat);
    if (!c) return null;
    const idx = c.row * g.w + c.col;
    let rel = 0;
    let zoneId = 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const cc = c.col + di;
        const rr = c.row + dj;
        if (cc < 0 || rr < 0 || cc >= g.w || rr >= g.h) continue;
        const k = rr * g.w + cc;
        if (m.release.labels[k] > 0 && m.release.membership[k] > rel) {
          rel = m.release.membership[k];
          zoneId = m.release.labels[k];
        }
      }
    }
    let below = belowCache.get(idx);
    if (below === undefined) {
      below = belowAtCell(m, c.col, c.row, flowOpts);
      belowCache.set(idx, below);
    }
    return {
      release: rel,
      releaseAreaM2: zoneId > 0 ? (m.release.zones[zoneId - 1]?.areaM2 ?? null) : null,
      above: aboveAtCell(m, idx),
      below,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Immagine per la mappa                                               */
/* ------------------------------------------------------------------ */

export type ModelImage = {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Angoli (lng, lat): NO, NE, SE, SO, come vuole una sorgente immagine MapLibre. */
  corners: [[number, number], [number, number], [number, number], [number, number]];
  /** Contorno delle zone di distacco: segmenti [[lng, lat], [lng, lat]] da disegnare come linea vettoriale. */
  outline: [[number, number], [number, number]][];
};

/**
 * Raster del modello: zone di distacco (viola), flusso principale colorato per pressione
 * d'impatto (arancio < 30 kPa, rosso oltre: 30 kPa è il limite della zona rossa nella
 * zonazione svizzera) e margini dello scorrimento (giallo tenue), dove passa poca massa.
 */
export function modelImage(m: AvalancheModel, maxPixels = 3_000_000): ModelImage {
  const g = m.grid;
  const n = g.w * g.h;
  // Campi indicatori per cella, poi interpolati: i confini delle zone diventano curve, non quadretti.
  const rel = new Float32Array(n);
  const reach = new Float32Array(n);
  const main = new Float32Array(n);
  const hard = new Float32Array(n);
  const transit = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (m.release.labels[i] > 0) rel[i] = 1;
    const zd = m.flow.zDelta[i];
    const fx = m.flow.flux[i];
    if (!(zd > 0) || fx < EXPOSURE_PARAMS.minFluxAbove) continue;
    reach[i] = 1;
    if (m.flow.drop[i] >= EXPOSURE_PARAMS.minDropAbove) transit[i] = 1;
    if (fx >= EXPOSURE_PARAMS.mainFlux) main[i] = 1;
    const v = velocityFromZDelta(zd);
    if ((EXPOSURE_PARAMS.rho * v * v) / 1000 >= 30) hard[i] = 1;
  }
  // Sfocatura binomiale (due passate 3×3): arrotonda gli scalini delle celle da 10 m prima della soglia.
  const blur = (f: Float32Array) => {
    const t = new Float32Array(n);
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 0; r < g.h; r++) {
        for (let c = 0; c < g.w; c++) {
          const l = c > 0 ? c - 1 : c;
          const rr = c < g.w - 1 ? c + 1 : c;
          t[r * g.w + c] = (f[r * g.w + l] + 2 * f[r * g.w + c] + f[r * g.w + rr]) / 4;
        }
      }
      for (let r = 0; r < g.h; r++) {
        const u = r > 0 ? r - 1 : r;
        const d = r < g.h - 1 ? r + 1 : r;
        for (let c = 0; c < g.w; c++) f[r * g.w + c] = (t[u * g.w + c] + 2 * t[r * g.w + c] + t[d * g.w + c]) / 4;
      }
    }
  };
  for (const f of [rel, reach, main, hard, transit]) blur(f);
  const k = Math.max(1, Math.min(4, Math.floor(Math.sqrt(maxPixels / n))));
  const W = g.w * k;
  const H = g.h * k;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let r = 0; r < H; r++) {
    const fy = (r + 0.5) / k - 0.5;
    const y0 = Math.max(0, Math.min(g.h - 2, Math.floor(fy)));
    const ty = Math.max(0, Math.min(1, fy - y0));
    for (let c = 0; c < W; c++) {
      const fxp = (c + 0.5) / k - 0.5;
      const x0 = Math.max(0, Math.min(g.w - 2, Math.floor(fxp)));
      const tx = Math.max(0, Math.min(1, fxp - x0));
      const i = y0 * g.w + x0;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const at = (f: Float32Array) => f[i] * w00 + f[i + 1] * w10 + f[i + g.w] * w01 + f[i + g.w + 1] * w11;
      const o = (r * W + c) * 4;
      // Verso il bordo dell'area analizzata il disegno sfuma: lì finisce il calcolo, non il pericolo.
      const edge = Math.min(1, Math.min(fxp + 0.5, g.w - 0.5 - fxp, fy + 0.5, g.h - 0.5 - fy) / 8);
      const put = (R: number, G: number, B: number, A: number) => {
        rgba[o] = R; rgba[o + 1] = G; rgba[o + 2] = B; rgba[o + 3] = Math.round(A * Math.max(0, edge));
      };
      // Scorrimento: visibile SIA fuori dalle zone di distacco SIA sopra i pendii >30° quando
      // transita massa proveniente da monte (drop >= 15 m). Include anche i margini / conoidi di arresto.
      const isRel = at(rel) >= 0.5;
      const isReach = at(reach) >= 0.5;
      const isMain = at(main) >= 0.5;
      const isHard = at(hard) >= 0.5;
      const isTransit = at(transit) >= 0.5;
      if (isReach && (!isRel || isTransit)) {
        if (isMain && isHard) put(30, 64, 175, 175);
        else if (isMain) put(14, 165, 233, 130);
        else put(56, 189, 248, 82);
      } else if (isRel) {
        // Solo zona di distacco (senza flusso significativo da monte): velo leggero + contorno vettoriale `outline`.
        put(255, 255, 255, 28);
      }
    }
  }
  const east = g.west + (g.w * g.cell) / g.mPerDegLng;
  const south = g.north - (g.h * g.cell) / g.mPerDegLat;
  // Contorno a 0.5 del campo "distacco" (marching squares, segmenti interpolati fra i centri cella).
  const outline: ModelImage["outline"] = [];
  const ll = (x: number, y: number): [number, number] => [
    g.west + ((x + 0.5) * g.cell) / g.mPerDegLng,
    g.north - ((y + 0.5) * g.cell) / g.mPerDegLat,
  ];
  const T = 0.5;
  // Niente contorno nella fascia di bordo: lì le zone sono tagliate dal limite dell'area analizzata.
  const B = 10;
  for (let r = B; r < g.h - 1 - B; r++) {
    for (let c = B; c < g.w - 1 - B; c++) {
      const a = rel[r * g.w + c];
      const b = rel[r * g.w + c + 1];
      const d = rel[(r + 1) * g.w + c];
      const e = rel[(r + 1) * g.w + c + 1];
      const code = (a >= T ? 8 : 0) | (b >= T ? 4 : 0) | (e >= T ? 2 : 0) | (d >= T ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const top = (): [number, number] => ll(c + (T - a) / (b - a), r);
      const bottom = (): [number, number] => ll(c + (T - d) / (e - d), r + 1);
      const left = (): [number, number] => ll(c, r + (T - a) / (d - a));
      const right = (): [number, number] => ll(c + 1, r + (T - b) / (e - b));
      switch (code) {
        case 1: case 14: outline.push([left(), bottom()]); break;
        case 2: case 13: outline.push([bottom(), right()]); break;
        case 3: case 12: outline.push([left(), right()]); break;
        case 4: case 11: outline.push([top(), right()]); break;
        case 6: case 9: outline.push([top(), bottom()]); break;
        case 7: case 8: outline.push([left(), top()]); break;
        case 5: outline.push([left(), top()], [bottom(), right()]); break;
        case 10: outline.push([left(), bottom()], [top(), right()]); break;
      }
    }
  }
  return { width: W, height: H, rgba, corners: [[g.west, g.north], [east, g.north], [east, south], [g.west, south]], outline };
}
