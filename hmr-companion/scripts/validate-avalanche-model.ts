/**
 * Confronto del modello valanghivo del terreno con gli incidenti storici (SLF, scialpinismo).
 *
 * Per ogni incidente campionato: DEM Mapterhorn attorno al punto, modello (zone di distacco +
 * scorrimento) su una finestra di ±500 m, e si guarda se il punto dell'incidente cade in una zona
 * di distacco o in una zona raggiunta. Il termine di paragone è la quota di AREA della stessa
 * finestra che il modello marca: se il modello non distinguesse nulla, i due numeri coinciderebbero.
 *
 * Solo lettura del database. Uso: npx tsx scripts/validate-avalanche-model.ts [N=200] [seed=1]
 */
import Database from "better-sqlite3";
import sharp from "sharp";
import { buildModel } from "@/lib/avalanche-sim/exposure";
import { buildGrid, lngLatToCell } from "@/lib/avalanche-sim/grid";
import { decodeTerrariumRGBA, HIRES_TILE, HIRES_URL, HiresDem, lngLatToPx, tileId, type DemLevels } from "@/lib/slope/dem-hires";
import { metersPerPixel } from "@/lib/slope/horn";

const N = Number(process.argv[2] ?? 200);
const SEED = Number(process.argv[3] ?? 1);
const ZOOM = 13; // ≈ 6,6 m/px: basta per una griglia di 10 m
const HALF_M = 500;
const ASPECTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

