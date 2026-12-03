"use client";

/* Pipeline GPS imperativa (callback esterne, camera MapLibre): ref sincronizzati a ogni render di proposito. */
/* eslint-disable react-hooks/refs, react-hooks/immutability */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type { Map as MaplibreMap } from "maplibre-gl";
import MapCore from "@/components/v2/map/MapCore";
import Icon from "@/components/v2/ui/Icon";
import { useV2Theme } from "@/components/v2/ui/theme";
import { sampleElevationsForLine } from "@/lib/elevation";
import {
  angleDiff,
  buildNavRoute,
  computeProgress,
  destination,
  extractManeuvers,
  extractNotices,
  formatDistM,
  haversineM,
  maneuverLabel,
  noticeLabel,
  OffRouteDetector,
  pointAt,
  projectAlong,
  RouteSnapper,
  VoiceScheduler,
  type ElevationInput,
  type Fix,
  type NavProgress,
} from "@/lib/nav";
import { estimateDurationMin } from "@/lib/route-time";
import type { UserRouteActivity } from "@/lib/sports";
import MiniProfile from "./MiniProfile";
import TurnArrow from "./TurnArrow";

export type NavWaypoint = { lng: number; lat: number; label?: string };

type Props = {
  coords: [number, number][];
  waypoints?: NavWaypoint[];
  activity: UserRouteActivity;
  /** Quote già calcolate per `coords` (altrimenti vengono campionate qui). */
  elevation?: ElevationInput | null;
  onExit: () => void;
  /** Parte direttamente in simulazione (prove su desktop). */
  startSimulated?: boolean;
};

type GpsState = "asking" | "active" | "denied" | "unavailable";

type Live = {
  prog: NavProgress;
  lng: number;
  lat: number;
  offM: number;
  heading: number;
  acc: number | null;
  speed: number | null;
};

const MUTE_KEY = "hmr.nav.mute";
const DONE_SRC = "v2-nav-done";
const NEXT_SRC = "v2-nav-next";
const SIM_SPEEDS = [1, 2, 5, 10] as const;

function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function hms(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")} h` : `${m} min`;
}

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

function pickItalianVoice(): SpeechSynthesisVoice | null {
  try {
    const vs = window.speechSynthesis.getVoices();
    return vs.find((v) => v.lang.toLowerCase().startsWith("it")) ?? null;
  } catch {
    return null;
  }
}

function ensureLayers(map: MaplibreMap) {
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  if (!map.getSource(DONE_SRC)) {
    map.addSource(DONE_SRC, { type: "geojson", data: empty });
    map.addLayer({
      id: "v2-nav-done-casing",
      type: "line",
      source: DONE_SRC,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#7a8497", "line-width": 8, "line-opacity": 0.92 },
    });
    map.addLayer({
      id: "v2-nav-done-line",
      type: "line",
      source: DONE_SRC,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#c3cad6", "line-width": 4, "line-opacity": 0.55 },
    });
  }
  if (!map.getSource(NEXT_SRC)) {
    map.addSource(NEXT_SRC, { type: "geojson", data: empty });
    map.addLayer({
      id: "v2-nav-next-ring",
      type: "circle",
      source: NEXT_SRC,
      paint: { "circle-radius": 9, "circle-color": "#ffffff", "circle-stroke-color": "#0d9b68", "circle-stroke-width": 4 },
    });
  }
}

