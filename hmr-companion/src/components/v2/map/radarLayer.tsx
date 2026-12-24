"use client";

import type { Map as MaplibreMap } from "maplibre-gl";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import Icon from "@/components/v2/ui/Icon";
import {
  fetchRadarFrames,
  isRadarStale,
  RADAR_MAX_ZOOM,
  RADAR_RAIN_LEGEND,
  RADAR_REFRESH_MS,
  RADAR_SNOW_LEGEND,
  radarAgeText,
  radarClock,
  radarTilesUrl,
  type RadarFrames,
} from "@/lib/map/rainviewer";

/**
 * Radar animato: una sorgente raster per fotogramma (tutte caricate subito, così
 * l'animazione non sfarfalla), si mostra solo quella corrente cambiando l'opacità.
 */

const PREFIX = "overlay-radar-";
const OPACITY = 0.65;
const STEP_MS = 650;
/** Pausa sull'ultimo fotogramma prima di ricominciare. */
const HOLD_LAST_MS = 1800;

function frameSourceId(time: number) {
  return `${PREFIX}${time}`;
}
function frameLayerId(time: number) {
  return `${PREFIX}${time}-layer`;
}

function radarIdsOnMap(map: MaplibreMap): number[] {
  const style = map.getStyle();
  if (!style?.sources) return [];
  return Object.keys(style.sources)
    .filter((id) => id.startsWith(PREFIX))
    .map((id) => Number(id.slice(PREFIX.length)))
    .filter(Number.isFinite);
}

function removeAll(map: MaplibreMap) {
  for (const t of radarIdsOnMap(map)) {
    if (map.getLayer(frameLayerId(t))) map.removeLayer(frameLayerId(t));
    if (map.getSource(frameSourceId(t))) map.removeSource(frameSourceId(t));
  }
}

/** Allinea le sorgenti della mappa ai fotogrammi: aggiunge i nuovi, toglie i vecchi. */
function syncFrames(map: MaplibreMap, data: RadarFrames) {
  const wanted = new Set(data.frames.map((f) => f.time));
  for (const t of radarIdsOnMap(map)) {
    if (wanted.has(t)) continue;
    if (map.getLayer(frameLayerId(t))) map.removeLayer(frameLayerId(t));
    if (map.getSource(frameSourceId(t))) map.removeSource(frameSourceId(t));
  }
  const before = map.getLayer("v2-poi-radius") ? "v2-poi-radius" : undefined;
  for (const f of data.frames) {
    if (map.getSource(frameSourceId(f.time))) continue;
    map.addSource(frameSourceId(f.time), {
      type: "raster",
      tiles: [radarTilesUrl(data.host, f.path)],
      tileSize: 256,
      maxzoom: RADAR_MAX_ZOOM,
      attribution: '<a href="https://www.rainviewer.com/" target="_blank" rel="noopener">© RainViewer</a>',
    });
    map.addLayer(
      {
        id: frameLayerId(f.time),
        type: "raster",
        source: frameSourceId(f.time),
        paint: { "raster-opacity": 0, "raster-opacity-transition": { duration: 0, delay: 0 }, "raster-fade-duration": 0 },
      },
      before,
    );
  }
}

function showFrame(map: MaplibreMap, data: RadarFrames, index: number) {
  data.frames.forEach((f, i) => {
    const id = frameLayerId(f.time);
    if (map.getLayer(id)) map.setPaintProperty(id, "raster-opacity", i === index ? OPACITY : 0);
  });
}

export type RadarState = {
  data: RadarFrames | null;
  index: number;
  playing: boolean;
  loading: boolean;
  failed: boolean;
  setIndex: (i: number) => void;
  togglePlay: () => void;
  refresh: () => void;
};

export function useRadarLayer(
  mapRef: RefObject<MaplibreMap | null>,
  mapReady: boolean,
  styleEpoch: number,
  visible: boolean,
): RadarState {
  const [data, setData] = useState<RadarFrames | null>(null);
  const [index, setIndexState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Fotogrammi del caricamento precedente: chi guardava l'ultimo resta sull'ultimo. */
  const prevLenRef = useRef(0);

  const load = useCallback(async (force: boolean) => {
    setLoading(true);
    const r = await fetchRadarFrames(force);
    setLoading(false);
    if (!r) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setData((prev) => {
      // Stessi fotogrammi: niente da rifare.
      if (prev && prev.frames.length === r.frames.length && prev.frames.at(-1)?.time === r.frames.at(-1)?.time) return prev;
      return r;
    });
  }, []);

  // Caricamento all'accensione + aggiornamento periodico e al ritorno sulla pagina.
  useEffect(() => {
    if (!visible) {
      setPlaying(false);
      prevLenRef.current = 0;
      return;
    }
    void load(false);
    const iv = setInterval(() => void load(true), RADAR_REFRESH_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") void load(false);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [visible, load]);

  // Nuovi fotogrammi: all'apertura e se si stava guardando l'ultimo, si va all'ultimo.
  useEffect(() => {
    if (!data) return;
    const prevLen = prevLenRef.current;
    const n = data.frames.length;
    prevLenRef.current = n;
    setIndexState((i) => (prevLen === 0 || i >= prevLen - 1 || i >= n ? n - 1 : i));
  }, [data]);

  // Sorgenti sulla mappa.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.isStyleLoaded()) return;
    if (!visible || !data) {
      removeAll(map);
      return;
    }
    syncFrames(map, data);
  }, [mapRef, mapReady, styleEpoch, visible, data]);

  // Fotogramma visibile.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !visible || !data) return;
    showFrame(map, data, index);
  }, [mapRef, mapReady, styleEpoch, visible, data, index]);

  // Animazione.
  useEffect(() => {
    if (!playing || !data || data.frames.length < 2) return;
    const last = data.frames.length - 1;
    const t = setTimeout(
      () => {
        setIndexState((i) => (i >= last ? 0 : i + 1));
      },
      index >= last ? HOLD_LAST_MS : STEP_MS,
    );
    return () => clearTimeout(t);
  }, [playing, data, index]);

  const setIndex = useCallback((i: number) => {
    setPlaying(false);
    setIndexState(i);
  }, []);
  const togglePlay = useCallback(() => setPlaying((p) => !p), []);
  const refresh = useCallback(() => void load(true), [load]);

  return { data, index, playing, loading, failed, setIndex, togglePlay, refresh };
}

