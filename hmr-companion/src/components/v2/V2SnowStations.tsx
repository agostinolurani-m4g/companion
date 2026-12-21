"use client";

import { useEffect, useState } from "react";
import V2StationHistory from "@/components/v2/V2StationHistory";
import { InfoButton } from "@/components/v2/ui/InfoSheet";
import {
  fmtAge,
  fmtCm,
  fmtElevationDiff,
  fmtTemp,
  isStale,
  type SnowStationDto,
  type SnowStationsPayload,
} from "@/lib/snow-stations/types";

type Props = {
  lat: number;
  lng: number;
  /** Quota del punto/itinerario (m): se presente mostra il dislivello rispetto a ogni stazione. */
  refElevationM?: number | null;
};

function Metric({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className="text-[11px] text-[color:var(--hmr-muted)]">{label}</span>
      <span className={strong ? "text-[12px] font-semibold text-[color:var(--hmr-text)]" : "text-[11px] text-[color:var(--hmr-text)]"}>
        {value}
      </span>
    </span>
  );
}

function StationItem({ s, refElevationM }: { s: SnowStationDto; refElevationM: number | null }) {
  const stale = isStale(s.observed_at);
  const diff = fmtElevationDiff(s.elevation_m, refElevationM);
  return (
    <li className="border-t border-[color:var(--hmr-border)] py-2 first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="min-w-0 truncate text-[11px] font-semibold text-[color:var(--hmr-text)]" title={s.name}>
          {s.name}
        </span>
        <span className="shrink-0 text-[11px] text-[color:var(--hmr-muted)]">
          {s.distance_km.toLocaleString("it-IT")} km
          {s.elevation_m != null ? <> · {Math.round(s.elevation_m)} m</> : null}
          {diff ? <> ({diff})</> : null}
        </span>
      </div>
      {s.hs_cm == null ? (
        <p className="mt-0.5 text-[11px] text-[color:var(--hmr-muted)]">Nessuna lettura disponibile.</p>
      ) : (
        <div className={`mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 ${stale ? "opacity-60" : ""}`}>
          <Metric label="HS" value={fmtCm(s.hs_cm)} strong />
          <Metric label="neve fresca 24 h" value={fmtCm(s.hn24_cm)} />
          <Metric label="72 h" value={fmtCm(s.hn72_cm)} />
          <Metric label="T" value={fmtTemp(s.ta_c)} />
        </div>
      )}
      <div className="mt-1">
        <InfoButton
          label="Storico e previsione"
          title={s.name}
          subtitle={`${s.provider === "slf" ? "SLF IMIS" : s.provider} · storico di stagione, pericolo valanghe e previsione sperimentale`}
          wide
          className="ui-chip !text-[11px]"
        >
          <V2StationHistory stationId={s.id} />
        </InfoButton>
      </div>
      {s.observed_at != null ? (
        <p
          className={`mt-0.5 text-[11px] ${stale ? "font-medium text-[color:var(--hmr-warn)]" : "text-[color:var(--hmr-faint)]"}`}
          title={new Date(s.observed_at).toLocaleString("it-IT")}
        >
          {stale ? "dato non aggiornato · " : ""}lettura {fmtAge(s.observed_at)}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Neve MISURATA dalle stazioni automatiche vicine (HS, neve fresca 24/72 h, temperatura).
 * Complementa la neve modellata: la neve fresca è derivata dalla serie HS, quindi indicativa.
 */
export default function V2SnowStations({ lat, lng, refElevationM = null }: Props) {
  const [data, setData] = useState<SnowStationsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    fetch(`/api/v2/snow-stations?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`)
      .then((r) => (r.ok ? (r.json() as Promise<SnowStationsPayload>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => alive && setData(j))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [lat, lng]);

  if (failed) return null;
  if (!data) {
    return <p className="mt-2 text-[11px] text-[color:var(--hmr-faint)]">Cerco le stazioni neve vicine…</p>;
  }
  if (!data.stations.length) {
    return <p className="mt-2 text-[11px] text-[color:var(--hmr-muted)]">Nessuna stazione neve automatica entro 25 km.</p>;
  }

  const first = data.stations.find((s) => s.hs_cm != null) ?? data.stations[0];
  const firstStale = isStale(first.observed_at);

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
            Neve misurata · {data.stations.length} {data.stations.length === 1 ? "stazione" : "stazioni"}
          </span>
          <span className="block truncate text-[11px] text-[color:var(--hmr-muted)]">
            {first.name}: HS {fmtCm(first.hs_cm)}
            {first.hn24_cm != null ? `, +${Math.round(first.hn24_cm)} cm in 24 h` : ""}
            {firstStale ? " · dato non aggiornato" : ""}
          </span>
        </span>
        <span aria-hidden className="shrink-0 text-xs text-[color:var(--hmr-muted)]">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open ? (
        <div className="max-h-[40dvh] overflow-y-auto overscroll-contain px-2.5 pb-2">
          <ul>
            {data.stations.map((s) => (
              <StationItem key={s.id} s={s} refElevationM={refElevationM} />
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-[color:var(--hmr-faint)]">
            Dati{" "}
            {data.providers.map((p, i) => (
              <span key={p.id}>
                {i > 0 ? "; " : ""}
                <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">
                  {p.attribution}
                </a>{" "}
                ({p.license})
              </span>
            ))}
            . Neve fresca calcolata dalla serie dell&apos;altezza neve. La quota delle stazioni può differire dalla tua: confronta con
            il bollettino.
          </p>
        </div>
      ) : null}
    </div>
  );
}