export default function V2Navigation({ coords, waypoints = [], activity, elevation = null, onExit, startSimulated = false }: Props) {
  const { theme } = useV2Theme();
  const [activeCoords, setActiveCoords] = useState<[number, number][]>(coords);
  const [elev, setElev] = useState<ElevationInput | null>(elevation);
  const [gps, setGps] = useState<GpsState>(startSimulated ? "active" : "asking");
  const [sim, setSim] = useState(startSimulated);
  const [simMult, setSimMult] = useState<number>(5);
  const [simPaused, setSimPaused] = useState(false);
  const [simOff, setSimOff] = useState(false);
  const [muted, setMuted] = useState(false);
  const [follow, setFollow] = useState(true);
  const [live, setLive] = useState<Live | null>(null);
  const [off, setOff] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const [rerouteErr, setRerouteErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [map, setMap] = useState<MaplibreMap | null>(null);

  const route = useMemo(() => buildNavRoute(activeCoords, elev), [activeCoords, elev]);
  const maneuvers = useMemo(() => extractManeuvers(route), [route]);
  const notices = useMemo(() => extractNotices(route), [route]);
  const fitBbox = useMemo(() => {
    let w = Infinity;
    let s = Infinity;
    let e = -Infinity;
    let n = -Infinity;
    for (const [x, y] of coords) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
    return { bbox: [w, s, e, n] as [number, number, number, number], key: 1, padding: 60 };
  }, [coords]);

  // Stato mutabile della pipeline: ref, perche' i fix arrivano da callback esterne.
  const nav = useRef({ route, maneuvers, notices, activity });
  nav.current = { route, maneuvers, notices, activity };
  const snapperRef = useRef<RouteSnapper | null>(null);
  const offRef = useRef(new OffRouteDetector());
  const voiceRef = useRef(new VoiceScheduler());
  const mutedRef = useRef(false);
  const followRef = useRef(true);
  const lastFixRef = useRef<Fix | null>(null);
  const prevFixRef = useRef<{ lng: number; lat: number; t: number; along: number } | null>(null);
  const speedEmaRef = useRef<number | null>(null);
  const bearingRef = useRef<number | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const markerElRef = useRef<HTMLDivElement | null>(null);
  const simAlongRef = useRef(0);
  const simStateRef = useRef({ mult: simMult, paused: simPaused, off: simOff });
  simStateRef.current = { mult: simMult, paused: simPaused, off: simOff };
  const remainingWpsRef = useRef<NavWaypoint[]>(waypoints.slice(1));

  /* ───────── Quote (prop oppure campionate) ───────── */
  useEffect(() => {
    if (activeCoords === coords && elevation) {
      setElev(elevation);
      return;
    }
    let cancelled = false;
    void sampleElevationsForLine(activeCoords.map((c) => [c[0], c[1]] as [number, number]))
      .then((r) => {
        if (cancelled) return;
        setElev(r.available ? { distanceKm: r.distanceKm, elevationM: r.elevationM } : null);
      })
      .catch(() => {
        if (!cancelled) setElev(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeCoords, coords, elevation]);

  // Nuovo percorso (o nuove quote): aggancio da zero, la voce ricomincia.
  useEffect(() => {
    snapperRef.current = new RouteSnapper(route);
    voiceRef.current.reset();
    offRef.current.reset();
    prevFixRef.current = null;
  }, [route]);

  /* ───────── Preferenze, orologio ───────── */
  useEffect(() => {
    const m = readMuted();
    mutedRef.current = m;
    setMuted(m);
  }, []);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    try {
      window.localStorage.setItem(MUTE_KEY, next ? "1" : "0");
      if (next) window.speechSynthesis?.cancel();
    } catch {
      /* storage/voce non disponibili */
    }
  }, []);

  const speak = useCallback((text: string, haptic: boolean) => {
    if (haptic) {
      try {
        navigator.vibrate?.([180, 90, 180]);
      } catch {
        /* non supportato */
      }
    }
    if (mutedRef.current) return;
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "it-IT";
      const v = pickItalianVoice();
      if (v) u.voice = v;
      synth.speak(u);
    } catch {
      /* sintesi non disponibile */
    }
  }, []);

  /* ───────── Schermo sempre acceso ───────── */
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> };
    let sentinel: Sentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Sentinel> } }).wakeLock;
        if (!wl || document.visibilityState !== "visible") return;
        const s = await wl.request("screen");
        if (cancelled) void s.release().catch(() => {});
        else sentinel = s;
      } catch {
        /* negato (batteria, permessi): si va avanti senza */
      }
    };
    const onVis = () => {
      if (document.visibilityState === "visible") void acquire();
      else if (sentinel) {
        void sentinel.release().catch(() => {});
        sentinel = null;
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, []);

  /* ───────── Esc ed uscita ───────── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onExit();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      try {
        window.speechSynthesis?.cancel();
      } catch {
        /* ok */
      }
    };
  }, [onExit]);

  /* ───────── Mappa: livelli, marker, camera ───────── */
  const onMapReady = useCallback((m: MaplibreMap | null) => setMap(m), []);

  useEffect(() => {
    if (!map) return;
    const el = document.createElement("div");
    el.className = "v2-nav-me";
    el.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 20 21 12 17 4 21Z" fill="#0d9b68" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    markerElRef.current = el;
    const mk = new maplibregl.Marker({ element: el, rotationAlignment: "map", pitchAlignment: "map" }).setLngLat(map.getCenter()).addTo(map);
    mk.getElement().style.display = "none";
    markerRef.current = mk;
    const onStyle = () => {
      try {
        if (map.isStyleLoaded()) ensureLayers(map);
      } catch {
        /* stile in ricarica */
      }
    };
    onStyle();
    map.on("styledata", onStyle);
    const onUser = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) {
        followRef.current = false;
        setFollow(false);
      }
    };
    map.on("dragstart", onUser);
    map.on("rotatestart", onUser);
    map.on("pitchstart", onUser);
    return () => {
      map.off("styledata", onStyle);
      map.off("dragstart", onUser);
      map.off("rotatestart", onUser);
      map.off("pitchstart", onUser);
      mk.remove();
      markerRef.current = null;
    };
  }, [map]);

  const recenter = useCallback(() => {
    followRef.current = true;
    setFollow(true);
    const l = lastLiveRef.current;
    if (l && map) {
      map.easeTo({
        center: [l.lng, l.lat],
        bearing: bearingRef.current ?? l.heading,
        pitch: 60,
        zoom: Math.max(map.getZoom(), 16.5),
        padding: { top: 220, bottom: 0, left: 0, right: 0 },
        duration: 600,
      });
    }
  }, [map]);
  const lastLiveRef = useRef<Live | null>(null);

  // Percorso già fatto (attenuato) e prossima manovra.
  useEffect(() => {
    if (!map || !live) return;
    try {
      if (!map.isStyleLoaded()) return;
      ensureLayers(map);
      const a = Math.max(0, live.prog.alongM);
      const done: [number, number][] = [];
      for (let i = 0; i < route.coords.length && route.cumM[i] <= a; i++) done.push(route.coords[i]);
      const p = pointAt(route, a);
      done.push([p.lng, p.lat]);
      (map.getSource(DONE_SRC) as maplibregl.GeoJSONSource | undefined)?.setData({
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: done.length >= 2 ? done : [] },
      } as GeoJSON.Feature);
      const nx = live.prog.next;
      (map.getSource(NEXT_SRC) as maplibregl.GeoJSONSource | undefined)?.setData({
        type: "FeatureCollection",
        features: nx && nx.kind !== "straight" ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [nx.lng, nx.lat] } }] : [],
      });
    } catch {
      /* stile non pronto: al prossimo fix */
    }
  }, [map, live, route]);

  /* ───────── Pipeline: fix -> aggancio -> progresso -> voce -> camera ───────── */
  const processFix = useCallback(
    (fix: Fix) => {
      const { route: r, maneuvers: ms, notices: ns, activity: act } = nav.current;
      let snapper = snapperRef.current;
      if (!snapper) {
        snapper = new RouteSnapper(r);
        snapperRef.current = snapper;
      }
      lastFixRef.current = fix;
      const s = snapper.snap(fix);
      if (!s) return;
      setStartedAt((v) => v ?? fix.t);

      // Velocità: dal GPS, altrimenti dal progresso lungo il percorso (media mobile).
      const pf = prevFixRef.current;
      let speed = fix.speed != null && Number.isFinite(fix.speed) ? fix.speed : null;
      if (speed == null && pf && fix.t > pf.t) {
        const dt = (fix.t - pf.t) / 1000;
        if (dt > 0.3) speed = Math.max(0, (s.alongM - pf.along) / dt);
      }
      if (speed != null) speedEmaRef.current = speedEmaRef.current == null ? speed : speedEmaRef.current * 0.7 + speed * 0.3;
      prevFixRef.current = { lng: fix.lng, lat: fix.lat, t: fix.t, along: s.alongM };

      const onRoute = s.offM <= 40;
      let heading = fix.heading != null && Number.isFinite(fix.heading) ? fix.heading : null;
      if (heading == null && pf && haversineM([pf.lng, pf.lat], [fix.lng, fix.lat]) > 5) {
        heading = (Math.atan2((fix.lng - pf.lng) * Math.cos((fix.lat * Math.PI) / 180), fix.lat - pf.lat) * 180) / Math.PI;
        heading = (heading + 360) % 360;
      }
      const routeHeading = pointAt(r, Math.min(r.totalM, s.alongM + 15)).heading;
      const camHeading = onRoute ? routeHeading : (heading ?? bearingRef.current ?? routeHeading);
      const pos = onRoute ? { lng: s.lng, lat: s.lat } : { lng: fix.lng, lat: fix.lat };

      const prog = computeProgress(r, ms, s.alongM, act, fix.t);
      const nextLive: Live = {
        prog,
        lng: pos.lng,
        lat: pos.lat,
        offM: s.offM,
        heading: camHeading,
        acc: fix.acc ?? null,
        speed: speedEmaRef.current,
      };
      lastLiveRef.current = nextLive;
      setLive(nextLive);

      // Fuori rotta / rientro.
      const ev = offRef.current.update(fix.t, s.offM, fix.acc);
      if (ev === "off") {
        setOff(true);
        speak("Sei fuori percorso", true);
      } else if (ev === "back") {
        setOff(false);
        setRerouteErr(null);
        speak("Di nuovo sul percorso", false);
      }

      // Voce, solo se si è sul percorso.
      if (!offRef.current.isOff && onRoute) {
        const u = voiceRef.current.update(s.alongM, speedEmaRef.current, act, ms, ns);
        if (u) speak(u.text, u.haptic);
      }

      // Marker e camera.
      const mk = markerRef.current;
      if (mk) {
        mk.setLngLat([pos.lng, pos.lat]);
        mk.setRotation(camHeading);
        mk.getElement().style.display = "";
      }
      if (map && followRef.current) {
        const cur = bearingRef.current ?? camHeading;
        const next = (cur + angleDiff(camHeading, cur) * 0.5 + 360) % 360;
        bearingRef.current = next;
        map.easeTo({
          center: [pos.lng, pos.lat],
          bearing: next,
          pitch: 60,
          zoom: Math.max(map.getZoom() < 15 ? 16.5 : map.getZoom(), 15),
          padding: { top: 220, bottom: 0, left: 0, right: 0 },
          duration: 900,
          easing: (t) => t,
          essential: true,
        });
      }
    },
    [map, speak],
  );
  const processFixRef = useRef(processFix);
  processFixRef.current = processFix;

  /* ───────── Sorgente GPS reale ───────── */
  useEffect(() => {
    if (sim) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGps("unavailable");
      return;
    }
    setGps("asking");
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setGps("active");
        const c = p.coords;
        processFixRef.current({
          lng: c.longitude,
          lat: c.latitude,
          acc: Number.isFinite(c.accuracy) ? c.accuracy : null,
          heading: c.heading != null && Number.isFinite(c.heading) ? c.heading : null,
          speed: c.speed != null && Number.isFinite(c.speed) ? c.speed : null,
          t: p.timestamp || Date.now(),
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) setGps("denied");
        else if (err.code === err.POSITION_UNAVAILABLE) setGps((g) => (g === "active" ? g : "unavailable"));
        // TIMEOUT: segnale debole, il watch continua da solo.
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [sim]);

  /* ───────── Simulatore ───────── */
  useEffect(() => {
    if (!sim) return;
    setGps("active");
    const baseMps = (() => {
      const { route: r, activity: act } = nav.current;
      const min = estimateDurationMin(act, r.totalM / 1000, 0, 0);
      return min > 0 ? Math.max(0.8, r.totalM / (min * 60)) : 1.5;
    })();
    const TICK = 500;
    const id = window.setInterval(() => {
      const st = simStateRef.current;
      const { route: r } = nav.current;
      if (!st.paused) simAlongRef.current = Math.min(r.totalM, simAlongRef.current + baseMps * st.mult * (TICK / 1000));
      const p = pointAt(r, simAlongRef.current);
      let pos: [number, number] = [p.lng, p.lat];
      if (st.off) pos = destination(pos, p.heading + 90, 90);
      processFixRef.current({ lng: pos[0], lat: pos[1], acc: 5, heading: p.heading, speed: baseMps * st.mult, t: Date.now() });
    }, TICK);
    return () => window.clearInterval(id);
  }, [sim]);

  /* ───────── Ricalcolo ───────── */
  const reroute = useCallback(async () => {
    const fix = lastFixRef.current;
    if (!fix || rerouting) return;
    setRerouting(true);
    setRerouteErr(null);
    try {
      const { route: r, activity: act } = nav.current;
      const along = snapperRef.current?.progressM ?? 0;
      const dest = waypoints.length ? waypoints[waypoints.length - 1] : { lng: r.coords[r.coords.length - 1][0], lat: r.coords[r.coords.length - 1][1] };
      const rem = (waypoints.length ? remainingWpsRef.current : [])
        .map((w) => ({ w, a: projectAlong(r, w)?.alongM ?? -1 }))
        .filter((x) => x.a > along + 30)
        .sort((a, b) => a.a - b.a)
        .map((x) => x.w);
      if (!rem.length || rem[rem.length - 1] !== dest) rem.push(dest);
      remainingWpsRef.current = rem;
      const coordinates: [number, number][] = [[fix.lng, fix.lat], ...rem.map((w) => [w.lng, w.lat] as [number, number])];
      const res = await fetch("/api/v2/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coordinates, activity: act }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; feature?: GeoJSON.Feature<GeoJSON.LineString> };
      const line = data.feature?.geometry?.coordinates;
      if (!res.ok || !line || line.length < 2) throw new Error(data.error ?? "Ricalcolo non riuscito");
      simAlongRef.current = 0;
      setSimOff(false);
      setActiveCoords(line.map((c) => [c[0], c[1]] as [number, number]));
      setOff(false);
      setLive(null);
      lastLiveRef.current = null;
      speak("Percorso ricalcolato", false);
    } catch (e) {
      setRerouteErr(e instanceof Error ? e.message : "Ricalcolo non riuscito");
    } finally {
      setRerouting(false);
    }
  }, [rerouting, speak, waypoints]);

  const toggleSim = useCallback(() => {
    simAlongRef.current = live?.prog.alongM ?? 0;
    setSim((v) => !v);
  }, [live]);

  /* ───────── Render ───────── */
  const prog = live?.prog ?? null;
  const next = prog?.next ?? null;
  const arrived = !!prog && prog.remainingM < 25;
  const upcomingNotice = useMemo(() => {
    if (!prog) return null;
    return notices.find((n) => n.distM > prog.alongM - 30 && n.distM - prog.alongM < 1000) ?? null;
  }, [notices, prog]);
  const poorAcc = live?.acc != null && live.acc > 50;
  const elapsedMs = startedAt ? now - startedAt : 0;

  return (
    <div className={`v2-nav-root v2-theme ${theme === "light" ? "v2-light" : ""}`} role="dialog" aria-label="Navigazione" aria-modal="true">
      <div className="v2-nav-map">
        <MapCore
          waypoints={[]}
          routeCoords={activeCoords}
          pois={[]}
          initialCenter={{ lng: activeCoords[0][0], lat: activeCoords[0][1], zoom: 14 }}
          fitTo={fitBbox}
          terrain3d
          mapSport={activity}
          showWaypoints={false}
          controlsTopOffset={150}
          onMapInteraction={() => {}}
          onMapReady={onMapReady}
        />
      </div>

      <div className="v2-nav-top">
        {off ? (
          <div className="v2-nav-banner v2-nav-banner-warn ui-glass">
            <Icon name="alert" size={34} />
            <div className="v2-nav-banner-main">
              <div className="v2-nav-dist" aria-live="polite">
                Fuori percorso
              </div>
              <div className="v2-nav-text">{rerouteErr ?? `A ${formatDistM(live?.offM ?? 0)} dal tracciato`}</div>
            </div>
            <button type="button" className="v2-nav-btn v2-nav-btn-primary" onClick={() => void reroute()} disabled={rerouting}>
              {rerouting ? "Ricalcolo…" : "Ricalcola"}
            </button>
          </div>
        ) : prog && next ? (
          <div className="v2-nav-banner ui-glass">
            <div className="v2-nav-arrow">
              <TurnArrow m={next} />
            </div>
            <div className="v2-nav-banner-main">
              <div className="v2-nav-dist">{arrived ? "Arrivato" : formatDistM(prog.toNextM)}</div>
              <div className="v2-nav-text" aria-live="polite">
                {arrived ? "Hai raggiunto la fine del percorso" : maneuverLabel(next)}
              </div>
              {prog.nextNext && !arrived ? (
                <div className="v2-nav-then">
                  Poi: {maneuverLabel(prog.nextNext)} · tra {formatDistM(Math.max(0, prog.nextNext.distM - prog.alongM))}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="v2-nav-banner ui-glass">
            <div className="v2-nav-arrow">
              <Icon name="navigate" size={40} strokeWidth={2.2} />
            </div>
            <div className="v2-nav-banner-main">
              <div className="v2-nav-text" aria-live="polite">
                {gps === "denied"
                  ? "Posizione non consentita"
                  : gps === "unavailable"
                    ? "Posizione non disponibile"
                    : "Cerco la tua posizione…"}
              </div>
              {gps === "denied" ? (
                <div className="v2-nav-then">Abilita la posizione per questo sito nelle impostazioni del browser, oppure prova la simulazione.</div>
              ) : gps === "unavailable" ? (
                <div className="v2-nav-then">Il dispositivo non fornisce la posizione. Puoi provare la simulazione.</div>
              ) : (
                <div className="v2-nav-then">Se il browser lo chiede, consenti l&apos;accesso alla posizione.</div>
              )}
            </div>
            {gps === "denied" || gps === "unavailable" ? (
              <button type="button" className="v2-nav-btn v2-nav-btn-primary" onClick={toggleSim}>
                Simula
              </button>
            ) : null}
          </div>
        )}
        {upcomingNotice && !off ? (
          <div className="v2-nav-chip ui-glass">
            <Icon name="mountain" size={15} /> {noticeLabel(upcomingNotice)}
          </div>
        ) : null}
        {poorAcc ? (
          <div className="v2-nav-chip v2-nav-chip-warn ui-glass" role="status">
            <Icon name="alert" size={15} /> GPS poco preciso (±{Math.round(live?.acc ?? 0)} m)
          </div>
        ) : null}
      </div>

      <div className="v2-nav-side">
        <button type="button" className="v2-nav-fab ui-glass" onClick={onExit} aria-label="Esci dalla navigazione" title="Esci (Esc)">
          <Icon name="x" size={20} />
        </button>
        <button
          type="button"
          className="v2-nav-fab ui-glass"
          onClick={toggleMute}
          aria-pressed={muted}
          aria-label={muted ? "Attiva la voce" : "Disattiva la voce"}
          title={muted ? "Attiva la voce" : "Disattiva la voce"}
        >
          <Icon name={muted ? "volumeOff" : "volume"} size={20} />
        </button>
        <button
          type="button"
          className="v2-nav-fab ui-glass"
          onClick={toggleSim}
          aria-pressed={sim}
          aria-label={sim ? "Ferma la simulazione" : "Avvia la simulazione"}
          title={sim ? "Ferma la simulazione" : "Simula"}
        >
          <Icon name="play" size={18} />
        </button>
        {!follow ? (
          <button type="button" className="v2-nav-fab v2-nav-fab-accent ui-glass" onClick={recenter} aria-label="Ricentra sulla posizione" title="Ricentra">
            <Icon name="recenter" size={20} />
          </button>
        ) : null}
      </div>

      <div className="v2-nav-bottom">
        {sim ? (
          <div className="v2-nav-sim ui-glass" role="group" aria-label="Simulazione">
            <span className="v2-nav-sim-label">Simulazione</span>
            {SIM_SPEEDS.map((s) => (
              <button key={s} type="button" className="v2-nav-chipbtn" aria-pressed={simMult === s} onClick={() => setSimMult(s)}>
                {s}×
              </button>
            ))}
            <button type="button" className="v2-nav-chipbtn" aria-pressed={simPaused} onClick={() => setSimPaused((v) => !v)}>
              {simPaused ? "Riprendi" : "Pausa"}
            </button>
            <button type="button" className="v2-nav-chipbtn" aria-pressed={simOff} onClick={() => setSimOff((v) => !v)}>
              Fuori rotta
            </button>
          </div>
        ) : null}
        <div className="v2-nav-stats ui-glass">
          <div className="v2-nav-stat">
            <span className="v2-nav-stat-v">{prog ? (prog.remainingM / 1000).toFixed(1).replace(".", ",") : (route.totalM / 1000).toFixed(1).replace(".", ",")}</span>
            <span className="v2-nav-stat-l">km restanti</span>
          </div>
          <div className="v2-nav-stat">
            <span className="v2-nav-stat-v">{prog?.remainingGainM != null ? `${prog.remainingGainM}` : "—"}</span>
            <span className="v2-nav-stat-l">m D+ restanti</span>
          </div>
          <div className="v2-nav-stat">
            <span className="v2-nav-stat-v">{prog ? clockTime(prog.etaMs) : "—"}</span>
            <span className="v2-nav-stat-l">arrivo</span>
          </div>
          <div className="v2-nav-stat">
            <span className="v2-nav-stat-v">{startedAt ? hms(elapsedMs) : "—"}</span>
            <span className="v2-nav-stat-l">trascorso</span>
          </div>
          {route.profile ? <MiniProfile route={route} alongM={prog?.alongM ?? 0} /> : null}
        </div>
      </div>
    </div>
  );
}
