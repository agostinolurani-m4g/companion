"use client";

import { useEffect, useState } from "react";
import {
  ACCESS_CONDITION_LABEL,
  AVALANCHE_SIGN_LABEL,
  FREQUENTATION_LABEL,
  hasAvalancheWarning,
  RATING_LABEL,
  ratingTone,
  SNOW_QUALITY_LABEL,
  SNOW_QUANTITY_LABEL,
  type C2cOutingDto,
  type RouteOutingsPayload,
} from "@/lib/c2c-outings/types";

type Props = {
  /** Id camptocamp dell'itinerario. */
  c2cRouteId: number;
};

const TONE_CLASS: Record<"ok" | "mid" | "bad", string> = {
  ok: "bg-[color:var(--hmr-safe)]/15 text-[color:var(--hmr-safe)]",
  mid: "bg-[color:var(--hmr-warn)]/15 text-[color:var(--hmr-warn)]",
  bad: "bg-[color:var(--hmr-danger)]/15 text-[color:var(--hmr-danger)]",
};

function fmtDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" });
}

/** "oggi", "ieri", "5 giorni fa", "3 settimane fa"… (null oltre i 2 mesi: basta la data). */
function fmtAgo(iso: string, now = Date.now()): string | null {
  const days = Math.round((now - new Date(`${iso}T12:00:00`).getTime()) / 86_400_000);
  if (days <= 0) return "oggi";
  if (days === 1) return "ieri";
  if (days < 14) return `${days} giorni fa`;
  if (days < 60) return `${Math.round(days / 7)} settimane fa`;
  return null;
}

function RatingChip({ rating }: { rating: string | null }) {
  const tone = ratingTone(rating);
  if (!rating || !tone) return null;
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${TONE_CLASS[tone]}`}>
      condizioni {RATING_LABEL[rating] ?? rating}
    </span>
  );
}

function OutingItem({ o }: { o: C2cOutingDto }) {
  const ago = fmtAgo(o.date);
  const warn = hasAvalancheWarning(o.avalanche_signs);
  const facts = [
    o.snow_quality ? SNOW_QUALITY_LABEL[o.snow_quality] ?? o.snow_quality : null,
    o.snow_quantity ? SNOW_QUANTITY_LABEL[o.snow_quantity] ?? o.snow_quantity : null,
    o.snow_up_m != null ? `neve da ${Math.round(o.snow_up_m)} m in salita` : null,
    o.snow_down_m != null && o.snow_down_m !== o.snow_up_m ? `fino a ${Math.round(o.snow_down_m)} m in discesa` : null,
    o.access_condition ? ACCESS_CONDITION_LABEL[o.access_condition] ?? null : null,
    o.frequentation ? FREQUENTATION_LABEL[o.frequentation] ?? null : null,
    o.partial_trip ? "gita parziale" : null,
  ].filter(Boolean) as string[];
  const texts: { label: string; text: string }[] = [
    o.conditions ? { label: "Condizioni", text: o.conditions } : null,
    o.avalanches ? { label: "Valanghe", text: o.avalanches } : null,
    o.weather ? { label: "Meteo", text: o.weather } : null,
  ].filter(Boolean) as { label: string; text: string }[];

  return (
    <li className="border-t border-[color:var(--hmr-border)] py-2 first:border-t-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-[color:var(--hmr-text)]">{fmtDate(o.date)}</span>
        {ago ? <span className="text-[11px] text-[color:var(--hmr-muted)]">{ago}</span> : null}
        <RatingChip rating={o.condition_rating} />
      </div>
      <p className="mt-0.5 truncate text-[11px] text-[color:var(--hmr-muted)]" title={o.title}>
        {o.title}
        {o.author ? <> · {o.author}</> : null}
      </p>
      {warn ? (
        <p className="mt-1 text-[11px] font-medium text-[color:var(--hmr-danger)]">
          ⚠ {o.avalanche_signs.filter((s) => s !== "no").map((s) => AVALANCHE_SIGN_LABEL[s] ?? s).join(", ")}
        </p>
      ) : o.avalanche_signs.includes("no") ? (
        <p className="mt-1 text-[11px] text-[color:var(--hmr-muted)]">{AVALANCHE_SIGN_LABEL.no}</p>
      ) : null}
      {facts.length ? <p className="mt-0.5 text-[11px] text-[color:var(--hmr-muted)]">{facts.join(" · ")}</p> : null}
      {texts.map((t) => (
        <p
          key={t.label}
          className="mt-1 line-clamp-3 whitespace-pre-line text-[11px] text-[color:var(--hmr-text)]"
          title={t.text}
          lang={o.lang ?? undefined}
        >
          <span className="text-[color:var(--hmr-muted)]">{t.label}: </span>
          {t.text}
        </p>
      ))}
      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px]">
        <a href={o.url} target="_blank" rel="noopener noreferrer" className="text-[color:var(--hmr-accent-2)] underline">
          Leggi su camptocamp{o.lang && o.lang !== "it" ? ` (${o.lang.toUpperCase()})` : ""}
        </a>
        {o.has_track ? <span className="text-[color:var(--hmr-muted)]">traccia GPS</span> : null}
        {o.img_count > 0 ? <span className="text-[color:var(--hmr-muted)]">{o.img_count} foto</span> : null}
      </div>
    </li>
  );
}

/**
 * Ultime uscite camptocamp sull'itinerario: data, condizioni, neve, segnali di valanga e testi
 * originali (licenza CC-BY-NC-ND: niente traduzioni o riassunti, sempre autore e link).
 */
export default function V2RouteOutings({ c2cRouteId }: Props) {
  const [data, setData] = useState<RouteOutingsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    fetch(`/api/v2/c2c/routes/${c2cRouteId}/outings`)
      .then((r) => (r.ok ? (r.json() as Promise<RouteOutingsPayload>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => alive && setData(j))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [c2cRouteId]);

  if (failed) return null;
  if (!data) {
    return <p className="mt-2 text-[11px] text-[color:var(--hmr-faint)]">Cerco le ultime uscite…</p>;
  }
  if (!data.outings.length) {
    return <p className="mt-2 text-[11px] text-[color:var(--hmr-muted)]">Nessuna uscita registrata su camptocamp.</p>;
  }

  const last = data.outings[0];
  const lastAgo = fmtAgo(last.date);
  const anyWarn = data.outings.some((o) => hasAvalancheWarning(o.avalanche_signs) && fmtAgo(o.date) != null);
  const license = last.license.replace(/-(\d)/, " $1");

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
            Ultime uscite · {data.total}
          </span>
          <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-[color:var(--hmr-muted)]">
            ultima {lastAgo ?? fmtDate(last.date)}
            <RatingChip rating={last.condition_rating} />
            {anyWarn ? <span className="font-medium text-[color:var(--hmr-danger)]">⚠ segnali di valanga recenti</span> : null}
          </span>
        </span>
        <span aria-hidden className="shrink-0 text-xs text-[color:var(--hmr-muted)]">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open ? (
        <div className="max-h-[40dvh] overflow-y-auto px-2.5 pb-2">
          <ul>
            {data.outings.map((o) => (
              <OutingItem key={o.id} o={o} />
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-[color:var(--hmr-faint)]">
            Relazioni degli utenti di{" "}
            <a href="https://www.camptocamp.org" target="_blank" rel="noopener noreferrer" className="underline">
              camptocamp.org
            </a>
            , testo originale · {license}. Le condizioni cambiano in fretta: confronta sempre con il bollettino.
          </p>
        </div>
      ) : null}
    </div>
  );
}
