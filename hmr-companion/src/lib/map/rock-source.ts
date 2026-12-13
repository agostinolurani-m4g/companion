/** Costanti della sorgente "roccia dal DEM" (senza dipendenze da maplibre: usabili dagli stili). */
export const ROCK_TILE_SIZE = 512;
export const ROCK_MIN_ZOOM = 11;
/** Fino a z16 i tratti restano nitidi (dove il DEM è meno fitto si interpola); oltre, overzoom. */
export const ROCK_MAX_ZOOM = 16;

export function rockTilesUrl(theme: "light" | "dark"): string {
  return `hmr-rock://${theme}/{z}/{x}/{y}`;
}
