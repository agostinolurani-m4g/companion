"use client";

import { useCallback, useEffect, useState } from "react";
import { isBaseStyleId, listBaseStyleOptions, type BaseStyleId } from "@/lib/map/topo-style";

export type MapPrefs = {
  /** null = scelta automatica in base allo sport. */
  base: BaseStyleId | null;
  hillshade: boolean;
  contours: boolean;
  tint: boolean;
  /** Aspetto mappa: segue il tema dell'app oppure fisso. */
  mapMode: "auto" | "light" | "dark";
  /** Heatmap personale (attività importate, anche Strava: visibile solo a te). */
  heatMe: boolean;
  /** Heatmap community (tracce condivise con consenso). */
  heatCommunity: boolean;
  /** Vista 3D: neve sul terreno (oggi = modello/stagione, inverno = copertura piena). */
  snow3d: "off" | "today" | "winter";
  /** Ultima modalità neve non-off (per l'interruttore rapido). */
  snowLast: "today" | "winter";
  /** Vista 3D: alberi, rocce ed edifici in rilievo. */
  objects3d: boolean;
};

const KEY = "hmr.v2.map.prefs.v2";
const DEFAULTS: MapPrefs = {
  base: null,
  hillshade: true,
  contours: true,
  tint: false,
  mapMode: "auto",
  heatMe: false,
  heatCommunity: false,
  snow3d: "today",
  snowLast: "today",
  // Bosco, roccia e ghiaia sono disegnati sulla carta; gli oggetti 3D restano un'opzione.
  objects3d: false,
};

/** Interpreta il JSON salvato (retrocompatibile con campi mancanti). */
export function parsePrefs(raw: string | null): MapPrefs {
  try {
    if (!raw) return DEFAULTS;
    const p = JSON.parse(raw) as Partial<MapPrefs>;
    const allowed = listBaseStyleOptions();
    return {
      base: isBaseStyleId(p.base) && allowed.includes(p.base) ? p.base : null,
      hillshade: typeof p.hillshade === "boolean" ? p.hillshade : DEFAULTS.hillshade,
      contours: typeof p.contours === "boolean" ? p.contours : DEFAULTS.contours,
      tint: typeof p.tint === "boolean" ? p.tint : DEFAULTS.tint,
      mapMode: p.mapMode === "light" || p.mapMode === "dark" || p.mapMode === "auto" ? p.mapMode : DEFAULTS.mapMode,
      heatMe: typeof p.heatMe === "boolean" ? p.heatMe : DEFAULTS.heatMe,
      heatCommunity: typeof p.heatCommunity === "boolean" ? p.heatCommunity : DEFAULTS.heatCommunity,
      snow3d: p.snow3d === "off" || p.snow3d === "today" || p.snow3d === "winter" ? p.snow3d : DEFAULTS.snow3d,
      snowLast:
        p.snowLast === "today" || p.snowLast === "winter"
          ? p.snowLast
          : p.snow3d === "winter"
            ? "winter"
            : DEFAULTS.snowLast,
      objects3d: typeof p.objects3d === "boolean" ? p.objects3d : DEFAULTS.objects3d,
    };
  } catch {
    return DEFAULTS;
  }
}

/** Patch per l'interruttore neve a un tocco: off <-> ultima modalità usata. */
export function snowTogglePatch(prefs: Pick<MapPrefs, "snow3d" | "snowLast">): Partial<MapPrefs> {
  if (prefs.snow3d === "off") return { snow3d: prefs.snowLast };
  return { snow3d: "off", snowLast: prefs.snow3d };
}

function read(): MapPrefs {
  try {
    return parsePrefs(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULTS;
  }
}

/** Preferenze mappa per-dispositivo (basemap, rilievo). */
export function useMapPrefs() {
  const [prefs, setPrefs] = useState<MapPrefs>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setPrefs(read());
    setLoaded(true);
  }, []);

  const update = useCallback((patch: Partial<MapPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* storage non disponibile */
      }
      return next;
    });
  }, []);

  return { prefs, update, loaded };
}
