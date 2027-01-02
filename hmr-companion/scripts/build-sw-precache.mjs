/**
 * Genera public/sw-precache.json: versione dell'app e file che servono per aprirla senza rete.
 * Lo legge il service worker (public/sw.js), che li scarica tutti prima di passare alla versione nuova.
 *
 * Eseguito da `postbuild`: serve la cartella .next di un build completo.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const id = fs.readFileSync(path.join(root, ".next", "BUILD_ID"), "utf8").trim();

/** File di `dir` (ricorsivo) come percorsi URL sotto `prefix`. */
function urlsIn(dir, prefix) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.endsWith(".map"))
    .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"))
    .map((file) => encodeURI(`${prefix}/${file}`));
}

const assets = [
  ...urlsIn(path.join(root, ".next", "static"), "/_next/static"),
  // File senza hash usati dalla mappa.
  ...["vendor", "map-icons", "basemaps"].flatMap((d) => urlsIn(path.join(root, "public", d), `/${d}`)),
].sort();

if (!id || assets.length === 0) {
  console.error("[sw-precache] build di Next non trovato in .next");
  process.exit(1);
}
fs.writeFileSync(path.join(root, "public", "sw-precache.json"), JSON.stringify({ id, assets }));
console.log(`[sw-precache] versione ${id}: ${assets.length} file`);