/** Barra del radar: play/pausa, cursore temporale, ora ed età, legenda, avvertenza montagna. */
export function RadarControl({ radar, top }: { radar: RadarState; /** Distanza dall'alto (CSS), sotto la ricerca. */ top: string }) {
  const { data, index, playing, loading, failed } = radar;
  const [now, setNow] = useState(() => Date.now());
  const [legendOpen, setLegendOpen] = useState(false);
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(iv);
  }, []);

  const frame = data?.frames[index] ?? null;
  const stale = !!data && isRadarStale(data, now);
  const n = data?.frames.length ?? 0;

  return (
    <div
      className="ui-glass pointer-events-auto absolute z-20 w-[min(22rem,calc(100%-4.75rem))] rounded-lg px-2.5 py-2 text-[11px]"
      style={{ top, left: "calc(var(--v2-pad-l, 0px) + 0.625rem)" }}
      role="group"
      aria-label="Radar precipitazioni"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="ui-icon-btn !h-11 !w-11 shrink-0"
          onClick={radar.togglePlay}
          disabled={n < 2}
          aria-label={playing ? "Ferma animazione radar" : "Anima radar ultime 2 ore"}
          title={playing ? "Pausa" : "Anima le ultime 2 ore"}
        >
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate font-semibold">
              Radar {frame ? radarClock(frame.time) : loading ? "…" : "—"}
              {frame ? <span className="ml-1 font-normal text-[color:var(--hmr-muted)]">{radarAgeText(frame.time, now)}</span> : null}
            </p>
            <button
              type="button"
              className="shrink-0 text-[10.5px] text-[color:var(--hmr-muted)] underline-offset-2 hover:underline"
              onClick={() => setLegendOpen((v) => !v)}
              aria-expanded={legendOpen}
            >
              {legendOpen ? "Chiudi" : "Legenda e limiti"}
            </button>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0, n - 1)}
            step={1}
            value={Math.min(index, Math.max(0, n - 1))}
            onChange={(e) => radar.setIndex(Number(e.target.value))}
            disabled={n < 2}
            className="mt-1 h-6 w-full accent-[color:var(--hmr-accent)]"
            aria-label="Ora della scansione radar"
            aria-valuetext={frame ? `${radarClock(frame.time)}, ${radarAgeText(frame.time, now)}` : undefined}
          />
        </div>
      </div>

      {failed || stale ? (
        <p className="mt-1 flex items-center gap-1 font-semibold text-[color:var(--hmr-danger)]" role="status">
          <Icon name="alert" size={14} />
          {failed && !data ? "Radar non disponibile." : "Radar non aggiornato: l'ultima scansione è vecchia."}
          <button type="button" className="ml-auto underline" onClick={radar.refresh}>
            Riprova
          </button>
        </p>
      ) : null}

      {legendOpen ? (
        <div className="mt-1.5 space-y-1 border-t border-[color:var(--hmr-border)] pt-1.5">
          <div className="flex flex-wrap gap-x-2 gap-y-0.5">
            {RADAR_RAIN_LEGEND.map((c) => (
              <span key={c.label} className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-3 rounded-sm border border-black/10" style={{ background: c.color }} />
                {c.label}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-2 gap-y-0.5">
            {RADAR_SNOW_LEGEND.map((c) => (
              <span key={c.label} className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-3 rounded-sm border border-black/10" style={{ background: c.color }} />
                {c.label}
              </span>
            ))}
          </div>
          <p className="leading-snug text-[color:var(--hmr-muted)]">
            In montagna il radar è poco affidabile: le creste schermano le valli e la neve debole spesso non si vede. Dettaglio ~1 km, ultime 2 ore,
            nessuna previsione.
          </p>
        </div>
      ) : null}
    </div>
  );
}
