"use client";

import { useEffect, useMemo, useState } from "react";
import { InfoSheet } from "@/components/v2/ui/InfoSheet";
import type { ObsSelection } from "@/components/v2/map/observationsLayer";
import { HS_STEPS } from "@/components/v2/map/observationsLayer";
import { ACTIVITY_LABEL, ASPECT_LABEL, DANGER_LABEL, type IncidentActivity } from "@/lib/avalanche-incidents/types";
import { fmtAge } from "@/lib/snow-stations/types";

type DailyRow = { day: string; hs_cm: number | null; hs_max: number | null; hn24_cm: number | null; ta_min: number | null; ta_max: number | null; samples: number };
type BulletinDay = { valid_date: string; max_danger: number | null; rating_note: string | null; provider_name: string | null; license: string; attribution: string };
type Forecast =
  | { status: "ok"; hsNow: number; baseDay: string; horizons: { hours: number; hsCm: number }[]; backtest: { origins: number; maeModel: number[]; maePersistence: number[] } }
  | { status: "insufficient"; reason: string };
type Payload = {
  station: { id: string; name: string; elevation_m: number | null; provider_label: string; license: string; attribution: string; source_url: string };
  daily: DailyRow[];
  region: { id: string } | null;
  bulletins: BulletinDay[];
  forecast: Forecast;
};

/** Colori EAWS del pericolo (1-5): sempre accompagnati dal numero. */
const DANGER_BG = ["", "#ccff66", "#ffff00", "#ff9900", "#ff0000", "#7f1d1d"];

const W = 320;
const PAD = { l: 30, r: 8, t: 8, b: 18 };

