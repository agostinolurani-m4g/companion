"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import type { ProfilePoint } from "@/lib/multiday";
import type { UserRouteActivity } from "@/lib/sports";
import { buildSupplyPlan } from "@/lib/supply-plan";
import type { SupplyCandidate, SupplyCandidatesResponse, SupplyPlan } from "@/lib/supply-types";

/** Punti inviati al server: abbastanza per restare sulla traccia, pochi per non pesare. */
const MAX_POST_POINTS = 4000;
const STORE_PREFIX = "hmr.v2.supply.";
const STORE_KEEP = 4;
const ENRICH_ATTEMPTS = 6;
const ENRICH_RETRY_MS = 15_000;

export type SupplyState = {
  plan: SupplyPlan | null;
  candidates: SupplyCandidate[];
  loading: boolean;
  /** Sto completando con OpenStreetMap (alimentari, bar, panifici). */
  enriching: boolean;
  source: SupplyCandidatesResponse["source"] | null;
  error: string | null;
  /** Dati letti dalla copia salvata sul telefono (offline). */
  fromCache: boolean;
};

function sampleCoords(coords: readonly [number, number][]): [number, number][] {
  if (coords.length <= MAX_POST_POINTS) return coords.map((c) => [c[0], c[1]]);
  const step = (coords.length - 1) / (MAX_POST_POINTS - 1);
  const out: [number, number][] = [];
  for (let i = 0; i < MAX_POST_POINTS; i++) {
    const c = coords[Math.min(coords.length - 1, Math.round(i * step))];
    out.push([c[0], c[1]]);
  }
  return out;
}

/** Chiave stabile della traccia (estremi, lunghezza e qualche punto intermedio). */
export function routeKey(coords: readonly [number, number][]): string {
  if (coords.length < 2) return "";
  const pick = [0, 0.25, 0.5, 0.75, 1].map((f) => coords[Math.round(f * (coords.length - 1))]);
  let h = 2166136261;
  const s = `${coords.length}|${pick.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join("|")}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function readStored(key: string): SupplyCandidatesResponse | null {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + key);
    return raw ? (JSON.parse(raw) as SupplyCandidatesResponse) : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, data: SupplyCandidatesResponse): void {
  try {
    localStorage.setItem(STORE_PREFIX + key, JSON.stringify(data));
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(STORE_PREFIX)) keys.push(k);
    }
    if (keys.length > STORE_KEEP) {
      const dated = keys
        .map((k) => {
          try {
            return { k, at: (JSON.parse(localStorage.getItem(k) ?? "{}") as { generatedAt?: string }).generatedAt ?? "" };
          } catch {
            return { k, at: "" };
          }
        })
        .sort((a, b) => a.at.localeCompare(b.at));
      for (const d of dated.slice(0, keys.length - STORE_KEEP)) if (d.k !== STORE_PREFIX + key) localStorage.removeItem(d.k);
    }
  } catch {
    /* spazio pieno o storage non disponibile: il piano funziona lo stesso */
  }
}

const memory = new Map<string, SupplyCandidatesResponse>();

async function postSupply(coords: [number, number][], enrich: boolean): Promise<SupplyCandidatesResponse> {
  return fetchJson<SupplyCandidatesResponse>("/api/v2/route/supply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ coordinates: coords, enrich }),
  });
}

/**
 * Candidati di rifornimento lungo la traccia (prima i dati locali, poi completati da OSM)
 * e piano calcolato con data/ora di partenza, pernotti e ritmo.
 */
export function useSupplyPlan(input: {
  routeCoords: readonly [number, number][] | null;
  profile: readonly ProfilePoint[] | null;
  activity: UserRouteActivity;
  startDate?: string | null;
  startTime?: string | null;
  overnightKms?: number[];
  paceFactor?: number;
  enabled?: boolean;
}): SupplyState {
  const { routeCoords, profile, activity, startDate, startTime, overnightKms, paceFactor = 1, enabled = true } = input;
  const key = useMemo(() => (routeCoords && routeCoords.length >= 2 ? routeKey(routeCoords) : ""), [routeCoords]);
  const [data, setData] = useState<SupplyCandidatesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [now] = useState(() => new Date());

  useEffect(() => {
    if (!enabled || !key || !routeCoords) {
      setData(null);
      return;
    }
    let cancelled = false;
    const mem = memory.get(key);
    if (mem && mem.source === "local+overpass") {
      setData(mem);
      setFromCache(false);
      setError(null);
      return;
    }
    const stored = readStored(key);
    setData(mem ?? stored);
    setFromCache(!mem && !!stored);
    setError(null);
    const coords = sampleCoords(routeCoords);
    void (async () => {
      setLoading(!mem && !stored);
      try {
        const local = await postSupply(coords, false);
        if (cancelled) return;
        memory.set(key, local);
        setData((prev) => (prev?.source === "local+overpass" && prev.candidates.length >= local.candidates.length ? prev : local));
        setFromCache(false);
        if (!stored || stored.source !== "local+overpass") writeStored(key, local);
      } catch (e) {
        if (!cancelled && !stored) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
      if (cancelled) return;
      setEnriching(true);
      try {
        // Overpass può essere lento: il server continua in background e risponde "pending".
        for (let attempt = 0; attempt < ENRICH_ATTEMPTS && !cancelled; attempt++) {
          if (attempt > 0) await new Promise((r) => setTimeout(r, ENRICH_RETRY_MS));
          if (cancelled) return;
          const full = await postSupply(coords, true);
          if (cancelled) return;
          if (full.source === "local+overpass") {
            memory.set(key, full);
            setData(full);
            writeStored(key, full);
            break;
          }
          if (!full.pending) break;
        }
      } catch {
        /* completamento opzionale */
      } finally {
        if (!cancelled) setEnriching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // routeCoords cambia insieme a key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  const overnightSig = (overnightKms ?? []).join(",");
  const plan = useMemo(() => {
    if (!data || !profile || profile.length < 2) return null;
    try {
      return buildSupplyPlan({
        profile,
        activity,
        candidates: data.candidates,
        startDate: startDate || null,
        startTime: startTime || null,
        overnightKms: overnightKms ?? [],
        paceFactor,
        now,
      });
    } catch {
      return null;
    }
    // overnightKms confrontato per valore
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, profile, activity, startDate, startTime, overnightSig, paceFactor, now]);

  return {
    plan,
    candidates: data?.candidates ?? [],
    loading,
    enriching,
    source: data?.source ?? null,
    error,
    fromCache,
  };
}
