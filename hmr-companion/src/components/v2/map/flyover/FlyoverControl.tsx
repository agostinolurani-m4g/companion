"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { GeoJSONSource, Map as MaplibreMap } from "maplibre-gl";
import Icon from "@/components/v2/ui/Icon";
import {
  boundsOf,
  buildFlyoverPath,
  cameraTarget,
  easeInOut,
  flyoverDuration,
  normAngle,
  positionAt,
  routeLength,
  type FlyoverPath,
} from "@/lib/map/flyover-path";

export type FlyoverControlProps = {
  mapRef: RefObject<MaplibreMap | null>;
  ready: boolean;
  /** Traccia [lng, lat] da sorvolare; il pulsante appare solo con ≥ 2 punti. */
  coords: [number, number][] | null;
  /** Elemento della mappa (radice .v2-map) dove montare il player in portal. */
  portalTarget: HTMLElement | null;
  /** Chiamato quando il sorvolo parte/finisce (es. per attivare il 3D). */
  onActiveChange?: (active: boolean) => void;
};

const MIN_LENGTH_M = 300;
const INTRO_S = 2.2;
const OUTRO_S = 7;
const SRC_TRAIL = "v2-flyover-trail";
const SRC_HEAD = "v2-flyover-head";
const LYR_GLOW = "v2-flyover-trail-glow";
const LYR_LINE = "v2-flyover-trail-line";
const LYR_HALO = "v2-flyover-head-halo";
const LYR_HEAD = "v2-flyover-head-core";
const SPEEDS = [1, 2, 4] as const;

type Cam = { center: [number, number]; zoom: number; bearing: number; pitch: number };

const EMPTY_FC = { type: "FeatureCollection", features: [] } as const;

function ensureLayers(map: MaplibreMap) {
  try {
    if (!map.getSource(SRC_TRAIL)) map.addSource(SRC_TRAIL, { type: "geojson", data: EMPTY_FC as never });
    if (!map.getSource(SRC_HEAD)) map.addSource(SRC_HEAD, { type: "geojson", data: EMPTY_FC as never });
    if (!map.getLayer(LYR_GLOW))
      map.addLayer({
        id: LYR_GLOW,
        type: "line",
        source: SRC_TRAIL,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#3ddc97", "line-width": 14, "line-blur": 10, "line-opacity": 0.55 },
      });
    if (!map.getLayer(LYR_LINE))
      map.addLayer({
        id: LYR_LINE,
        type: "line",
        source: SRC_TRAIL,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#b6ffe0", "line-width": 4.5 },
      });
    if (!map.getLayer(LYR_HALO))
      map.addLayer({
        id: LYR_HALO,
        type: "circle",
        source: SRC_HEAD,
        paint: { "circle-radius": 18, "circle-color": "#3ddc97", "circle-opacity": 0.35, "circle-blur": 0.8, "circle-pitch-alignment": "map" },
      });
    if (!map.getLayer(LYR_HEAD))
      map.addLayer({
        id: LYR_HEAD,
        type: "circle",
        source: SRC_HEAD,
        paint: { "circle-radius": 7, "circle-color": "#ffffff", "circle-stroke-color": "#3ddc97", "circle-stroke-width": 3, "circle-pitch-alignment": "map" },
      });
  } catch {
    /* stile non pronto: riprova a styledata */
  }
}

function removeLayers(map: MaplibreMap) {
  try {
    for (const id of [LYR_HEAD, LYR_HALO, LYR_LINE, LYR_GLOW]) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of [SRC_HEAD, SRC_TRAIL]) if (map.getSource(id)) map.removeSource(id);
  } catch {
    /* mappa già distrutta */
  }
}

function fmtTime(s: number) {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

function pickMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const m of ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return null;
}

