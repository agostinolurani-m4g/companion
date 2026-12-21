"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { lineLengthKm } from "@/lib/osrm-route";
import { classifyWaterReliability } from "@/lib/route-analysis";

export type AlongItem = {
  id: string;
  name: string;
  kindLabel: string;
  grp: string;
  alongKm: number;
  distM: number;
  lat: number;
  lng: number;
};

type Props = {
  routeCoords: [number, number][] | null;
  onSelect: (item: AlongItem) => void;
  onItemsChange?: (items: AlongItem[]) => void;
};

export default function V2AlongRoutePanel({ routeCoords, onSelect, onItemsChange }: Props) {
  const [items, setItems] = useState<AlongItem[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!routeCoords || routeCoords.length < 2) {
      setItems([]);
      onItemsChange?.([]);
      return;
    }
    void (async () => {
      setBusy(true);
      try {
        const data = await fetchJson<{ items: AlongItem[] }>("/api/v2/features/along", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ coordinates: routeCoords, maxDistM: 300 }),
        });
        const list = data.items ?? [];
        setItems(list);
        onItemsChange?.(list);
      } catch {
        setItems([]);
        onItemsChange?.([]);
      } finally {
        setBusy(false);
      }
    })();
  }, [routeCoords]); // eslint-disable-line react-hooks/exhaustive-deps

  const summary = useMemo(() => {
    if (!routeCoords || routeCoords.length < 2) return null;
    const totalKm = lineLengthKm(routeCoords);
    const waters = items.filter((it) => it.grp === "water").sort((a, b) => a.alongKm - b.alongKm);
    const shelters = items.filter((it) => it.grp === "shelter");
    const hazards = items.filter((it) => it.grp === "hazard");
    let maxDryKm = totalKm;
    if (waters.length > 0) {
      maxDryKm = waters[0].alongKm;
      for (let i = 1; i < waters.length; i++) {
        maxDryKm = Math.max(maxDryKm, waters[i].alongKm - waters[i - 1].alongKm);
      }
      maxDryKm = Math.max(maxDryKm, Math.max(0, totalKm - waters[waters.length - 1].alongKm));
    }
    return { totalKm, waterCount: waters.length, shelterCount: shelters.length, hazardCount: hazards.length, maxDryKm };
  }, [items, routeCoords]);

  if (!routeCoords || routeCoords.length < 2) return null;

  return (
    <section>
      {!busy && summary ? (
        <div className="mb-2 flex flex-wrap gap-1.5 text-[11px]">
          <span className="rounded-md bg-[color:var(--hmr-elev)] px-2 py-0.5 font-medium">
            Acqua: {summary.waterCount}
          </span>
          <span className="rounded-md bg-[color:var(--hmr-elev)] px-2 py-0.5 font-medium">
            Ripari: {summary.shelterCount}
          </span>
          {summary.hazardCount > 0 ? (
            <span className="rounded-md bg-[color:var(--hmr-warn)]/15 px-2 py-0.5 font-semibold text-[color:var(--hmr-warn)]">
              Pericoli/chiusure: {summary.hazardCount}
            </span>
          ) : null}
          {summary.totalKm >= 5 && (summary.waterCount === 0 || summary.maxDryKm >= 15) ? (
            <span className="rounded-md bg-[color:var(--hmr-warn)]/15 px-2 py-0.5 font-semibold text-[color:var(--hmr-warn)]">
              Tratta senza acqua: max {summary.maxDryKm.toFixed(1)} km
            </span>
          ) : null}
        </div>
      ) : null}
      {busy ? (
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-10 animate-pulse rounded-lg bg-[color:var(--hmr-elev)]/70" />
          ))}
        </div>
      ) : null}
      {!busy && items.length === 0 ? (
        <p className="text-[12.5px] text-[color:var(--hmr-muted)]">Nessun rifugio, sorgente o pericolo noto entro 300 m dal percorso. Usa la scheda «Dintorni» per cercare più lontano.</p>
      ) : null}
      {!busy && items.length > 0 ? (
        <ol className="relative -mx-1">
          {items.slice(0, 40).map((it) => (
            <li key={`${it.id}-${it.alongKm}`}>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-lg px-1.5 py-1.5 text-left hover:bg-[color:var(--hmr-elev)]"
                onClick={() => onSelect(it)}
              >
                <span className="w-12 shrink-0 text-right text-[12px] font-bold tabular-nums text-[color:var(--hmr-accent)]">
                  {it.alongKm.toFixed(1)}
                  <span className="ml-0.5 text-[11px] font-semibold text-[color:var(--hmr-faint)]">km</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold">{it.name || it.kindLabel}</span>
                  <span className="block truncate text-[11.5px] text-[color:var(--hmr-faint)]">
                    {it.name ? `${it.kindLabel} · ` : ""}
                    {it.distM < 10 ? "sul percorso" : `a ${it.distM} m`}
                    {it.grp === "water" ? (() => {
                      const rel = classifyWaterReliability({ kindLabel: it.kindLabel, name: it.name });
                      if (rel === "potable") return <span className="ml-1.5 rounded bg-[color:var(--hmr-accent-dim)] px-1.5 py-px text-[11px] font-semibold text-[color:var(--hmr-accent)]">Potabile</span>;
                      if (rel === "seasonal_filter") return <span className="ml-1.5 rounded bg-[color:var(--hmr-warn)]/15 px-1.5 py-px text-[11px] font-semibold text-[color:var(--hmr-warn)]">Stagionale / filtrare</span>;
                      return null;
                    })() : null}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      {items.length > 40 ? (
        <p className="mt-1 px-1 text-[11.5px] text-[color:var(--hmr-faint)]">+ altri {items.length - 40} elementi</p>
      ) : null}
    </section>
  );
}
