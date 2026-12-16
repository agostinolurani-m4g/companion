/** Vista iniziale mappa v2: tutto l'arco alpino (da Nizza a Vienna). */
export const DEFAULT_MAP_VIEW_CENTER = {
  lng: 10.4,
  lat: 46.3,
  zoom: 5.8,
} as const;

export type MapView = { lng: number; lat: number; zoom: number };

/**
 * Ultima vista della mappa in questa sessione di navigazione: cambiando sport o sezione la
 * mappa viene rimontata e riparte da qui invece che dalla vista iniziale.
 */
let lastMapView: MapView | null = null;

export function rememberMapView(view: MapView): void {
  lastMapView = view;
}

export function recallMapView(): MapView | null {
  return lastMapView;
}