function dayLabel(d: string): string {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

function addDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Grafico di stagione SVG: HS (linea), neve fresca 24 h (barre), pannello temperatura sotto (stessa scala dei giorni). */
function SeasonChart({ daily, forecast }: { daily: DailyRow[]; forecast: Forecast }) {
  const [hover, setHover] = useState<number | null>(null);
  const days = useMemo(() => {
    if (!daily.length) return [] as string[];
    const first = daily[0].day;
    const last = daily[daily.length - 1].day;
    const n = Math.round((Date.parse(`${last}T12:00:00Z`) - Date.parse(`${first}T12:00:00Z`)) / 86_400_000) + 1;
    const total = n + (forecast.status === "ok" ? 3 : 0);
    return Array.from({ length: total }, (_, i) => addDay(first, i));
  }, [daily, forecast]);
  if (days.length < 2) return <p className="text-[12px] text-[color:var(--hmr-muted)]">Storico di stagione non ancora disponibile per questa stazione.</p>;

  const by = new Map(daily.map((r) => [r.day, r]));
  const fc = new Map<string, number>();
  if (forecast.status === "ok") {
    fc.set(forecast.baseDay, forecast.hsNow);
    forecast.horizons.forEach((h, i) => fc.set(addDay(forecast.baseDay, i + 1), h.hsCm));
  }
  const hsMax = Math.max(10, ...daily.map((r) => r.hs_max ?? r.hs_cm ?? 0), ...fc.values());
  const yMax = Math.ceil(hsMax / 20) * 20;
  const H1 = 110;
  const H2 = 44;
  const iw = W - PAD.l - PAD.r;
  const x = (i: number) => PAD.l + (i / (days.length - 1)) * iw;
  const y1 = (v: number) => PAD.t + H1 - (v / yMax) * H1;
  const tVals = daily.flatMap((r) => [r.ta_min, r.ta_max]).filter((v): v is number => v != null);
  const tMin = Math.min(-2, ...tVals);
  const tMax = Math.max(2, ...tVals);
  const top2 = PAD.t + H1 + 16;
  const y2 = (v: number) => top2 + H2 - ((v - tMin) / (tMax - tMin)) * H2;
  const totalH = top2 + H2 + PAD.b;

  const segs = (get: (d: string) => number | null | undefined) => {
    const out: string[] = [];
    let cur = "";
    days.forEach((d, i) => {
      const v = get(d);
      if (v == null) {
        if (cur) out.push(cur);
        cur = "";
      } else cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y1(v).toFixed(1)}`;
    });
    if (cur) out.push(cur);
    return out;
  };
  const tSegs = (key: "ta_min" | "ta_max") => {
    let cur = "";
    const out: string[] = [];
    days.forEach((d, i) => {
      const v = by.get(d)?.[key];
      if (v == null) {
        if (cur) out.push(cur);
        cur = "";
      } else cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y2(v).toFixed(1)}`;
    });
    if (cur) out.push(cur);
    return out;
  };
  const barW = Math.max(1.5, Math.min(6, iw / days.length - 1));
  const hov = hover != null ? days[hover] : null;
  const hr = hov ? by.get(hov) : undefined;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (days.length - 1)));

  return (
    <div>
      <p className="mb-1 min-h-[16px] text-[11px] text-[color:var(--hmr-muted)]" aria-live="polite">
        {hov
          ? hr
            ? `${dayLabel(hov)}: HS ${hr.hs_cm != null ? Math.round(hr.hs_cm) : "n.d."} cm${hr.hn24_cm ? ` · +${Math.round(hr.hn24_cm)} cm in 24 h` : ""}${
                hr.ta_min != null && hr.ta_max != null ? ` · T ${hr.ta_min.toFixed(0)}/${hr.ta_max.toFixed(0)} °C` : ""
              }`
            : fc.has(hov)
              ? `${dayLabel(hov)}: HS previsto ${fc.get(hov)} cm (sperimentale)`
              : `${dayLabel(hov)}: nessun dato`
          : "Passa sul grafico per i valori del giorno"}
      </p>
      <svg
        viewBox={`0 0 ${W} ${totalH}`}
        className="w-full touch-pan-y select-none"
        role="img"
        aria-label="Altezza neve, neve fresca e temperatura nella stagione"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          setHover(Math.max(0, Math.min(days.length - 1, Math.round(((px - PAD.l) / iw) * (days.length - 1)))));
        }}
        onPointerLeave={() => setHover(null)}
      >
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y1(yMax * f)} y2={y1(yMax * f)} stroke="var(--hmr-border)" strokeWidth={0.6} />
            <text x={PAD.l - 4} y={y1(yMax * f) + 3} textAnchor="end" fontSize={8.5} fill="var(--hmr-muted)">
              {Math.round(yMax * f)}
            </text>
          </g>
        ))}
        <text x={2} y={PAD.t + 4} fontSize={8} fill="var(--hmr-muted)">
          cm
        </text>
        {days.map((d, i) => {
          const hn = by.get(d)?.hn24_cm;
          return hn && hn >= 1 ? <rect key={d} x={x(i) - barW / 2} y={y1(hn)} width={barW} height={y1(0) - y1(hn)} rx={1} fill="var(--hmr-accent-2)" opacity={0.55} /> : null;
        })}
        {segs((d) => by.get(d)?.hs_cm).map((p, i) => (
          <path key={i} d={p} fill="none" stroke="var(--hmr-accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {fc.size
          ? segs((d) => fc.get(d)).map((p, i) => <path key={`f${i}`} d={p} fill="none" stroke="var(--hmr-accent)" strokeWidth={2} strokeDasharray="4 3" />)
          : null}
        {/* temperatura: pannello separato (una sola scala per pannello) */}
        <line x1={PAD.l} x2={W - PAD.r} y1={y2(0)} y2={y2(0)} stroke="var(--hmr-border)" strokeWidth={0.8} strokeDasharray="2 2" />
        <text x={PAD.l - 4} y={y2(0) + 3} textAnchor="end" fontSize={8.5} fill="var(--hmr-muted)">
          0°
        </text>
        {tSegs("ta_max").map((p, i) => (
          <path key={`tx${i}`} d={p} fill="none" stroke="var(--hmr-warn)" strokeWidth={1.4} />
        ))}
        {tSegs("ta_min").map((p, i) => (
          <path key={`tn${i}`} d={p} fill="none" stroke="var(--hmr-muted)" strokeWidth={1.4} />
        ))}
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={totalH - 4} textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"} fontSize={8.5} fill="var(--hmr-muted)">
            {dayLabel(days[i])}
          </text>
        ))}
        {hover != null ? <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={top2 + H2} stroke="var(--hmr-text)" strokeWidth={0.7} opacity={0.5} /> : null}
      </svg>
      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[color:var(--hmr-muted)]">
        <span>
          <span className="inline-block h-0.5 w-3 align-middle" style={{ background: "var(--hmr-accent)" }} /> altezza neve
        </span>
        <span>
          <span className="inline-block h-2 w-2 rounded-sm align-middle" style={{ background: "var(--hmr-accent-2)", opacity: 0.55 }} /> neve fresca 24 h
        </span>
        <span>
          <span className="inline-block h-0.5 w-3 align-middle" style={{ background: "var(--hmr-warn)" }} /> T max
        </span>
        <span>
          <span className="inline-block h-0.5 w-3 align-middle" style={{ background: "var(--hmr-muted)" }} /> T min
        </span>
      </p>
    </div>
  );
}

