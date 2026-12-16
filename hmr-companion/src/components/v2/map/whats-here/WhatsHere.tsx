"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import maplibregl, { type Map as MaplibreMap } from "maplibre-gl";
import { demElevations } from "@/lib/dem-sample";
import { sunTimes } from "@/lib/sun";
import { googleMapsPointUrl } from "@/lib/gmaps-url";
import { formatDMS, formatDecimal, formatLV95, formatUTM } from "@/lib/coords-format";
import { useMapHash } from "./useMapHash";
import { AvalancheDetail } from "@/components/v2/V2ConditionsPanel";
import type { AvalanchePointPayload } from "@/lib/avalanche-bulletin";

export type PointAction = "start" | "via" | "end";

export type WhatsHereProps = {
  mapRef: RefObject<MaplibreMap | null>;
  ready: boolean;
  /** Radice .v2-map per montare la scheda in portal. */
  portalTarget: HTMLElement | null;
  /** Azioni di pianificazione (solo dove la mappa è un planner). */
  onPointAction?: (action: PointAction, p: { lng: number; lat: number }) => void;
  /** Sport invernale: il bollettino valanghe si mostra anche quando manca (fuori stagione, zona non coperta). */
  winter?: boolean;
};

type Pt = { lng: number; lat: number };
type Terrain = { ele: number | null; slope: number | null; aspect: string | null };
type Named = { name: string; kind: string } | null;

const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE_PX = 10;
const ASPECTS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
/** Sigle internazionali attese dal bollettino (O = W). */
const aspectIntl = (a: string) => a.replace("O", "W");

const KIND_BY_LAYER: Record<string, string> = {
  mountain_peak: "Vetta",
  poi: "Luogo",
  place: "Località",
  water_name: "Acqua",
  park: "Area protetta",
};
const SUBCLASS_LABEL: Record<string, string> = {
  alpine_hut: "Rifugio",
  wilderness_hut: "Bivacco",
  viewpoint: "Punto panoramico",
  saddle: "Passo / colle",
};

/** Nome più vicino tra le etichette della mappa base (vette, rifugi, paesi, laghi). */
function nearestLabel(map: MaplibreMap, pt: Pt): Named {
  const c = map.project([pt.lng, pt.lat]);
  const pad = 36;
  let feats: ReturnType<MaplibreMap["queryRenderedFeatures"]> = [];
  try {
    feats = map.queryRenderedFeatures([
      [c.x - pad, c.y - pad],
      [c.x + pad, c.y + pad],
    ]);
  } catch {
    return null;
  }
  let best: { name: string; kind: string; d: number } | null = null;
  for (const f of feats) {
    if (f.layer.type !== "symbol" || !f.sourceLayer || f.geometry.type !== "Point") continue;
    if (f.layer.id.startsWith("v2-") || f.layer.id.startsWith("ski-")) continue;
    const base = KIND_BY_LAYER[f.sourceLayer];
    if (!base) continue;
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const name = String(p["name:it"] ?? p.name ?? p.name_int ?? "").trim();
    if (!name) continue;
    const [lng, lat] = f.geometry.coordinates as [number, number];
    const q = map.project([lng, lat]);
    const d = Math.hypot(q.x - c.x, q.y - c.y);
    const kind = SUBCLASS_LABEL[String(p.subclass ?? "")] ?? SUBCLASS_LABEL[String(p.class ?? "")] ?? base;
    if (!best || d < best.d) best = { name, kind, d };
  }
  return best ? { name: best.name, kind: best.kind } : null;
}

/** Quota, pendenza ed esposizione dal DEM (differenze centrali a ~30 m). */
async function terrainAt(pt: Pt): Promise<Terrain> {
  const d = 30;
  const dLat = d / 111_320;
  const dLng = d / (111_320 * Math.max(0.2, Math.cos((pt.lat * Math.PI) / 180)));
  const z = await demElevations([
    [pt.lng, pt.lat],
    [pt.lng + dLng, pt.lat],
    [pt.lng - dLng, pt.lat],
    [pt.lng, pt.lat + dLat],
    [pt.lng, pt.lat - dLat],
  ]);
  if (!z) return { ele: null, slope: null, aspect: null };
  const dzdx = (z[1] - z[2]) / (2 * d);
  const dzdy = (z[3] - z[4]) / (2 * d);
  const slope = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
  let aspect: string | null = null;
  if (slope >= 2) {
    const az = ((Math.atan2(-dzdx, -dzdy) * 180) / Math.PI + 360) % 360;
    aspect = ASPECTS[Math.round(az / 45) % 8];
  }
  return { ele: z[0], slope, aspect };
}

