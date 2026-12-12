/**
 * Gradiente del terreno con il kernel di Horn (1981), lo stesso di GDAL/ArcGIS/QGIS:
 * media pesata (1-2-1) su 3x3 celle, quindi integra già un leggero lisciaggio.
 * La pendenza è il modulo del gradiente = direzione di MASSIMA pendenza (linea di caduta),
 * indipendente dalla direzione della traccia.
 *
 * Griglia: righe da nord a sud, colonne da ovest a est (come i tile Terrarium).
 *   a b c
 *   d e f
 *   g h i
 */

const DEG = 180 / Math.PI;
const EARTH_CIRC = 40_075_016.686;

/** Metri per pixel (Web Mercator, vale per entrambi gli assi) a latitudine e zoom dati. */
export function metersPerPixel(lat: number, z: number, tileSize = 512): number {
  return (EARTH_CIRC * Math.cos((lat * Math.PI) / 180)) / (tileSize * 2 ** z);
}

/** Gradiente di Horn: dz/dx verso est, dz/dy verso nord (m/m). `s` = passo tra celle (m). */
export function hornGradient(
  a: number, b: number, c: number,
  d: number, f: number,
  g: number, h: number, i: number,
  s: number,
): { dzdx: number; dzdy: number } {
  return {
    dzdx: (c + 2 * f + i - (a + 2 * d + g)) / (8 * s),
    dzdy: (a + 2 * b + c - (g + 2 * h + i)) / (8 * s),
  };
}

/** Pendenza in gradi dal gradiente. */
export function slopeDeg(dzdx: number, dzdy: number): number {
  return Math.atan(Math.hypot(dzdx, dzdy)) * DEG;
}

/** Esposizione: azimut (0=N, 90=E) verso cui scende il versante, cioè direzione opposta al gradiente. */
export function aspectDeg(dzdx: number, dzdy: number): number {
  return (Math.atan2(-dzdx, -dzdy) * DEG + 360) % 360;
}
