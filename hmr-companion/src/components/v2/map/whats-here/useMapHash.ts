"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { Map as MaplibreMap } from "maplibre-gl";
import { formatMapHash, parseMapHash, type MapHash } from "@/lib/coords-format";

type Pin = { lat: number; lng: number };

/**
 * Vista della mappa nell'hash dell'URL (`#map=zoom/lat/lng[/bearing/pitch]&pin=lat,lng`),
 * come OSM/Google. Scrive con replaceState (niente cronologia), a ritmo ridotto.
 * Alla prima mappa pronta, se l'hash contiene una vista, la applica (vince sul default);
 * se contiene un `pin` chiama `onInitialPin`.
 */
export function useMapHash(
  mapRef: RefObject<MaplibreMap | null>,
  ready: boolean,
  onInitialPin: (p: Pin) => void,
): { setPinInHash: (p: Pin | null) => void; buildLink: (p?: Pin | null) => string } {
  const pinRef = useRef<Pin | null>(null);
  const appliedFor = useRef<MaplibreMap | null>(null);
  const onInitialPinRef = useRef(onInitialPin);
  useEffect(() => {
    onInitialPinRef.current = onInitialPin;
  });

  const currentHash = useCallback((): MapHash => {
    const map = mapRef.current;
    const h: MapHash = {};
    if (map) {
      const c = map.getCenter();
      h.view = { zoom: map.getZoom(), lat: c.lat, lng: c.lng, bearing: map.getBearing(), pitch: map.getPitch() };
    }
    if (pinRef.current) h.pin = pinRef.current;
    return h;
  }, [mapRef]);

  const write = useCallback(() => {
    try {
      const hash = formatMapHash(currentHash());
      const url = `${window.location.pathname}${window.location.search}${hash}`;
      window.history.replaceState(window.history.state, "", url);
    } catch {
      /* URL non scrivibile (iframe, anteprime): ignora */
    }
  }, [currentHash]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || appliedFor.current === map) return;
    appliedFor.current = map;
    const parsed = parseMapHash(window.location.hash);
    if (parsed.view) {
      const v = parsed.view;
      map.jumpTo({ center: [v.lng, v.lat], zoom: v.zoom, bearing: v.bearing ?? 0, pitch: v.pitch ?? map.getPitch() });
    } else if (parsed.pin) {
      map.jumpTo({ center: [parsed.pin.lng, parsed.pin.lat], zoom: Math.max(map.getZoom(), 14) });
    }
    if (parsed.pin) {
      pinRef.current = parsed.pin;
      onInitialPinRef.current(parsed.pin);
    }
    let timer: number | null = null;
    const onMoveEnd = () => {
      if (timer != null) return;
      timer = window.setTimeout(() => {
        timer = null;
        write();
      }, 400);
    };
    map.on("moveend", onMoveEnd);
    return () => {
      map.off("moveend", onMoveEnd);
      if (timer != null) window.clearTimeout(timer);
      if (appliedFor.current === map) appliedFor.current = null;
    };
  }, [ready, mapRef, write]);

  const setPinInHash = useCallback(
    (p: Pin | null) => {
      pinRef.current = p;
      if (appliedFor.current) write();
    },
    [write],
  );

  const buildLink = useCallback(
    (p?: Pin | null) => {
      const h = currentHash();
      h.pin = p ?? undefined;
      if (p) h.view = { zoom: Math.max(h.view?.zoom ?? 14, 14), lat: p.lat, lng: p.lng };
      return `${window.location.origin}${window.location.pathname}${window.location.search}${formatMapHash(h)}`;
    },
    [currentHash],
  );

  return { setPinInHash, buildLink };
}
