"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";
import type { GeoJSONSource, Map as MaplibreMap, MapLayerMouseEvent } from "maplibre-gl";

/**
 * Livello mappa "Osservazioni neve e valanghe": stazioni nivometriche ufficiali (cerchi colorati per HS, etichetta
 * "120 cm · +15" a zoom alto) e incidenti da valanga (triangoli, opacità per età). Dati da /api/v2/observations.
 * Il click non apre popup MapLibre ma restituisce la feature scelta: il dettaglio è un InfoSheet (vedi V2StationHistory).
 */
export type ObsPeriod = "7d" | "30d" | "season";

export type ObsSelection =
  | { kind: "station"; id: string; name: string; hs: number | null; hn24: number | null; ele: number | null; provider: string; t: number | null; stale: boolean }
  | {
      kind: "incident";
      id: string;
      date: string;
      ele: number | null;
      aspect: string | null;
      danger: number | null;
      caught: number | null;
      killed: number | null;
      activity: string | null;
      place: string | null;
      source: string;
      license: string;
      attribution: string;
      url: string;
    };

const SRC = "v2-obs-src";
const L_STATION = "v2-obs-station";
const L_LABEL = "v2-obs-station-label";
const L_INCIDENT = "v2-obs-incident";
const TRI_IMG = "v2-obs-tri";
const MIN_ZOOM = 6;

/** Scala HS (cm): colore + il numero in etichetta, così il significato non è solo cromatico. */
export const HS_STEPS: { min: number; color: string; label: string }[] = [
  { min: 0, color: "#94a3b8", label: "0-5" },
  { min: 5, color: "#7dd3fc", label: "5-30" },
  { min: 30, color: "#2563eb", label: "30-80" },
  { min: 80, color: "#7c3aed", label: "80-150" },
  { min: 150, color: "#be185d", label: ">150" },
];

function triangleImage(): ImageData | null {
  if (typeof document === "undefined") return null;
  const s = 40;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d");
  if (!g) return null;
  g.beginPath();
  g.moveTo(s / 2, 4);
  g.lineTo(s - 4, s - 5);
  g.lineTo(4, s - 5);
  g.closePath();
  g.fillStyle = "#dc2626";
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = "#ffffff";
  g.stroke();
  g.fillStyle = "#ffffff";
  g.fillRect(s / 2 - 2, 16, 4, 11);
  g.fillRect(s / 2 - 2, 29, 4, 4);
  return g.getImageData(0, 0, s, s);
}

function ensureLayers(map: MaplibreMap, dark: boolean): void {
  if (!map.getSource(SRC)) map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  if (!map.hasImage(TRI_IMG)) {
    const img = triangleImage();
    if (img) map.addImage(TRI_IMG, img, { pixelRatio: 2 });
  }
  const stepColor: unknown[] = ["step", ["coalesce", ["get", "hs"], 0], HS_STEPS[0].color];
  for (const s of HS_STEPS.slice(1)) stepColor.push(s.min, s.color);
  if (!map.getLayer(L_STATION)) {
    map.addLayer({
      id: L_STATION,
      type: "circle",
      source: SRC,
      filter: ["==", ["get", "kind"], "station"],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 4, 10, 8, 14, 11],
        "circle-color": stepColor as never,
        "circle-stroke-color": dark ? "#0b1220" : "#ffffff",
        "circle-stroke-width": 2,
        // dato non aggiornato: tratteggio non possibile sui cerchi, si attenua
        "circle-opacity": ["case", ["==", ["get", "stale"], 1], 0.5, 1],
      },
    });
  }
  if (!map.getLayer(L_LABEL)) {
    map.addLayer({
      id: L_LABEL,
      type: "symbol",
      source: SRC,
      minzoom: 9,
      filter: ["==", ["get", "kind"], "station"],
      layout: {
        "text-field": ["get", "label"],
        "text-size": 11,
        "text-offset": [0, 1.3],
        "text-anchor": "top",
        "text-font": ["Noto Sans Regular"],
        "text-allow-overlap": false,
      },
      paint: {
        "text-color": dark ? "#f1f5f9" : "#0f172a",
        "text-halo-color": dark ? "#0b1220" : "#ffffff",
        "text-halo-width": 1.6,
      },
    });
  }
  if (!map.getLayer(L_INCIDENT)) {
    map.addLayer({
      id: L_INCIDENT,
      type: "symbol",
      source: SRC,
      filter: ["==", ["get", "kind"], "incident"],
      layout: {
        "icon-image": TRI_IMG,
        "icon-size": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 12, 0.85],
        "icon-allow-overlap": true,
      },
      // più recente = più opaco
      paint: { "icon-opacity": ["interpolate", ["linear"], ["coalesce", ["get", "age"], 0], 0, 1, 30, 0.8, 120, 0.55, 365, 0.35] },
    });
  }
}