type Row = { id: string; lat: number; lng: number; elevation: number | null; aspect: string | null; date: string };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const tileCache = new Map<string, Promise<Float32Array | null>>();
function tile(z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`;
  let p = tileCache.get(key);
  if (!p) {
    p = (async () => {
      const url = HIRES_URL.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return null;
      const { data, info } = await sharp(Buffer.from(await res.arrayBuffer())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      if (info.width !== HIRES_TILE || info.height !== HIRES_TILE) return null;
      return decodeTerrariumRGBA(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    })().catch(() => null);
    tileCache.set(key, p);
    if (tileCache.size > 60) tileCache.delete(tileCache.keys().next().value as string);
  }
  return p;
}

async function demAround(lng: number, lat: number): Promise<HiresDem | null> {
  const { px, py } = lngLatToPx(lng, lat, ZOOM);
  const m = (HALF_M + 60) / metersPerPixel(lat, ZOOM, HIRES_TILE);
  const level = new Map<number, Float32Array>();
  for (let ty = Math.floor((py - m) / HIRES_TILE); ty <= Math.floor((py + m) / HIRES_TILE); ty++) {
    for (let tx = Math.floor((px - m) / HIRES_TILE); tx <= Math.floor((px + m) / HIRES_TILE); tx++) {
      const d = await tile(ZOOM, tx, ty);
      if (!d) return null;
      level.set(tileId(ZOOM, tx, ty), d);
    }
  }
  const levels: DemLevels = new Map([[ZOOM, level]]);
  return new HiresDem(levels);
}

async function main() {
  const db = new Database("data/hmr.db", { readonly: true });
  const rows = db
    .prepare(
      "select id, lat, lng, elevation, aspect, date from avalanche_incidents where source='slf' and activity='ski_touring' and date >= '2000-01-01' and lat is not null and lng is not null",
    )
    .all() as Row[];
  db.close();
  const rand = rng(SEED);
  const pick = rows
    .map((r) => ({ r, k: rand() }))
    .sort((a, b) => a.k - b.k)
    .slice(0, N)
    .map((x) => x.r);

  let done = 0, failed = 0;
  let inRelease = 0, reached = 0, either = 0;
  let areaRelease = 0, areaReached = 0, areaEither = 0;
  let eleN = 0, eleAbs = 0, eleWithin100 = 0;
  let aspN = 0, aspSame = 0, aspAdj = 0;
  const slopes: number[] = [];
  let ms = 0;
  // Selettività dello scorrimento: cella "raggiunta" solo se il flusso (quota di massa del distacco) supera la soglia.
  const FLUX_T = [0, 0.002, 0.01, 0.03, 0.1];
  const ptFlux = FLUX_T.map(() => 0);
  const arFlux = FLUX_T.map(() => 0);

  for (const r of pick) {
    const dem = await demAround(r.lng, r.lat);
    const grid = dem ? buildGrid(dem, [[r.lng, r.lat]], { cellM: 10, marginM: HALF_M }) : null;
    const c = grid ? lngLatToCell(grid, r.lng, r.lat) : null;
    if (!grid || !c) {
      failed++;
      continue;
    }
    const t0 = performance.now();
    const m = buildModel(grid);
    ms += performance.now() - t0;
    done++;

    // Punto dell'incidente: si guarda la cella e le 8 vicine (le coordinate hanno decine di metri d'incertezza).
    let rel = false, rch = false, maxSlope = 0, zoneId = 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const cc = c.col + di, rr = c.row + dj;
        if (cc < 0 || rr < 0 || cc >= grid.w || rr >= grid.h) continue;
        const k = rr * grid.w + cc;
        if (m.release.labels[k] > 0) {
          rel = true;
          zoneId = zoneId || m.release.labels[k];
        }
        if (m.flow.zDelta[k] > 0) rch = true;
        if (m.slope[k] > maxSlope) maxSlope = m.slope[k];
      }
    }
    const k0 = c.row * grid.w + c.col;
    FLUX_T.forEach((t, i) => {
      if (m.flow.zDelta[k0] > 0 && m.flow.flux[k0] >= t && m.flow.drop[k0] >= 15) ptFlux[i]++;
    });
    {
      let n = 0;
      const a = FLUX_T.map(() => 0);
      for (let k = 0; k < grid.w * grid.h; k += 3) {
        if (grid.z[k] !== grid.z[k]) continue;
        n++;
        FLUX_T.forEach((t, i) => {
          if (m.flow.zDelta[k] > 0 && m.flow.flux[k] >= t && m.flow.drop[k] >= 15) a[i]++;
        });
      }
      a.forEach((v, i) => (arFlux[i] += v / n));
    }
    if (rel) inRelease++;
    if (rch) reached++;
    if (rel || rch) either++;
    slopes.push(maxSlope);

    // Termine di paragone: stessa regola 3x3 su tutte le celle della finestra.
    let nCells = 0, aRel = 0, aRch = 0, aEither = 0;
    for (let rr = 1; rr < grid.h - 1; rr += 2) {
      for (let cc = 1; cc < grid.w - 1; cc += 2) {
        let a = false, b = false;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const k = (rr + dj) * grid.w + cc + di;
            if (m.release.labels[k] > 0) a = true;
            if (m.flow.zDelta[k] > 0) b = true;
          }
        }
        nCells++;
        if (a) aRel++;
        if (b) aRch++;
        if (a || b) aEither++;
      }
    }
    areaRelease += aRel / nCells;
    areaReached += aRch / nCells;
    areaEither += aEither / nCells;

    const z = grid.z[c.row * grid.w + c.col];
    if (r.elevation != null && z === z) {
      eleN++;
      eleAbs += Math.abs(z - r.elevation);
      if (Math.abs(z - r.elevation) <= 100) eleWithin100++;
    }
    if (r.aspect && zoneId > 0) {
      const zone = m.release.zones[zoneId - 1];
      const mine = Math.round(zone.meanAspect / 45) % 8;
      const theirs = ASPECTS.indexOf(r.aspect);
      if (theirs >= 0) {
        aspN++;
        const d = Math.min((mine - theirs + 8) % 8, (theirs - mine + 8) % 8);
        if (d === 0) aspSame++;
        if (d <= 1) aspAdj++;
      }
    }
    if (done % 25 === 0) console.error(`${done}/${pick.length}…`);
  }

  slopes.sort((a, b) => a - b);
  const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n.d.");
  const q = (f: number) => (slopes.length ? slopes[Math.min(slopes.length - 1, Math.floor(f * slopes.length))].toFixed(1) : "n.d.");
  console.log(
    JSON.stringify(
      {
        campione: { richiesti: N, seed: SEED, disponibili: rows.length, analizzati: done, senzaDem: failed },
        puntoIncidente: { inZonaDistacco: pct(inRelease, done), raggiuntoDalloScorrimento: pct(reached, done), unoDeiDue: pct(either, done) },
        areaDellaFinestra: { inZonaDistacco: pct(areaRelease, done), raggiunta: pct(areaReached, done), unoDeiDue: pct(areaEither, done) },
        pendenzaMaxNelPunto: { p10: q(0.1), mediana: q(0.5), p90: q(0.9), sotto28: pct(slopes.filter((s) => s < 28).length, slopes.length) },
        quota: { confrontati: eleN, scartoMedioAssolutoM: eleN ? Math.round(eleAbs / eleN) : null, entro100m: pct(eleWithin100, eleN) },
        esposizioneZonaVsRegistrata: { confrontati: aspN, stessoOttante: pct(aspSame, aspN), entroUnOttante: pct(aspAdj, aspN) },
        scorrimentoPerSogliaDiFlusso: FLUX_T.map((t, i) => ({ soglia: t, punti: pct(ptFlux[i], done), area: pct(arFlux[i], done) })),
        tempoModelloMedioMs: done ? Math.round(ms / done) : null,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
