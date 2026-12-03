/**
 * Scarica le micro-regioni EAWS di Austria, Baviera, Slovenia e Pirenei (Catalogna, Aran, Andorra, AEMET)
 * e le unisce in src/lib/data/eaws-regions-east-pyr.json.
 * Sono tenute solo le versioni attive (end_date assente o futura), le coordinate sono arrotondate a 4 decimali
 * (~10 m) e gli anelli semplificati (Douglas-Peucker, tolleranza ~25 m) per restare vicini alle dimensioni degli altri file.
 * Licenza poligoni: EAWS eaws-regions, CC0 1.0 (https://gitlab.com/eaws/eaws-regions).
 * Esegui: npx tsx scripts/bundle-eaws-regions.ts
 * Semplificare un file esistente: EAWS_SIMPLIFY_FILE=src/lib/data/eaws-regions-it.json npx tsx scripts/bundle-eaws-regions.ts
 */
import fs from "node:fs";
import path from "node:path";

const PROVIDERS = [
  "AT-02", "AT-03", "AT-04", "AT-05", "AT-06", "AT-07", "AT-08",
  "DE-BY", "SI", "ES-CT", "ES-CT-L", "AD", "ES",
];

const BASE = "https://gitlab.com/eaws/eaws-regions/-/raw/master/public/micro-regions_elevation";
const TOLERANCE = 0.00025;

type Pt = [number, number];

function dpSimplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let d: number;
      if (len2 === 0) d = Math.hypot(px - ax, py - ay);
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      }
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > tol) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function simplifyRing(ring: number[][]): number[][] {
  const rounded: Pt[] = [];
  for (const c of ring) {
    const p: Pt = [Math.round(c[0] * 1e4) / 1e4, Math.round(c[1] * 1e4) / 1e4];
    const last = rounded[rounded.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) rounded.push(p);
  }
  const s = dpSimplify(rounded, TOLERANCE);
  // un anello valido ha almeno 4 punti (chiuso): se troppo ridotto, tieni quello arrotondato
  return s.length >= 4 ? s : rounded;
}

function simplifyGeometry(g: GeoJSON.Polygon | GeoJSON.MultiPolygon): GeoJSON.Polygon | GeoJSON.MultiPolygon {
  if (g.type === "Polygon") return { type: "Polygon", coordinates: g.coordinates.map(simplifyRing) };
  return { type: "MultiPolygon", coordinates: g.coordinates.map((p) => p.map(simplifyRing)) };
}

/** `EAWS_SIMPLIFY_FILE=src/lib/data/eaws-regions-it.json`: semplifica in place un file già scaricato (stesse regole). */
function simplifyExisting(rel: string) {
  const p = path.join(process.cwd(), rel);
  const before = fs.statSync(p).size;
  const fc = JSON.parse(fs.readFileSync(p, "utf8")) as GeoJSON.FeatureCollection;
  for (const f of fc.features ?? []) {
    const g = f.geometry;
    if (g && (g.type === "Polygon" || g.type === "MultiPolygon")) f.geometry = simplifyGeometry(g);
  }
  fs.writeFileSync(p, JSON.stringify(fc));
  console.log(`${rel}: ${(before / 1024).toFixed(0)} KB → ${(fs.statSync(p).size / 1024).toFixed(0)} KB`);
}

async function main() {
  if (process.env.EAWS_SIMPLIFY_FILE) return simplifyExisting(process.env.EAWS_SIMPLIFY_FILE);
  const today = new Date().toISOString().slice(0, 10);
  const features: GeoJSON.Feature[] = [];
  for (const id of PROVIDERS) {
    const file = `${id}_micro-regions_elevation.geojson.json`;
    process.stdout.write(`Fetching ${file}… `);
    const res = await fetch(`${BASE}/${file}`, { headers: { "User-Agent": "hmr-companion/0.1" } });
    if (!res.ok) {
      console.log(`SKIP (${res.status})`);
      continue;
    }
    const fc = (await res.json()) as GeoJSON.FeatureCollection;
    let kept = 0;
    for (const f of fc.features ?? []) {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const end = typeof p.end_date === "string" ? p.end_date : null;
      if (end && end <= today) continue;
      const g = f.geometry;
      if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon")) continue;
      features.push({
        type: "Feature",
        properties: {
          id: p.id,
          elevation: p.elevation ?? "all",
          threshold: p.threshold ?? null,
          start_date: p.start_date ?? null,
          end_date: end,
        },
        geometry: simplifyGeometry(g),
      });
      kept++;
    }
    console.log(`${kept}/${fc.features?.length ?? 0} attive`);
    await new Promise((r) => setTimeout(r, 400));
  }

  const out = {
    type: "FeatureCollection",
    name: "eaws-micro-regions-AT-DE-SI-ES-AD",
    source: "https://regions.avalanches.org (EAWS eaws-regions, CC0 1.0)",
    features,
  };
  const outPath = path.join(process.cwd(), "src/lib/data/eaws-regions-east-pyr.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out));
  console.log(`Wrote ${features.length} features → ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(0)} KB)`);
}

void main();
