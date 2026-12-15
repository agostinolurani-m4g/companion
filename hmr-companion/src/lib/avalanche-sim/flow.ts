/**
 * Instradamento gravitazionale della massa (scorrimento) sul DEM, sul modello Flow-Py:
 * D'Amboise, Neuhauser, Teich, Huber, Kofler, Perzl, Fromm, Kleemayr, Fischer (2022),
 * Geosci. Model Dev. 15, 2423-2439 (codice: avaframe/FlowPy, com4FlowPy).
 *
 * Confrontato col sorgente AvaFrame com4FlowPy (flowClass.py, flowCore.py, com4FlowPyCfg.ini): z_delta, termine
 * di terreno, pesi di persistenza (1 / 0.707 / 0), prodotto persistenza × terreno e default (alpha 25, exp 8,
 * soglia 3e-4; max_z 270 m è il valore che l'ini indica come tipico per le valanghe) coincidono. Differenze
 * minori oltre agli scostamenti elencati sotto: il sorgente ridà la massa scartata in parti uguali ai figli
 * rimasti (qui in proporzione) e dà persistenza 1 anche alle celle il cui primo genitore è di distacco.
 *  - z_delta del figlio = min(maxZDelta, z_delta_base + z_base - z_figlio - s*tan(alpha)); i figli con z_delta <= 0 non si raggiungono;
 *  - termine di terreno (Holmgren 1994 modificato): tan((phi+90°)/2)^exp, phi = pendenza base->vicino (positiva in discesa);
 *  - persistenza: fattore direzionale max(0, cos(angolo)) rispetto alla direzione di arrivo (1 in linea, 0.707 a 45°, 0 oltre 90°),
 *    pesato con la z_delta dei genitori; celle di distacco: 1 su tutte le direzioni;
 *  - flusso ai figli proporzionale a Rt*P, con soglia: i figli sotto fluxThreshold sono scartati e il flusso va agli altri;
 *  - celle elaborate dalla più alta alla più bassa (heap), ciascuna espansa una volta.
 * Scostamenti: (1) una cella già espansa non riceve più flusso da genitori successivi (Flow-Py la rielabora): niente cicli e
 * il flusso resta conservato; (2) la soglia è in unità "1 per cella di distacco" (come Flow-Py) mentre il flusso in uscita
 * è normalizzato a somma 1 per rilascio; (3) pesi di persistenza con z_delta del genitore al momento dell'espansione.
 */
import type { ElevGrid } from "./grid";

/** Parametri di default per valanghe di neve (alpha 25°, exp 8, soglia 3e-4, z_delta max 270 m: valori del paper, da memoria). */
export const FLOW_PARAMS = { alphaDeg: 25, exp: 8, fluxThreshold: 3e-4, maxZDelta: 270 };
export type FlowOptions = Partial<typeof FLOW_PARAMS>;

export type FlowPath = {
  /** Indici delle celle interessate (rilascio incluso). */
  cells: Int32Array;
  /** Altezza max della linea dell'energia (m), allineata a `cells`. */
  zDelta: Float32Array;
  /** Flusso sommato (ogni cella di distacco parte da 1/nRelease: totale 1). */
  flux: Float32Array;
  /** Distanza orizzontale dal distacco lungo la catena a energia max (m). */
  dist: Float32Array;
  /** Quota della cella di distacco all'origine della catena a energia max (m). */
  srcZ: Float32Array;
};

// Vicini in senso orario da nord: indice pari = cardinale, dispari = diagonale
const DR = [-1, -1, 0, 1, 1, 1, 0, -1];
const DC = [0, 1, 1, 1, 0, -1, -1, -1];
// Fattore di persistenza tra direzione di arrivo d e direzione di uscita e
const PERS = new Float32Array(64);
for (let d = 0; d < 8; d++) {
  for (let e = 0; e < 8; e++) {
    const k = Math.min((d - e + 8) % 8, (e - d + 8) % 8);
    PERS[d * 8 + e] = Math.max(0, Math.cos((k * Math.PI) / 4));
  }
}