function BulletinStrip({ days }: { days: BulletinDay[] }) {
  if (!days.length) return <p className="text-[12px] text-[color:var(--hmr-muted)]">Nessun bollettino archiviato per la zona negli ultimi 14 giorni (l&apos;archivio parte da dicembre 2026).</p>;
  return (
    <div>
      <div className="flex flex-wrap gap-1" role="list">
        {days.map((d) => {
          const lv = d.max_danger;
          return (
            <span
              key={d.valid_date}
              role="listitem"
              title={`${dayLabel(d.valid_date)}: ${lv ? `grado ${lv} (${DANGER_LABEL[lv] ?? ""})` : d.rating_note === "no_snow" ? "neve assente" : "nessun grado"}`}
              aria-label={`${dayLabel(d.valid_date)}: ${lv ? `grado ${lv} (${DANGER_LABEL[lv] ?? ""})` : d.rating_note === "no_snow" ? "neve assente" : "nessun grado"}`}
              className="inline-flex min-h-11 min-w-11 px-1 flex-col items-center justify-center rounded-md border border-[color:var(--hmr-border)] text-[12px] font-bold leading-none"
              style={{ background: lv ? DANGER_BG[lv] : "transparent", color: lv === 5 ? "#fff" : lv ? "#111" : "var(--hmr-muted)" }}
            >
              {lv ?? "–"}
              <span className="mt-0.5 text-[11px] font-normal">{dayLabel(d.valid_date)}</span>
            </span>
          );
        })}
      </div>
      <p className="mt-1 text-[11px] text-[color:var(--hmr-faint)]">
        Grado massimo EAWS (1-5) del bollettino regionale. {days[days.length - 1].attribution}
      </p>
    </div>
  );
}

