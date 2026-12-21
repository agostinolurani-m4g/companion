"use client";

import { useEffect, useState } from "react";
import type { C2cRouteWaypointDto } from "@/lib/outdoor/c2c-waypoints-store";

type Props = {
  /** Id camptocamp dell'itinerario. */
  c2cRouteId: number;
};

type Payload = {
  access: C2cRouteWaypointDto[];
  huts: C2cRouteWaypointDto[];
  attribution: string;
};

const HUT_LABEL: Record<string, string> = { hut: "rifugio", gite: "gîte", shelter: "bivacco" };

function eleText(ele: number | null): string {
  return ele != null ? ` · ${Math.round(ele)} m` : "";
}

/**
 * «Dove si parte» e appoggi: punti di accesso/parcheggio e rifugi collegati all'itinerario
 * su camptocamp (waypoint collaborativi, CC BY-SA). Niente se l'import waypoint non ha dati.
 */
export default function V2RouteAccess({ c2cRouteId }: Props) {
  const [data, setData] = useState<Payload | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    fetch(`/api/v2/c2c/routes/${c2cRouteId}/waypoints`)
      .then((r) => (r.ok ? (r.json() as Promise<Payload>) : null))
      .then((j) => alive && setData(j))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [c2cRouteId]);

  if (!data || (!data.access.length && !data.huts.length)) return null;
  const start = data.access[0];
  const otherStarts = data.access.length - 1;

  return (
    <div className="mt-1.5 space-y-0.5 text-[11px] text-[color:var(--hmr-muted)]">
      {start ? (
        <p>
          <span className="font-medium text-[color:var(--hmr-text)]">Partenza:</span>{" "}
          <a href={start.url} target="_blank" rel="noopener noreferrer" className="underline">
            {start.name}
          </a>
          {eleText(start.ele)}
          {otherStarts > 0 ? ` (+${otherStarts} altre)` : ""}
        </p>
      ) : null}
      {data.huts.slice(0, 2).map((h) => (
        <p key={h.id}>
          <span className="font-medium text-[color:var(--hmr-text)]">{HUT_LABEL[h.type] ?? "appoggio"}:</span>{" "}
          <a href={h.url} target="_blank" rel="noopener noreferrer" className="underline">
            {h.name}
          </a>
          {eleText(h.ele)}
          {h.capacity ? ` · ${h.capacity} posti` : ""}
          {h.phone ? (
            <>
              {" · "}
              <a href={`tel:${h.phone.replace(/\s+/g, "")}`} className="text-[color:var(--hmr-accent-2)] underline">
                {h.phone}
              </a>
            </>
          ) : null}
        </p>
      ))}
      <p className="text-[11px] text-[color:var(--hmr-faint)]">{data.attribution}</p>
    </div>
  );
}