type Scratch = {
  zd: Float32Array;
  fl: Float32Array;
  dist: Float32Array;
  srcZ: Float32Array;
  /** bit0-1: 0 nuova, 1 in coda, 2 espansa; bit 4 = cella di distacco */
  state: Uint8Array;
  hist: Float32Array;
  touched: Int32Array;
  heap: Int32Array;
  /** ordine di accodamento: a pari quota esce prima chi è stato accodato prima (fronte d'onda nei piani) */
  seq: Int32Array;
};
const scratchCache = new WeakMap<ElevGrid, Scratch>();

function getScratch(g: ElevGrid): Scratch {
  const n = g.w * g.h;
  let s = scratchCache.get(g);
  if (!s || s.zd.length !== n) {
    s = {
      zd: new Float32Array(n),
      fl: new Float32Array(n),
      dist: new Float32Array(n),
      srcZ: new Float32Array(n),
      state: new Uint8Array(n),
      hist: new Float32Array(n * 8),
      touched: new Int32Array(n),
      heap: new Int32Array(n),
      seq: new Int32Array(n),
    };
    scratchCache.set(g, s);
  }
  return s;
}

/** Instrada un rilascio (insieme di celle di partenza) e restituisce l'impronta. Costo O(celle del percorso). */
export function routeRelease(g: ElevGrid, startCells: ArrayLike<number>, opts: FlowOptions = {}): FlowPath {
  const P = { ...FLOW_PARAMS, ...opts };
  const { w, h, cell, z } = g;
  const n = w * h;
  const tanA = Math.tan((P.alphaDeg * Math.PI) / 180);
  const thr = P.fluxThreshold;
  const expo = P.exp;
  const intExp = Number.isInteger(expo) && expo >= 0 && expo <= 16;
  const sc = getScratch(g);
  const { zd, fl, dist, srcZ, state, hist, touched, heap, seq } = sc;
  let nT = 0;
  let hn = 0;
  let seqN = 0;
  // true se a precede b nell'ordine di elaborazione (più alta prima; a pari quota, accodata prima)
  const before = (a: number, b: number) => z[a] > z[b] || (z[a] === z[b] && seq[a] < seq[b]);

  const heapPush = (c: number) => {
    seq[c] = seqN++;
    let i = hn++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!before(c, heap[p])) break;
      heap[i] = heap[p];
      i = p;
    }
    heap[i] = c;
  };
  const heapPop = (): number => {
    const top = heap[0];
    const last = heap[--hn];
    if (hn > 0) {
      let i = 0;
      for (;;) {
        let l = 2 * i + 1;
        if (l >= hn) break;
        if (l + 1 < hn && before(heap[l + 1], heap[l])) l++;
        if (!before(heap[l], last)) break;
        heap[i] = heap[l];
        i = l;
      }
      heap[i] = last;
    }
    return top;
  };

  let nStart = 0;
  for (let i = 0; i < startCells.length; i++) {
    const c = startCells[i];
    if (!(c >= 0 && c < n) || z[c] !== z[c] || state[c] !== 0) continue;
    state[c] = 1 | 4;
    zd[c] = 0;
    fl[c] = 1;
    dist[c] = 0;
    srcZ[c] = z[c];
    touched[nT++] = c;
    heapPush(c);
    nStart++;
  }

  const q = new Float64Array(8);
  const zdChild = new Float64Array(8);
  const sChild = new Float64Array(8);
  while (hn > 0) {
    const c = heapPop();
    state[c] = (state[c] & 4) | 2;
    const row = (c / w) | 0;
    const col = c - row * w;
    const zb = z[c];
    const zdb = zd[c];
    const flb = fl[c];
    const isStart = (state[c] & 4) !== 0;
    let histSum = 0;
    if (!isStart) for (let d = 0; d < 8; d++) histSum += hist[c * 8 + d];
    const usePers = !isStart && histSum > 0;

    let tot = 0;
    for (let k = 0; k < 8; k++) {
      q[k] = 0;
      const nr = row + DR[k];
      const nc = col + DC[k];
      if (nr < 0 || nc < 0 || nr >= h || nc >= w) continue;
      const ni = nr * w + nc;
      const zn = z[ni];
      if (zn !== zn || (state[ni] & 3) === 2) continue;
      const s = (k & 1) === 0 ? cell : cell * Math.SQRT2;
      const dz = zb - zn;
      let zdn = zdb + dz - s * tanA;
      if (zdn <= 0) continue;
      if (zdn > P.maxZDelta) zdn = P.maxZDelta;
      // tan(phi/2 + 45°) = (r + dz)/s, senza trigonometria
      const t = (Math.sqrt(s * s + dz * dz) + dz) / s;
      let rt: number;
      if (intExp) {
        rt = 1;
        for (let e = 0; e < expo; e++) rt *= t;
      } else rt = Math.pow(t, expo);
      let pr = 1;
      if (usePers) {
        pr = 0;
        for (let d = 0; d < 8; d++) pr += hist[c * 8 + d] * PERS[d * 8 + k];
        pr /= histSum;
      }
      const v = rt * pr;
      if (!(v > 0)) continue;
      q[k] = v;
      zdChild[k] = zdn;
      sChild[k] = s;
      tot += v;
    }
    // soglia: scarta i figli sotto soglia e ridistribuisce sugli altri
    for (let it = 0; it < 6 && tot > 0; it++) {
      let dropped = false;
      for (let k = 0; k < 8; k++) {
        if (q[k] > 0 && (flb * q[k]) / tot < thr) {
          tot -= q[k];
          q[k] = 0;
          dropped = true;
        }
      }
      if (!dropped) break;
    }
    if (!(tot > 1e-300)) continue;
    const wgt = Math.max(zdb, 1e-3);
    for (let k = 0; k < 8; k++) {
      if (q[k] <= 0) continue;
      const ni = (row + DR[k]) * w + (col + DC[k]);
      const share = q[k] / tot;
      if (state[ni] === 0) {
        state[ni] = 1;
        zd[ni] = zdChild[k];
        fl[ni] = flb * share;
        dist[ni] = dist[c] + sChild[k];
        srcZ[ni] = srcZ[c];
        touched[nT++] = ni;
        heapPush(ni);
      } else {
        fl[ni] += flb * share;
        if (zdChild[k] > zd[ni]) {
          zd[ni] = zdChild[k];
          dist[ni] = dist[c] + sChild[k];
          srcZ[ni] = srcZ[c];
        }
      }
      hist[ni * 8 + k] += wgt;
    }
  }

  const out: FlowPath = {
    cells: new Int32Array(nT),
    zDelta: new Float32Array(nT),
    flux: new Float32Array(nT),
    dist: new Float32Array(nT),
    srcZ: new Float32Array(nT),
  };
  const inv = nStart > 0 ? 1 / nStart : 0;
  for (let i = 0; i < nT; i++) {
    const c = touched[i];
    out.cells[i] = c;
    out.zDelta[i] = zd[c];
    out.flux[i] = fl[c] * inv;
    out.dist[i] = dist[c];
    out.srcZ[i] = srcZ[c];
    zd[c] = 0;
    fl[c] = 0;
    dist[c] = 0;
    srcZ[c] = 0;
    state[c] = 0;
    hist.fill(0, c * 8, c * 8 + 8);
  }
  return out;
}