function localDate(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}
function hhmm(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function pinElement(): HTMLElement {
  const el = document.createElement("div");
  el.className = "v2-wh-pin";
  el.innerHTML =
    '<svg width="30" height="38" viewBox="0 0 30 38" aria-hidden="true"><path d="M15 37C15 37 2 23.5 2 14.5a13 13 0 0 1 26 0C28 23.5 15 37 15 37z" fill="#e5484d" stroke="#fff" stroke-width="2"/><circle cx="15" cy="14.5" r="4.5" fill="#fff"/></svg>';
  return el;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export default function WhatsHere({ mapRef, ready, portalTarget, onPointAction, winter = false }: WhatsHereProps) {
  const [pin, setPin] = useState<Pt | null>(null);
  const [name, setName] = useState<Named>(null);
  const [terrain, setTerrain] = useState<Terrain | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [aval, setAval] = useState<AvalanchePointPayload | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const openedAtRef = useRef(0);
  const pinRef = useRef<Pt | null>(null);
  useEffect(() => {
    pinRef.current = pin;
  }, [pin]);

  const openAt = useCallback((p: Pt) => {
    openedAtRef.current = Date.now();
    setPin(p);
  }, []);
  const { setPinInHash, buildLink } = useMapHash(mapRef, ready, openAt);
  const close = useCallback(() => setPin(null), []);

  /* Gesti: tasto destro e pressione lunga. */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const container = map.getContainer();
    const canvasBox = map.getCanvasContainer();
    const toLngLat = (cx: number, cy: number): Pt => {
      const r = canvasBox.getBoundingClientRect();
      const ll = map.unproject([cx - r.left, cy - r.top]);
      return { lng: ll.lng, lat: ll.lat };
    };

    let suppressClickUntil = 0;
    let downAt: { x: number; y: number } | null = null;
    const onMouseDown = (e: MouseEvent) => {
      downAt = e.button === 2 ? { x: e.clientX, y: e.clientY } : null;
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return; // rotazione col tasto destro
      if (Date.now() - openedAtRef.current < 900) return; // già aperta dalla pressione lunga
      suppressClickUntil = Date.now() + 600;
      openAt(toLngLat(e.clientX, e.clientY));
    };

    let timer: number | null = null;
    let start: { x: number; y: number } | null = null;
    const cancel = () => {
      if (timer != null) window.clearTimeout(timer);
      timer = null;
      start = null;
    };
    const onTouchStart = (e: TouchEvent) => {
      cancel();
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      // Non su tappe/controlli: solo sul canvas della mappa.
      if (!(e.target instanceof HTMLCanvasElement)) return;
      start = { x: t.clientX, y: t.clientY };
      timer = window.setTimeout(() => {
        timer = null;
        if (!start) return;
        suppressClickUntil = Date.now() + 800;
        navigator.vibrate?.(15);
        openAt(toLngLat(start.x, start.y));
      }, LONG_PRESS_MS);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!start) return;
      const t = e.touches[0];
      if (!t || e.touches.length > 1 || Math.hypot(t.clientX - start.x, t.clientY - start.y) > MOVE_TOLERANCE_PX) cancel();
    };
    /** Dopo l'apertura il click sintetico non deve aggiungere tappe: lo blocco in cattura. */
    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
        suppressClickUntil = 0;
      }
    };
    container.addEventListener("mousedown", onMouseDown);
    container.addEventListener("contextmenu", onContextMenu);
    container.addEventListener("touchstart", onTouchStart, { passive: true });
    container.addEventListener("touchmove", onTouchMove, { passive: true });
    container.addEventListener("touchend", cancel);
    container.addEventListener("touchcancel", cancel);
    container.addEventListener("click", onClickCapture, true);
    // Un tocco normale altrove chiude la scheda.
    const onMapClick = () => {
      if (pinRef.current && Date.now() - openedAtRef.current > 600) setPin(null);
    };
    map.on("click", onMapClick);
    return () => {
      cancel();
      container.removeEventListener("mousedown", onMouseDown);
      container.removeEventListener("contextmenu", onContextMenu);
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
      container.removeEventListener("touchend", cancel);
      container.removeEventListener("touchcancel", cancel);
      container.removeEventListener("click", onClickCapture, true);
      map.off("click", onMapClick);
    };
  }, [ready, mapRef, openAt]);

  /* Esc chiude. */
  useEffect(() => {
    if (!pin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPin(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pin]);

  /* Segnaposto, hash e dati del punto. */
  useEffect(() => {
    const map = mapRef.current;
    setPinInHash(pin);
    if (!pin || !map) {
      markerRef.current?.remove();
      markerRef.current = null;
      setName(null);
      setTerrain(null);
      return;
    }
    if (!markerRef.current) markerRef.current = new maplibregl.Marker({ element: pinElement(), anchor: "bottom" });
    markerRef.current.setLngLat([pin.lng, pin.lat]).addTo(map);
    setName(nearestLabel(map, pin));
    setTerrain(null);
    let alive = true;
    void terrainAt(pin).then((t) => {
      if (alive) setTerrain(t);
    });
    return () => {
      alive = false;
    };
  }, [pin, mapRef, setPinInHash]);

  /* Bollettino valanghe del punto: parte appena noti quota ed esposizione, così le confronta con quelle critiche. */
  useEffect(() => {
    setAval(null);
    if (!pin || !terrain) return;
    const params = new URLSearchParams({ lat: pin.lat.toFixed(5), lng: pin.lng.toFixed(5) });
    if (terrain.aspect) params.set("orientations", aspectIntl(terrain.aspect));
    if (terrain.ele != null) {
      params.set("min_ele", String(Math.round(terrain.ele)));
      params.set("max_ele", String(Math.round(terrain.ele)));
    }
    const ctrl = new AbortController();
    fetch(`/api/v2/ski/avalanche?${params.toString()}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<{ point?: AvalanchePointPayload }>) : null))
      .then((d) => {
        if (!ctrl.signal.aborted) setAval(d?.point ?? null);
      })
      .catch(() => {
        /* bollettino non raggiungibile: la scheda resta utile senza */
      });
    return () => ctrl.abort();
  }, [pin, terrain]);

  useEffect(
    () => () => {
      markerRef.current?.remove();
      markerRef.current = null;
    },
    [],
  );

  const flash = useCallback((what: string) => {
    setCopied(what);
    window.setTimeout(() => setCopied((c) => (c === what ? null : c)), 1400);
  }, []);
  const copy = useCallback(
    async (key: string, text: string) => {
      if (await copyText(text)) flash(key);
    },
    [flash],
  );

  if (!pin || !portalTarget) return null;

  const dec = formatDecimal(pin.lat, pin.lng);
  const dms = formatDMS(pin.lat, pin.lng);
  const utm = formatUTM(pin.lat, pin.lng);
  const lv95 = formatLV95(pin.lat, pin.lng);
  const sun = sunTimes(pin.lat, pin.lng, localDate());
  const link = buildLink(pin);

  const share = async () => {
    try {
      await navigator.share({ title: name?.name ?? "Punto sulla mappa", url: link });
    } catch {
      /* annullato */
    }
  };
  const act = (a: PointAction) => {
    onPointAction?.(a, pin);
    close();
  };

  const row = (key: string, label: string, value: string) => (
    <button type="button" className="v2-wh-row" onClick={() => void copy(key, value)} title="Tocca per copiare">
      <span className="v2-wh-row-l">{label}</span>
      <span className="v2-wh-row-v">{copied === key ? "Copiato" : value}</span>
    </button>
  );

  return createPortal(
    <div className="v2-wh-card" role="dialog" aria-label="Cosa c'è qui" onClick={(e) => e.stopPropagation()}>
      <div className="v2-wh-head">
        <div className="min-w-0">
          <div className="v2-wh-title">{name?.name ?? "Punto sulla mappa"}</div>
          {name ? <div className="v2-wh-sub">{name.kind}</div> : null}
        </div>
        <button type="button" className="v2-wh-x" onClick={close} aria-label="Chiudi">
          ✕
        </button>
      </div>

      <div className="v2-wh-stats">
        <div>
          <b>{terrain ? (terrain.ele != null ? `${Math.round(terrain.ele)} m` : "—") : "…"}</b>
          <span>Quota</span>
        </div>
        <div>
          <b>{terrain ? (terrain.slope != null ? `${Math.round(terrain.slope)}°` : "—") : "…"}</b>
          <span>Pendenza</span>
        </div>
        <div>
          <b>{terrain ? (terrain.aspect ?? (terrain.slope != null ? "piano" : "—")) : "…"}</b>
          <span>Esposizione</span>
        </div>
        <div>
          <b>
            {hhmm(sun.sunrise)} / {hhmm(sun.sunset)}
          </b>
          <span>Alba / tramonto</span>
        </div>
      </div>

      {aval && (aval.status === "ok" || winter) ? (
        <div className="mt-2.5 text-[12.5px]">
          <AvalancheDetail data={aval} subject="punto" />
        </div>
      ) : null}

      <div className="v2-wh-rows">
        {row("dec", "Decimali", dec)}
        {row("dms", "Gradi", dms)}
        {utm ? row("utm", "UTM", utm) : null}
        {lv95 ? row("lv95", "LV95", lv95) : null}
      </div>

      {onPointAction ? (
        <div className="v2-wh-actions">
          <button type="button" onClick={() => act("start")}>
            Parti da qui
          </button>
          <button type="button" onClick={() => act("via")}>
            Aggiungi tappa
          </button>
          <button type="button" onClick={() => act("end")}>
            Arriva qui
          </button>
        </div>
      ) : null}

      <div className="v2-wh-links">
        <a href={`/v2/panorama?lat=${pin.lat.toFixed(5)}&lng=${pin.lng.toFixed(5)}`} target="_blank" rel="noopener noreferrer">
          Panorama da qui
        </a>
        <a href={googleMapsPointUrl(pin.lat, pin.lng)} target="_blank" rel="noopener noreferrer">
          Apri in Google Maps
        </a>
        <button type="button" onClick={() => void copy("link", link)}>
          {copied === "link" ? "Link copiato" : "Copia link"}
        </button>
        {typeof navigator !== "undefined" && "share" in navigator ? (
          <button type="button" onClick={() => void share()}>
            Condividi
          </button>
        ) : null}
      </div>
    </div>,
    portalTarget,
  );
}
