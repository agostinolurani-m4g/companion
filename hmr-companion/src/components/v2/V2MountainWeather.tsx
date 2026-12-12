"use client";

import { useEffect, useState } from "react";
import { InfoSheet } from "@/components/v2/ui/InfoSheet";
import type { MeteoAlarmWarningDto, MountainWeatherPayload } from "@/lib/mountain-weather/types";

type Props = { lat: number; lng: number };

const LEVEL_CLS: Record<MeteoAlarmWarningDto["color"], string> = {
  yellow: "border-[color:var(--hmr-warn)]/40 bg-[color:var(--hmr-warn)]/10 text-[color:var(--hmr-warn)]",
  orange: "border-[color:var(--hmr-warn)]/60 bg-[color:var(--hmr-warn)]/15 text-[color:var(--hmr-warn)]",
  red: "border-[color:var(--hmr-danger)]/60 bg-[color:var(--hmr-danger)]/15 text-[color:var(--hmr-danger)]",
};

function fmtDateTime(ms: number | string | null): string {
  if (ms == null) return "";
  const t = typeof ms === "number" ? ms : Date.parse(ms);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleString("it-IT", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function Warning({ w }: { w: MeteoAlarmWarningDto }) {
  return (
    <li className={`mt-1.5 rounded-md border px-2 py-1.5 ${LEVEL_CLS[w.color]}`}>
      <p className="text-[11px] font-semibold">{w.title}</p>
      <p className="text-[10px] text-[color:var(--hmr-muted)]">
        {w.area_name}
        {w.onset || w.expires ? <> · {fmtDateTime(w.onset)} → {fmtDateTime(w.expires)}</> : null}
      </p>
      {w.text ? (
        <p lang={w.language} className="mt-0.5 text-[11px] text-[color:var(--hmr-text)]">
          {w.text}
        </p>
      ) : null}
      {w.web ? (
        <a href={w.web} target="_blank" rel="noopener noreferrer" className="text-[10px] underline">
          {w.sender ?? "fonte"}
        </a>
      ) : null}
    </li>
  );
}

/**
 * Bollettino meteo montagna ufficiale (testo originale del servizio regionale) e allerte MeteoAlarm
 * fuori Italia. Si nasconde da solo se per il punto non c'è copertura.
 */
export default function V2MountainWeather({ lat, lng }: Props) {
  const [data, setData] = useState<MountainWeatherPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    fetch(`/api/v2/mountain-weather?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`)
      .then((r) => (r.ok ? (r.json() as Promise<MountainWeatherPayload>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => alive && setData(j))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [lat, lng]);

  if (failed) return null;
  if (!data) {
    return <p className="mt-2 text-[10px] text-[color:var(--hmr-faint)]">Cerco il bollettino meteo montagna…</p>;
  }
  if (!data.bulletins.length && !data.warnings.length) return null;

  const b = data.bulletins[0];
  const top = data.warnings[0];

  const nWarn = data.warnings.length;
  return (
    <div className="mt-2 rounded-lg border border-[color:var(--hmr-border)]">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="flex min-h-11 w-full items-center justify-between gap-2 px-2.5 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block text-[12px] font-semibold text-[color:var(--hmr-text)]">
            Bollettino meteo montagna{b ? ` · ${b.area_name}` : ""}
          </span>
          <span className="block truncate text-[10px] text-[color:var(--hmr-muted)]">
            {b?.issued_at != null ? `emesso ${fmtDateTime(b.issued_at)}` : "testo ufficiale"}
          </span>
        </span>
        {top ? (
          <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${LEVEL_CLS[top.color]}`}>
            {nWarn} {nWarn === 1 ? "allerta" : "allerte"}
          </span>
        ) : null}
        <span className="shrink-0 text-[11px] font-medium text-[color:var(--hmr-accent)]">Leggi</span>
      </button>
      <InfoSheet
        open={open}
        onClose={() => setOpen(false)}
        title={`Bollettino meteo montagna${b ? ` · ${b.area_name}` : ""}`}
        subtitle={b?.issued_at != null ? `Emesso ${fmtDateTime(b.issued_at)}` : "Testo ufficiale"}
      >
        <div>
          {data.warnings.length ? (
            <ul aria-label="Allerte meteo">
              {data.warnings.map((w, i) => (
                <Warning key={`${w.title}-${w.onset}-${i}`} w={w} />
              ))}
            </ul>
          ) : null}
          {data.bulletins.map((bb) => (
            <section key={bb.provider.id} className="mt-1.5" lang={bb.language}>
              {bb.sections.map((s, i) => (
                <div key={i} className="border-t border-[color:var(--hmr-border)] py-1.5 first:border-t-0">
                  <p className="text-[12px] font-semibold text-[color:var(--hmr-text)]">{s.title}</p>
                  <p className="mt-0.5 whitespace-pre-line text-[12px] text-[color:var(--hmr-text)]">{s.text}</p>
                </div>
              ))}
              <p className="mt-1 text-[10px] text-[color:var(--hmr-faint)]">
                Fonte:{" "}
                <a href={bb.url} target="_blank" rel="noopener noreferrer" className="underline">
                  {bb.attribution}
                </a>{" "}
                ({bb.license}).
              </p>
            </section>
          ))}
          {data.warnings_source ? (
            <p className="mt-1 text-[10px] text-[color:var(--hmr-faint)]">
              Allerte:{" "}
              <a href={data.warnings_source.url} target="_blank" rel="noopener noreferrer" className="underline">
                {data.warnings_source.attribution}
              </a>{" "}
              — {data.warnings_source.label}. Livello e zona sono indicativi: fa fede il servizio nazionale.
            </p>
          ) : null}
        </div>
      </InfoSheet>
    </div>
  );
}
