"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { V2SearchPoi } from "@/app/api/v2/pois/search/route";
import { poiMatchesAnyKind, type PoiKind } from "@/lib/categories";
import { ALONG_DEFAULT_RADIUS_M, ALONG_KINDS } from "@/lib/poi-along";

/** Tipi accesi in partenza: quello che serve in viaggio, senza bancomat e fermate. */
const DEFAULT_OFF = new Set<PoiKind>(["atm", "bus"]);

/**
 * POI lungo tutta la traccia. Dopo il primo caricamento segue le modifiche a percorso, raggio e
 * tipi, finché non si chiama `stop` (nascondi, oppure un'altra ricerca).
 */
export function usePoisAlong(
  routeCoords: [number, number][] | null,
  onPois: (pois: V2SearchPoi[]) => void,
) {
  const [radiusM, setRadiusM] = useState<number>(ALONG_DEFAULT_RADIUS_M);
  const [kinds, setKinds] = useState<Set<PoiKind>>(
    () => new Set(ALONG_KINDS.filter((k) => !DEFAULT_OFF.has(k.id)).map((k) => k.id)),
  );
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** Aumenta a ogni "Carica": permette di riprovare a parità di parametri. */
  const [attempt, setAttempt] = useState(0);
  const onPoisRef = useRef(onPois);
  useEffect(() => {
    onPoisRef.current = onPois;
  }, [onPois]);

  const start = useCallback(() => {
    setActive(true);
    setAttempt((n) => n + 1);
  }, []);
  const stop = useCallback(() => {
    setActive(false);
    setMessage(null);
  }, []);
  const toggleKind = useCallback((id: PoiKind) => {
    setKinds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!active) return;
    const selected = ALONG_KINDS.filter((k) => kinds.has(k.id));
    if (!routeCoords || routeCoords.length < 2 || selected.length === 0) {
      onPoisRef.current([]);
      return;
    }
    const ctrl = new AbortController();
    // Piccola attesa: trascinando una tappa il percorso cambia più volte di fila.
    const timer = setTimeout(() => {
      setBusy(true);
      setMessage(null);
      void (async () => {
        try {
          const res = await fetch("/api/v2/pois/along", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              coordinates: routeCoords.map((c) => [c[0], c[1]]),
              maxDistM: radiusM,
              categories: [...new Set(selected.map((k) => k.category))],
            }),
            signal: ctrl.signal,
          });
          const data = (await res.json().catch(() => ({}))) as {
            error?: string;
            pois?: V2SearchPoi[];
            partial?: boolean;
            truncated?: boolean;
          };
          if (ctrl.signal.aborted) return;
          if (!res.ok || !data.pois) throw new Error(data.error ?? "Ricerca non riuscita: riprova tra poco.");
          const found = data.pois.filter((p) => poiMatchesAnyKind(p.category, p.sub_kind, selected));
          onPoisRef.current(found);
          if (data.partial) setMessage("Risultati parziali: una parte della traccia non ha risposto. Premi di nuovo per completare.");
          else if (data.truncated) setMessage("Sono tantissimi: mostro i più vicini alla traccia. Riduci il raggio o i tipi.");
          else if (found.length === 0) setMessage("Niente entro questo raggio: prova ad allargarlo.");
        } catch (e) {
          if (!ctrl.signal.aborted) setMessage(e instanceof Error ? e.message : String(e));
        } finally {
          if (!ctrl.signal.aborted) setBusy(false);
        }
      })();
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
      setBusy(false);
    };
  }, [active, attempt, routeCoords, radiusM, kinds]);

  return { radiusM, setRadiusM, kinds, toggleKind, active, busy, message, start, stop };
}