export default function FlyoverControl({ mapRef, ready, coords, portalTarget, onActiveChange }: FlyoverControlProps) {
  // firma stabile: se il parent ricrea l'array con gli stessi punti il sorvolo non si interrompe
  const sig = coords && coords.length ? `${coords.length}|${coords[0]}|${coords[coords.length >> 1]}|${coords[coords.length - 1]}` : "";
  const path: FlyoverPath | null = useMemo(() => {
    if (!coords || coords.length < 2) return null;
    if (routeLength(coords) < MIN_LENGTH_M) return null;
    const p = buildFlyoverPath(coords);
    return p.pts.length >= 2 && p.total >= MIN_LENGTH_M ? p : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const [active, setActive] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [frac, setFrac] = useState(0);
  const [elev, setElev] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [canRecord, setCanRecord] = useState(false);

  // stato del motore (ref: nessun re-render per frame)
  const eng = useRef({
    time: 0,
    playing: false,
    speed: 1 as number,
    last: 0,
    raf: 0,
    saved: null as Cam | null,
    cam: null as Cam | null,
    outroFrom: null as Cam | null,
    overviewHold: false,
    lastUi: 0,
    lastTrail: 0,
    recorder: null as MediaRecorder | null,
    chunks: [] as Blob[],
    discardRec: false,
    overview: null as { center: [number, number]; zoom: number } | null,
  });
  const pathRef = useRef(path);
  const onActiveRef = useRef(onActiveChange);

  const duration = useMemo(() => (path ? flyoverDuration(path.total) : 30), [path]);
  const durRef = useRef(duration);
  useEffect(() => {
    pathRef.current = path;
    onActiveRef.current = onActiveChange;
    durRef.current = duration;
  });

  useEffect(() => {
    setCanRecord(typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype && pickMime() !== null);
  }, []);

  const setPlayingBoth = useCallback((v: boolean) => {
    eng.current.playing = v;
    setPlaying(v);
  }, []);

  const applyCam = useCallback((map: MaplibreMap, c: Cam) => {
    map.jumpTo({ center: c.center, zoom: c.zoom, bearing: c.bearing, pitch: c.pitch });
  }, []);

  const exaggeration = useCallback((map: MaplibreMap) => {
    try {
      return map.getTerrain()?.exaggeration || 1;
    } catch {
      return 1;
    }
  }, []);

  /** Disegna lo stato al tempo e.time. */
  const render = useCallback(
    (snap: boolean, dt: number) => {
      const map = mapRef.current;
      const p = pathRef.current;
      if (!map || !p) return;
      const e = eng.current;
      const D = durRef.current;
      const f = Math.min(1, Math.max(0, (e.time - INTRO_S) / D));
      const marker = positionAt(p, f);

      if (e.overviewHold) {
        // panoramica statica (reduced motion): camera lasciata sull'overview
      } else if (e.time < INTRO_S) {
        const from = e.saved!;
        const tg = cameraTarget(p, 0);
        const u = easeInOut(e.time / INTRO_S);
        const cam: Cam = {
          center: [from.center[0] + (tg.center[0] - from.center[0]) * u, from.center[1] + (tg.center[1] - from.center[1]) * u],
          zoom: from.zoom + (tg.zoom - from.zoom) * u,
          bearing: from.bearing + normAngle(tg.bearing - from.bearing) * u,
          pitch: from.pitch + (tg.pitch - from.pitch) * u,
        };
        e.cam = cam;
        e.outroFrom = null;
        applyCam(map, cam);
      } else if (e.time <= INTRO_S + D) {
        const tg = cameraTarget(p, f);
        const target: Cam = { center: tg.center, zoom: tg.zoom, bearing: tg.bearing, pitch: tg.pitch };
        let cam = e.cam;
        if (!cam || snap) cam = target;
        else {
          const a = 1 - Math.exp(-dt * 5);
          const bAlpha = 1 - Math.exp(-dt * 3.5);
          cam = {
            center: [cam.center[0] + (target.center[0] - cam.center[0]) * a, cam.center[1] + (target.center[1] - cam.center[1]) * a],
            zoom: cam.zoom + (target.zoom - cam.zoom) * a,
            bearing: (cam.bearing + normAngle(target.bearing - cam.bearing) * bAlpha + 360) % 360,
            pitch: cam.pitch + (target.pitch - cam.pitch) * a,
          };
        }
        e.cam = cam;
        e.outroFrom = null;
        applyCam(map, cam);
      } else {
        // outro: allontanamento verso la panoramica con lenta rotazione
        const from = e.outroFrom ?? (e.outroFrom = e.cam ?? { ...cameraTarget(p, 1), center: cameraTarget(p, 1).center });
        const ov = e.overview!;
        const u = easeInOut(Math.min(1, (e.time - INTRO_S - D) / OUTRO_S));
        const cam: Cam = {
          center: [from.center[0] + (ov.center[0] - from.center[0]) * u, from.center[1] + (ov.center[1] - from.center[1]) * u],
          zoom: from.zoom + (ov.zoom - from.zoom) * u,
          bearing: (from.bearing + 50 * u + 360) % 360,
          pitch: from.pitch + (50 - from.pitch) * u,
        };
        applyCam(map, cam);
      }

      // scia e testa (throttle ~12 Hz)
      const now = performance.now();
      if (snap || now - e.lastTrail > 80 || f >= 1) {
        e.lastTrail = now;
        const trailCoords = p.pts.slice(0, marker.index + 1);
        trailCoords.push([marker.lng, marker.lat]);
        try {
          (map.getSource(SRC_TRAIL) as GeoJSONSource | undefined)?.setData({
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: trailCoords.length >= 2 ? trailCoords : [...trailCoords, trailCoords[0]] },
          });
          (map.getSource(SRC_HEAD) as GeoJSONSource | undefined)?.setData({
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: [marker.lng, marker.lat] },
          });
        } catch {
          /* stile in cambio */
        }
      }
      if (snap || now - e.lastUi > 110) {
        e.lastUi = now;
        setFrac(f);
        try {
          const h = map.queryTerrainElevation([marker.lng, marker.lat]);
          setElev(h == null ? null : Math.round(h / exaggeration(map)));
        } catch {
          setElev(null);
        }
      }
    },
    [mapRef, applyCam, exaggeration],
  );

  const finishRecording = useCallback((discard: boolean) => {
    const e = eng.current;
    const rec = e.recorder;
    if (!rec) return;
    e.discardRec = discard;
    e.recorder = null;
    try {
      if (rec.state !== "inactive") rec.stop();
    } catch {
      /* già fermo */
    }
    setRecording(false);
  }, []);

  const stopLoop = useCallback(() => {
    const e = eng.current;
    if (e.raf) cancelAnimationFrame(e.raf);
    e.raf = 0;
  }, []);

  const tickRef = useRef<(ts: number) => void>(() => {});
  const tick = useCallback(
    (ts: number) => {
      const e = eng.current;
      e.raf = requestAnimationFrame((t) => tickRef.current(t));
      const dt = Math.min(0.1, Math.max(0, (ts - (e.last || ts)) / 1000));
      e.last = ts;
      if (!e.playing) return;
      const total = INTRO_S + durRef.current + OUTRO_S;
      e.time += dt * e.speed;
      if (e.time >= total) {
        e.time = total;
        render(false, dt);
        setPlayingBoth(false);
        if (e.recorder) finishRecording(false);
        return;
      }
      render(false, dt);
    },
    [render, setPlayingBoth, finishRecording],
  );
  useEffect(() => {
    tickRef.current = tick;
  }, [tick]);

  const close = useCallback(() => {
    const e = eng.current;
    stopLoop();
    finishRecording(true);
    setPlayingBoth(false);
    const map = mapRef.current;
    if (map) {
      removeLayers(map);
      const s = e.saved;
      if (s) {
        try {
          map.easeTo({ center: s.center, zoom: s.zoom, pitch: s.pitch, bearing: s.bearing, duration: 700 });
        } catch {
          /* mappa distrutta */
        }
      }
    }
    e.saved = null;
    e.cam = null;
    setActive(false);
    onActiveRef.current?.(false);
  }, [mapRef, stopLoop, finishRecording, setPlayingBoth]);

  const start = useCallback(() => {
    const map = mapRef.current;
    const p = pathRef.current;
    if (!map || !p) return;
    const e = eng.current;
    const c = map.getCenter();
    e.saved = { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    e.cam = null;
    e.outroFrom = null;
    e.time = 0;
    e.speed = 1;
    e.last = 0;
    setSpeed(1);
    setFrac(0);

    const [w, s, ea, n] = boundsOf(p.pts);
    let ovZoom = Math.max(8, cameraTarget(p, 0).zoom - 2.5);
    try {
      const cf = map.cameraForBounds([[w, s], [ea, n]], { padding: 90, pitch: 50, bearing: 0 });
      if (cf?.zoom != null) ovZoom = Math.min(cf.zoom, 16);
    } catch {
      /* usa fallback */
    }
    e.overview = { center: [(w + ea) / 2, (s + n) / 2], zoom: ovZoom };

    setActive(true);
    onActiveRef.current?.(true);
    ensureLayers(map);

    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      e.overviewHold = true;
      map.jumpTo({ center: e.overview.center, zoom: e.overview.zoom, pitch: 50, bearing: 0 });
      setPlayingBoth(false);
    } else {
      e.overviewHold = false;
      setPlayingBoth(true);
    }
    // 1° frame dopo un tick, così il 3D (terreno) ha tempo di applicarsi
    render(true, 0);
    stopLoop();
    e.raf = requestAnimationFrame(tick);
  }, [mapRef, render, stopLoop, tick, setPlayingBoth]);

  const togglePlay = useCallback(() => {
    const e = eng.current;
    if (e.playing) {
      setPlayingBoth(false);
      return;
    }
    e.overviewHold = false;
    if (e.time >= INTRO_S + durRef.current + OUTRO_S - 0.01) {
      e.time = 0;
      e.cam = null;
      e.outroFrom = null;
    }
    e.cam = null; // riparti dalla camera corrente senza scatti
    e.last = 0;
    setPlayingBoth(true);
  }, [setPlayingBoth]);

  const scrub = useCallback(
    (f: number) => {
      const e = eng.current;
      if (e.overviewHold) {
        e.overviewHold = false;
        const map = mapRef.current;
        if (map) {
          const c = map.getCenter();
          e.saved ??= { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
        }
      }
      e.time = INTRO_S + f * durRef.current;
      e.cam = null;
      e.outroFrom = null;
      render(true, 0);
    },
    [mapRef, render],
  );

  const changeSpeed = useCallback(() => {
    const e = eng.current;
    const i = SPEEDS.indexOf(e.speed as (typeof SPEEDS)[number]);
    const next = SPEEDS[(i + 1) % SPEEDS.length];
    e.speed = next;
    setSpeed(next);
  }, []);

  const startRecording = useCallback(() => {
    const map = mapRef.current;
    const mime = pickMime();
    if (!map || !mime) return;
    const e = eng.current;
    try {
      const stream = map.getCanvas().captureStream(30);
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
      e.chunks = [];
      e.discardRec = false;
      rec.ondataavailable = (ev) => {
        if (ev.data.size) e.chunks.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (e.discardRec || !e.chunks.length) return;
        const blob = new Blob(e.chunks, { type: "video/webm" });
        const a = document.createElement("a");
        const d = new Date();
        const pad = (n: number) => String(n).padStart(2, "0");
        a.href = URL.createObjectURL(blob);
        a.download = `sorvolo-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      };
      e.recorder = rec;
      // riparte da capo a 1x
      e.overviewHold = false;
      e.time = 0;
      e.cam = null;
      e.outroFrom = null;
      e.speed = 1;
      e.last = 0;
      setSpeed(1);
      rec.start(500);
      setRecording(true);
      setPlayingBoth(true);
    } catch {
      e.recorder = null;
      setRecording(false);
    }
  }, [mapRef, setPlayingBoth]);

  // tastiera
  useEffect(() => {
    if (!active) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        close();
      } else if (ev.key === " " && !(ev.target instanceof HTMLInputElement && ev.target.type !== "range")) {
        ev.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, close, togglePlay]);

  // interazione utente sulla mappa => pausa; cambio stile => ricrea layer
  useEffect(() => {
    const map = mapRef.current;
    if (!active || !map) return;
    const onUser = (ev: { originalEvent?: unknown }) => {
      if (ev.originalEvent && eng.current.playing && !eng.current.recorder) setPlayingBoth(false);
    };
    const onStyle = () => {
      if (!map.getSource(SRC_TRAIL) || !map.getLayer(LYR_HEAD)) {
        ensureLayers(map);
        render(true, 0);
      }
    };
    const evs = ["dragstart", "zoomstart", "rotatestart", "pitchstart"] as const;
    evs.forEach((n) => map.on(n, onUser));
    map.on("styledata", onStyle);
    return () => {
      evs.forEach((n) => map.off(n, onUser));
      map.off("styledata", onStyle);
    };
  }, [active, mapRef, render, setPlayingBoth]);

  // le coordinate cambiano o il percorso non è più valido => chiudi
  useEffect(() => {
    if (active) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // smontaggio
  useEffect(() => {
    const e = eng.current;
    const map = mapRef.current;
    return () => {
      if (e.raf) cancelAnimationFrame(e.raf);
      e.raf = 0;
      e.playing = false;
      if (e.recorder) {
        e.discardRec = true;
        try {
          e.recorder.stop();
        } catch {
          /* noop */
        }
        e.recorder = null;
      }
      if (map && e.saved) removeLayers(map);
    };
  }, [mapRef]);

  if (!path || !ready) return null;

  const doneKm = (frac * path.total) / 1000;
  const totalKm = path.total / 1000;
  const elapsed = frac * duration;

  return (
    <>
      <button
        type="button"
        className="ui-icon-btn"
        onClick={() => (active ? close() : start())}
        aria-pressed={active}
        aria-label="Sorvolo 3D"
        title="Sorvolo 3D"
      >
        <Icon name="film" />
      </button>
      {active && portalTarget
        ? createPortal(
            <div className="v2-flyover-player ui-glass" role="group" aria-label="Sorvolo 3D">
              <input
                type="range"
                className="v2-flyover-range"
                min={0}
                max={1000}
                value={Math.round(frac * 1000)}
                style={{ ["--p" as string]: `${frac * 100}%` }}
                onChange={(ev) => scrub(Number(ev.target.value) / 1000)}
                aria-label="Avanzamento"
              />
              <div className="v2-flyover-row">
                <button type="button" className="ui-icon-btn" onClick={togglePlay} aria-label={playing ? "Pausa" : "Riproduci"} title={playing ? "Pausa (spazio)" : "Riproduci (spazio)"}>
                  <Icon name={playing ? "pause" : "play"} />
                </button>
                <button type="button" className="v2-flyover-speed" onClick={changeSpeed} aria-label="Velocità" title="Velocità">
                  {speed}×
                </button>
                <div className="v2-flyover-stats">
                  <span>
                    <b>{doneKm.toFixed(1)}</b> / {totalKm.toFixed(1)} km
                  </span>
                  <span>
                    <b>{elev == null ? "–" : elev}</b> m
                  </span>
                  <span>
                    {fmtTime(elapsed)} / {fmtTime(duration)}
                  </span>
                  {recording ? <span className="v2-flyover-rec">REC</span> : null}
                </div>
                {canRecord ? (
                  <button
                    type="button"
                    className="ui-icon-btn"
                    onClick={() => (recording ? finishRecording(true) : startRecording())}
                    aria-label={recording ? "Annulla registrazione" : "Salva video"}
                    title={recording ? "Annulla registrazione" : "Salva video"}
                    aria-pressed={recording}
                  >
                    <Icon name="video" />
                  </button>
                ) : null}
                <button type="button" className="ui-icon-btn" onClick={close} aria-label="Chiudi" title="Chiudi (Esc)">
                  <Icon name="close" />
                </button>
              </div>
            </div>,
            portalTarget,
          )
        : null}
    </>
  );
}