function removeLayers(map: MaplibreMap): void {
  try {
    for (const l of [L_LABEL, L_STATION, L_INCIDENT]) if (map.getLayer(l)) map.removeLayer(l);
    if (map.getSource(SRC)) map.removeSource(SRC);
  } catch {
    /* stile in ricarica */
  }
}

export type UseObservationsOpts = {
  visible: boolean;
  period?: ObsPeriod;
  dark?: boolean;
};

/** Gestisce sorgente, layer, fetch per viewport e click. Restituisce la feature selezionata. */
export function useObservationsLayer(
  mapRef: RefObject<MaplibreMap | null>,
  mapReady: boolean,
  styleEpoch: number,
  { visible, period = "30d", dark = false }: UseObservationsOpts,
): { selected: ObsSelection | null; clear: () => void; attribution: string | null } {
  const [selected, setSelected] = useState<ObsSelection | null>(null);
  const [attribution, setAttribution] = useState<string | null>(null);
  const clear = useCallback(() => setSelected(null), []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (!visible) {
      removeLayers(map);
      setSelected(null);
      return;
    }
    ensureLayers(map, dark);

    let ctrl: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      if (map.getZoom() < MIN_ZOOM) {
        (map.getSource(SRC) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [] });
        return;
      }
      const b = map.getBounds();
      const pad = 0.1;
      const w = b.getWest() - pad;
      const e = b.getEast() + pad;
      const s = b.getSouth() - pad;
      const n = b.getNorth() + pad;
      ctrl?.abort();
      ctrl = new AbortController();
      fetch(`/api/v2/observations?bbox=${[w, s, e, n].map((x) => x.toFixed(3)).join(",")}&period=${period}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: GeoJSON.FeatureCollection & { meta?: { providers?: { label: string; license: string }[] } }) => {
          (map.getSource(SRC) as GeoJSONSource | undefined)?.setData(j);
          const p = j.meta?.providers ?? [];
          setAttribution(p.length ? `Neve: ${p.map((x) => `${x.label} (${x.license})`).join(", ")}` : null);
        })
        .catch(() => {});
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 400);
    };
    load();
    map.on("moveend", schedule);

    const onClick = (ev: MapLayerMouseEvent) => {
      const f = ev.features?.[0];
      if (!f?.properties) return;
      const p = f.properties as Record<string, unknown>;
      const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
      if (p.kind === "station") {
        setSelected({
          kind: "station",
          id: String(p.id),
          name: String(p.name),
          hs: num(p.hs),
          hn24: num(p.hn24),
          ele: num(p.ele),
          provider: String(p.provider),
          t: num(p.t),
          stale: Number(p.stale) === 1,
        });
      } else {
        setSelected({
          kind: "incident",
          id: String(p.id),
          date: String(p.date),
          ele: num(p.ele),
          aspect: p.aspect ? String(p.aspect) : null,
          danger: num(p.danger),
          caught: num(p.caught),
          killed: num(p.killed),
          activity: p.activity ? String(p.activity) : null,
          place: p.place ? String(p.place) : null,
          source: String(p.source),
          license: String(p.license),
          attribution: String(p.attribution),
          url: String(p.url),
        });
      }
    };
    const enter = () => (map.getCanvas().style.cursor = "pointer");
    const leave = () => (map.getCanvas().style.cursor = "");
    for (const l of [L_STATION, L_INCIDENT]) {
      map.on("click", l, onClick);
      map.on("mouseenter", l, enter);
      map.on("mouseleave", l, leave);
    }
    return () => {
      if (timer) clearTimeout(timer);
      ctrl?.abort();
      try {
        map.off("moveend", schedule);
        for (const l of [L_STATION, L_INCIDENT]) {
          map.off("click", l, onClick);
          map.off("mouseenter", l, enter);
          map.off("mouseleave", l, leave);
        }
      } catch {
        /* mappa già rimossa */
      }
    };
  }, [mapRef, mapReady, styleEpoch, visible, period, dark]);

  return { selected, clear, attribution };
}
