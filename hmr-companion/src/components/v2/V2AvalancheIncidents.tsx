"use client";

import { useEffect, useState } from "react";
import {
  ACTIVITY_LABEL,
  ASPECT_LABEL,
  DANGER_LABEL,
  type AvalancheIncidentDto,
  type AvalancheIncidentsPayload,
} from "@/lib/avalanche-incidents/types";

type Props = {
  lat?: number;
  lng?: number;
  /** Raggio di ricerca in km (con lat/lng). */
  radiusKm?: number;
  /** In alternativa: riquadro [ovest, sud, est, nord]. */
  bbox?: [number, number, number, number];
};

function fmtDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" });
}

function people(i: AvalancheIncidentDto): string {
  const parts: string[] = [];
  if (i.caught != null) parts.push(`${i.caught} travolti`);
  if (i.buried) parts.push(`${i.buried} sepolti`);
  if (i.killed != null) parts.push(i.killed > 0 ? `${i.killed} morti` : "nessun morto");
  return parts.join(" · ");
}

function IncidentItem({ i }: { i: AvalancheIncidentDto }) {
  const facts = [
    i.elevation_m != null ? `${Math.round(i.elevation_m)} m` : null,
    i.aspect ? `esposizione ${ASPECT_LABEL[i.aspect] ?? i.aspect}` : null,
    i.activity ? ACTIVITY_LABEL[i.activity] : null,
    i.distance_km != null ? `a ${i.distance_km} km` : null,
  ].filter(Boolean) as string[];
  const pe = people(i);
  const fatal = (i.killed ?? 0) > 0;
  return (
    <li className="border-t border-[color:var(--hmr-border)] py-2 first:border-t-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-[color:var(--hmr-text)]">{fmtDate(i.date)}</span>
        {i.danger_level ? (
          <span className="rounded-full bg-[color:var(--hmr-warn)]/15 px-2 py-0.5 text-[11px] font-medium text-[color:var(--hmr-warn)]">
            pericolo {i.danger_level} · {DANGER_LABEL[i.danger_level]}
          </span>
        ) : null}
      </div>
      {i.place ? (
        <p className="mt-0.5 truncate text-[11px] text-[color:var(--hmr-muted)]" title={i.place}>
          {i.place}
        </p>
      ) : null}
      {facts.length ? <p className="mt-0.5 text-[11px] text-[color:var(--hmr-muted)]">{facts.join(" · ")}</p> : null}
      {pe ? (
        <p
          className={`mt-0.5 text-[11px] ${fatal ? "font-medium text-[color:var(--hmr-danger)]" : "text-[color:var(--hmr-muted)]"}`}
        >
          {pe}
        </p>
      ) : null}
      {i.description ? (
        <p className="mt-1 line-clamp-3 whitespace-pre-line text-[11px] text-[color:var(--hmr-text)]" title={i.description}>
          {i.description}
        </p>
      ) : null}
      <div className="mt-1 text-[11px]">
        <a href={i.url} target="_blank" rel="noopener noreferrer" className="text-[color:var(--hmr-accent-2)] underline">
          Fonte: {i.source === "slf" ? "SLF" : i.source === "c2c" ? "camptocamp" : i.source}
        </a>
      </div>
    </li>
  );
}

/**
 * Incidenti da valanga storici nei dintorni di un punto o di un riquadro: serve a farsi un'idea
 * di dove e come sono successi. Dati storici, non predittivi.
 */
export default function V2AvalancheIncidents({ lat, lng, radiusKm = 10, bbox }: Props) {
  const [data, setData] = useState<AvalancheIncidentsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const bboxKey = bbox ? bbox.join(",") : "";

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    const qs = bboxKey
      ? `bbox=${bboxKey}`
      : lat != null && lng != null
        ? `lat=${lat}&lng=${lng}&radius=${radiusKm}`
        : null;
    if (!qs) return;
    fetch(`/api/v2/avalanche-incidents?${qs}`)
      .then((r) => (r.ok ? (r.json() as Promise<AvalancheIncidentsPayload>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => alive && setData(j))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [lat, lng, radiusKm, bboxKey]);

  if (failed) return null;
  if (!data) {
    return <p className="mt-2 text-[11px] text-[color:var(--hmr-faint)]">Cerco gli incidenti da valanga…</p>;
  }
  if (!data.incidents.length) {
    return <p className="mt-2 text-[11px] text-[color:var(--hmr-muted)]">Nessun incidente da valanga storico registrato nei dintorni.</p>;
  }

  const s = data.summary;
  const attributions = [...new Set(data.incidents.map((i) => i.attribution))];
  // archivio a lungo termine: stagione in corso (dal 1 ottobre) rispetto al totale storico
  const now = new Date();
  const seasonStart = `${now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1}-10-01`;
  const thisSeason = data.incidents.filter((i) => i.date >= seasonStart).length;

  return (
    <div className="mt-2 rounded-lg border border-[color:var(--hmr-border)]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-2.5 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block text-[12px] font-semibold text-[color:var(--hmr-text)]">
            Incidenti valanghe nei dintorni · {data.total}
          </span>
          <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-[color:var(--hmr-muted)]">
            {thisSeason} in questa stagione · {s.caught} travolti · {s.killed} morti
            {s.killed > 0 ? <span className="font-medium text-[color:var(--hmr-danger)]">⚠ anche mortali</span> : null}
          </span>
        </span>
        <span aria-hidden className="shrink-0 text-xs text-[color:var(--hmr-muted)]">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open ? (
        <div className="max-h-[40vh] overflow-y-auto px-2.5 pb-2">
          <ul>
            {data.incidents.map((i) => (
              <IncidentItem key={i.id} i={i} />
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-[color:var(--hmr-faint)]">
            Fonti: {attributions.join(" · ")}. Dati storici, non predittivi: l&apos;assenza di incidenti non indica sicurezza.
            Valuta sempre bollettino, neve e terreno.
          </p>
        </div>
      ) : null}
    </div>
  );
}
