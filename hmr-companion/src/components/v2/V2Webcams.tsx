"use client";

import { useEffect, useState } from "react";
import { fmtWebcamAge, type WebcamsPayload } from "@/lib/webcams/types";

type Props = { lat: number; lng: number };

/**
 * Webcam vicine al punto di partenza (Windy Webcams + Open Data Hub CC0).
 * Le immagini Windy hanno URL a scadenza breve: ogni apertura della pagina ricarica la lista dal server.
 * Termini Windy: immagini linkate alla pagina della webcam, credito "Webcams provided by windy.com".
 */
export default function V2Webcams({ lat, lng }: Props) {
  const [data, setData] = useState<WebcamsPayload | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    fetch(`/api/v2/webcams?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`)
      .then((r) => (r.ok ? (r.json() as Promise<WebcamsPayload>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => alive && setData(j))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [lat, lng]);

  if (!data || !data.configured || !data.webcams.length) return null;

  return (
    <div className="mt-2 rounded-lg border border-[color:var(--hmr-border)]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-2.5 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block text-[12px] font-semibold text-[color:var(--hmr-text)]">Webcam vicine · {data.webcams.length}</span>
          <span className="block truncate text-[11px] text-[color:var(--hmr-muted)]">
            {data.webcams[0].title} a {data.webcams[0].distance_km.toLocaleString("it-IT")} km
          </span>
        </span>
        <span aria-hidden className="shrink-0 text-xs text-[color:var(--hmr-muted)]">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open ? (
        <div className="px-2.5 pb-2">
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {data.webcams.map((w) => {
              const age = fmtWebcamAge(w.updated_at);
              return (
                <li key={w.id} className="w-40 shrink-0">
                  <a
                    href={w.page_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-11 flex-col rounded-md border border-[color:var(--hmr-border)] p-1"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={w.preview_url}
                      alt={`Webcam ${w.title}`}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="aspect-video w-full rounded object-cover"
                    />
                    <span className="mt-1 truncate text-[11px] font-semibold text-[color:var(--hmr-text)]" title={w.title}>
                      {w.title}
                    </span>
                    <span className="text-[11px] text-[color:var(--hmr-muted)]">
                      {w.distance_km.toLocaleString("it-IT")} km
                      {w.elevation_m != null ? <> · {Math.round(w.elevation_m)} m</> : null}
                    </span>
                    {age ? <span className="text-[11px] text-[color:var(--hmr-faint)]">{age}</span> : null}
                  </a>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-[11px] text-[color:var(--hmr-faint)]">
            {data.providers.map((p, i) => (
              <span key={p.id}>
                {i > 0 ? " · " : ""}
                <a href={p.url} target="_blank" rel="noopener noreferrer" className="underline">
                  {p.attribution}
                </a>
                {p.extraUrl ? (
                  <>
                    {" "}
                    (
                    <a href={p.extraUrl} target="_blank" rel="noopener noreferrer" className="underline">
                      {p.extraLabel}
                    </a>
                    )
                  </>
                ) : null}
              </span>
            ))}
            . Le immagini possono non essere in tempo reale.
          </p>
        </div>
      ) : null}
    </div>
  );
}