export type FlowField = {
  /** Per cella: massimo su tutti i rilasci, 0 = non raggiunta. */
  zDelta: Float32Array;
  /** Per cella: massimo dei flussi dei singoli rilasci. */
  flux: Float32Array;
  /** Id della zona di distacco con z_delta massima (0 = nessuna). */
  zone: Int32Array;
  /** Distanza di percorso da quella zona (m). */
  dist: Float32Array;
  /** srcZ - z per quella zona (caduta verticale, m). */
  drop: Float32Array;
  /** Numero di zone distinte che raggiungono la cella. */
  count: Uint16Array;
};

/** Instrada ogni zona di distacco (labels: id per cella, 0 = nessuna; id 1..nZones) e fonde i risultati. */
export function routeAll(g: ElevGrid, labels: Int32Array, nZones: number, opts: FlowOptions = {}): FlowField {
  const n = g.w * g.h;
  const field: FlowField = {
    zDelta: new Float32Array(n),
    flux: new Float32Array(n),
    zone: new Int32Array(n),
    dist: new Float32Array(n),
    drop: new Float32Array(n),
    count: new Uint16Array(n),
  };
  // celle di ogni zona (ordinamento per conteggio)
  const start = new Int32Array(nZones + 2);
  for (let i = 0; i < n; i++) {
    const l = labels[i];
    if (l >= 1 && l <= nZones) start[l + 1]++;
  }
  for (let l = 1; l <= nZones + 1; l++) start[l] += start[l - 1];
  const fill = start.slice();
  const members = new Int32Array(start[nZones + 1]);
  for (let i = 0; i < n; i++) {
    const l = labels[i];
    if (l >= 1 && l <= nZones) members[fill[l]++] = i;
  }
  for (let zone = 1; zone <= nZones; zone++) {
    const a = start[zone];
    const b = start[zone + 1];
    if (b <= a) continue;
    const path = routeRelease(g, members.subarray(a, b), opts);
    for (let i = 0; i < path.cells.length; i++) {
      const c = path.cells[i];
      if (field.count[c] < 65535) field.count[c]++;
      if (path.flux[i] > field.flux[c]) field.flux[c] = path.flux[i];
      // i punti di distacco hanno z_delta 0: contano come raggiunti ma non vincono su z_delta > 0
      if (path.zDelta[i] > field.zDelta[c] || field.zone[c] === 0) {
        field.zDelta[c] = path.zDelta[i];
        field.zone[c] = zone;
        field.dist[c] = path.dist[i];
        field.drop[c] = path.srcZ[i] - g.z[c];
      }
    }
  }
  return field;
}