function ForecastBlock({ f }: { f: Forecast }) {
  if (f.status !== "ok")
    return <p className="text-[12px] text-[color:var(--hmr-muted)]">Storico insufficiente per la previsione{f.reason ? ` (${f.reason})` : ""}.</p>;
  return (
    <div>
      <div className="flex gap-2">
        {f.horizons.map((h) => (
          <div key={h.hours} className="flex-1 rounded-lg border border-[color:var(--hmr-border)] px-2 py-1.5 text-center">
            <div className="text-[11px] text-[color:var(--hmr-muted)]">tra {h.hours} h</div>
            <div className="text-[15px] font-semibold">{h.hsCm} cm</div>
            <div className="text-[11px] text-[color:var(--hmr-muted)]">{h.hsCm - Math.round(f.hsNow) >= 0 ? "+" : "−"}{Math.abs(h.hsCm - Math.round(f.hsNow))}</div>
          </div>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-[color:var(--hmr-faint)]">
        Sperimentale. Modello calibrato sullo storico della stazione (neve fresca prevista, assestamento, fusione); sul backtest ({f.backtest.origins} previsioni) errore medio a 24/48/72 h{" "}
        {f.backtest.maeModel.join("/")} cm contro {f.backtest.maePersistence.join("/")} cm della semplice persistenza. Non sostituisce il bollettino.
      </p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-[color:var(--hmr-muted)]">{title}</h3>
      {children}
    </section>
  );
}

/** Storico di stagione di una stazione, pericolo valanghe archiviato (14 giorni) e previsione sperimentale a 72 h. */
export default function V2StationHistory({ stationId }: { stationId: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    fetch(`/api/v2/observations/station?id=${encodeURIComponent(stationId)}`)
      .then((r) => (r.ok ? (r.json() as Promise<Payload>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => alive && setData(j))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [stationId]);
  if (failed) return <p className="text-[12px] text-[color:var(--hmr-muted)]">Storico non disponibile.</p>;
  if (!data) return <p className="text-[12px] text-[color:var(--hmr-faint)]">Carico lo storico…</p>;
  return (
    <div>
      <Section title="Stagione">
        <SeasonChart daily={data.daily} forecast={data.forecast} />
      </Section>
      <Section title="Pericolo valanghe, ultimi 14 giorni">
        <BulletinStrip days={data.bulletins} />
      </Section>
      <Section title="Previsione neve a 72 h">
        <ForecastBlock f={data.forecast} />
      </Section>
      <p className="text-[11px] text-[color:var(--hmr-faint)]">
        Fonte:{" "}
        <a href={data.station.source_url} target="_blank" rel="noopener noreferrer" className="underline">
          {data.station.attribution}
        </a>{" "}
        ({data.station.license}). Le medie giornaliere sono calcolate da noi sulle letture della stazione.
      </p>
    </div>
  );
}

export function HsLegend() {
  return (
    <div className="pointer-events-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] px-2 py-1 text-[11px] text-[color:var(--hmr-muted)]">
      <span className="font-medium text-[color:var(--hmr-text)]">HS cm</span>
      {HS_STEPS.map((s) => (
        <span key={s.min} className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
          {s.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1">
        <span aria-hidden style={{ color: "#dc2626" }}>▲</span> valanga
      </span>
    </div>
  );
}

/** Dettaglio in InfoSheet della feature toccata sulla mappa (stazione o incidente). */
export function ObservationDetail({ selected, onClose }: { selected: ObsSelection | null; onClose: () => void }) {
  if (!selected) return null;
  if (selected.kind === "station") {
    return (
      <InfoSheet
        open
        onClose={onClose}
        wide
        title={selected.name}
        subtitle={
          <>
            Stazione nivometrica{selected.ele != null ? ` · ${Math.round(selected.ele)} m` : ""}
            {selected.t != null ? ` · lettura ${fmtAge(selected.t)}` : ""}
            {selected.stale ? " · dato non aggiornato" : ""}
          </>
        }
      >
        <div className="mb-3 flex gap-4">
          <div>
            <div className="text-[11px] text-[color:var(--hmr-muted)]">Altezza neve</div>
            <div className="text-[20px] font-semibold">{selected.hs != null ? `${selected.hs} cm` : "n.d."}</div>
          </div>
          <div>
            <div className="text-[11px] text-[color:var(--hmr-muted)]">Neve fresca 24 h</div>
            <div className="text-[20px] font-semibold">{selected.hn24 != null ? `+${selected.hn24} cm` : "n.d."}</div>
          </div>
        </div>
        <V2StationHistory stationId={selected.id} />
      </InfoSheet>
    );
  }
  const place = [selected.place, selected.ele != null ? `${Math.round(selected.ele)} m` : null, selected.aspect ? `esposizione ${ASPECT_LABEL[selected.aspect] ?? selected.aspect}` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <InfoSheet open onClose={onClose} title={`Valanga del ${selected.date.slice(8, 10)}/${selected.date.slice(5, 7)}/${selected.date.slice(0, 4)}`} subtitle={place || undefined}>
      <ul className="space-y-1 text-[13px]">
        {selected.activity ? <li>Attività: {ACTIVITY_LABEL[selected.activity as IncidentActivity] ?? selected.activity}</li> : null}
        {selected.caught != null ? <li>Travolti: {selected.caught}</li> : null}
        {selected.killed ? <li className="font-medium text-[color:var(--hmr-danger)]">Morti: {selected.killed}</li> : null}
        {selected.danger ? <li>Pericolo previsto quel giorno: {selected.danger} ({DANGER_LABEL[selected.danger] ?? ""})</li> : null}
      </ul>
      <p className="mt-3 text-[11px] text-[color:var(--hmr-faint)]">
        Fonte:{" "}
        <a href={selected.url} target="_blank" rel="noopener noreferrer" className="underline">
          {selected.attribution}
        </a>{" "}
        ({selected.license}). Dato storico, non predittivo: l&apos;assenza di segnalazioni non indica sicurezza.
      </p>
    </InfoSheet>
  );
}