/** Velocità (m/s) dall'altezza della linea dell'energia: v = sqrt(2 g z_delta). */
export function velocityFromZDelta(zDelta: number): number {
  return zDelta > 0 ? Math.sqrt(2 * 9.81 * zDelta) : 0;
}

/**
 * Linea centrale di un rilascio: parte dalla cella di distacco più alta e passa ogni volta al vicino
 * interessato, non ancora visitato e non più alto, con il flusso maggiore. `s` = distanza orizzontale cumulata.
 */
export function mainPath(g: ElevGrid, path: FlowPath): { cells: Int32Array; s: Float32Array; z: Float32Array } {
  const idx = new Map<number, number>();
  let best = -1;
  for (let i = 0; i < path.cells.length; i++) {
    idx.set(path.cells[i], i);
    if (path.dist[i] === 0 && (best < 0 || g.z[path.cells[i]] > g.z[path.cells[best]])) best = i;
  }
  const cells: number[] = [];
  const s: number[] = [];
  if (best < 0) return { cells: new Int32Array(0), s: new Float32Array(0), z: new Float32Array(0) };
  const visited = new Set<number>();
  let cur = path.cells[best];
  let acc = 0;
  for (;;) {
    cells.push(cur);
    s.push(acc);
    visited.add(cur);
    const row = (cur / g.w) | 0;
    const col = cur - row * g.w;
    let next = -1;
    let nextFlux = -1;
    let nextStep = 0;
    for (let k = 0; k < 8; k++) {
      const nr = row + DR[k];
      const nc = col + DC[k];
      if (nr < 0 || nc < 0 || nr >= g.h || nc >= g.w) continue;
      const ni = nr * g.w + nc;
      const pi = idx.get(ni);
      if (pi === undefined || visited.has(ni) || g.z[ni] > g.z[cur]) continue;
      if (path.flux[pi] > nextFlux) {
        nextFlux = path.flux[pi];
        next = ni;
        nextStep = (k & 1) === 0 ? g.cell : g.cell * Math.SQRT2;
      }
    }
    if (next < 0) break;
    acc += nextStep;
    cur = next;
  }
  const zz = new Float32Array(cells.length);
  for (let i = 0; i < cells.length; i++) zz[i] = g.z[cells[i]];
  return { cells: Int32Array.from(cells), s: Float32Array.from(s), z: zz };
}
