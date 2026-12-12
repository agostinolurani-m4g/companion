"use client";

import { useMemo, useState, type ReactNode } from "react";
import HourlyChart, { type ChartRef, type ChartSeries, type ChartSpan } from "./HourlyChart";
import { availableMetrics, METRIC_LABEL, type ChartHour, type MetricId } from "./weather-data";

type Props = {
  hours: readonly ChartHour[];
  /** Quote di riferimento per il grafico dello zero termico (partenza, punto più alto…). */
  altitudes?: readonly { ele: number; label: string }[];
  spans?: readonly ChartSpan[];
  /** Contesto per l'etichetta accessibile, es. "Partenza, ven 11". */
  context: string;
  initial?: MetricId;
  height?: number;
};

const C_MAIN = "var(--hmr-accent)";
const C_ALT = "var(--hmr-accent-2)";

function legend(items: { label: string; color: string; dashed?: boolean }[]) {
  return (
    <ul className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[color:var(--hmr-muted)]">
      {items.map((it) => (
        <li key={it.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block h-0 w-4 border-t-2"
            style={{ borderColor: it.color, borderTopStyle: it.dashed ? "dashed" : "solid" }}
          />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

function stat(values: readonly (number | null)[], pick: "min" | "max"): number | null {
  let m: number | null = null;
  for (const v of values) if (v != null && (m == null || (pick === "min" ? v < m : v > m))) m = v;
  return m;
}

/** Selettore di metrica + grafico orario: temperatura, pioggia, neve, vento, zero termico, nubi. */
export default function WeatherCharts({ hours, altitudes = [], spans, context, initial = "temp", height }: Props) {
  const metrics = useMemo(() => availableMetrics(hours), [hours]);
  const [sel, setSel] = useState<MetricId>(initial);
  const metric = metrics.includes(sel) ? sel : (metrics[0] ?? "temp");
  const times = useMemo(() => hours.map((h) => h.time), [hours]);

  if (hours.length < 2) return <p className="text-[11.5px] text-[color:var(--hmr-faint)]">Nessuna previsione oraria per questo giorno.</p>;

  const col = (pick: (h: ChartHour) => number | null) => hours.map(pick);
  let chart: ReactNode = null;
  const frame = (summary: string) => `${METRIC_LABEL[metric]}, ${context}: ${summary}`;

  if (metric === "temp") {
    const t = col((h) => h.temp);
    const ap = col((h) => h.apparent);
    const hasApp = hours.some((h) => h.apparent != null && Math.abs(h.apparent - h.temp) >= 1);
    const hasBand = hours.some((h) => h.tMin != null && h.tMax != null && h.tMax - h.tMin >= 0.5);
    const series: ChartSeries[] = [{ id: "t", label: "Temperatura", color: C_MAIN, kind: "line", values: t, digits: 1 }];
    if (hasApp) series.push({ id: "a", label: "Percepita", color: C_ALT, kind: "dashed", values: ap, digits: 1 });
    chart = (
      <>
        <HourlyChart
          times={times}
          series={series}
          band={hasBand ? { label: "Modelli", color: C_MAIN, lo: col((h) => h.tMin), hi: col((h) => h.tMax) } : undefined}
          refs={[{ y: 0, label: "0 °C" }]}
          spans={spans}
          unit="°C"
          height={height}
          ariaLabel={frame(`da ${Math.round(stat(t, "min") as number)} a ${Math.round(stat(t, "max") as number)} °C`)}
        />
        {legend([
          { label: "Temperatura", color: C_MAIN },
          ...(hasApp ? [{ label: "Percepita", color: C_ALT, dashed: true }] : []),
        ])}
      </>
    );
  } else if (metric === "precip") {
    const p = col((h) => h.precip);
    const tot = p.reduce<number>((s, v) => s + (v ?? 0), 0);
    chart = (
      <>
        <HourlyChart
          times={times}
          series={[{ id: "p", label: "Pioggia", color: C_ALT, kind: "bar", values: p, digits: 1 }]}
          spans={spans}
          unit="mm"
          yMin={0}
          yMax={Math.max(2, Math.ceil(stat(p, "max") ?? 0))}
          height={height}
          extra={(i) => (hours[i].precipProb != null ? `Probabilità ${Math.round(hours[i].precipProb as number)} %` : null)}
          ariaLabel={frame(tot > 0 ? `${tot.toFixed(1)} mm in totale` : "asciutto")}
        />
        <p className="text-[11px] text-[color:var(--hmr-muted)]">{tot > 0 ? `${tot.toFixed(1)} mm in totale` : "Asciutto"} · mm per ora</p>
      </>
    );
  } else if (metric === "snow") {
    const s = col((h) => h.snow);
    const tot = s.reduce<number>((a, v) => a + (v ?? 0), 0);
    chart = (
      <>
        <HourlyChart
          times={times}
          series={[{ id: "s", label: "Neve fresca", color: C_MAIN, kind: "bar", values: s, digits: 1 }]}
          spans={spans}
          unit="cm"
          yMin={0}
          yMax={Math.max(1, Math.ceil(stat(s, "max") ?? 0))}
          height={height}
          ariaLabel={frame(`${tot.toFixed(0)} cm in totale`)}
        />
        <p className="text-[11px] text-[color:var(--hmr-muted)]">{tot.toFixed(0)} cm di neve fresca in totale · stima del modello</p>
      </>
    );
  } else if (metric === "wind") {
    const w = col((h) => h.wind);
    const g = col((h) => h.gust);
    const series: ChartSeries[] = [];
    if (w.some((v) => v != null)) series.push({ id: "w", label: "Vento", color: C_MAIN, kind: "line", values: w });
    if (g.some((v) => v != null)) series.push({ id: "g", label: "Raffiche", color: C_ALT, kind: "dashed", values: g });
    chart = (
      <>
        <HourlyChart
          times={times}
          series={series}
          spans={spans}
          unit="km/h"
          yMin={0}
          height={height}
          ariaLabel={frame(`raffiche fino a ${Math.round(stat(g, "max") ?? stat(w, "max") ?? 0)} km/h`)}
        />
        {legend(series.map((s) => ({ label: s.label, color: s.color, dashed: s.kind === "dashed" })))}
      </>
    );
  } else if (metric === "freezing") {
    const f = col((h) => h.freezing);
    chart = (
      <>
        <HourlyChart
          times={times}
          series={[{ id: "f", label: "Zero termico", color: C_MAIN, kind: "line", values: f }]}
          refs={altitudes.map((a) => ({ y: a.ele, label: `${a.label} ${Math.round(a.ele)} m` }) satisfies ChartRef)}
          spans={spans}
          unit="m"
          height={height}
          ariaLabel={frame(`tra ${Math.round(stat(f, "min") ?? 0)} e ${Math.round(stat(f, "max") ?? 0)} m`)}
        />
        <p className="text-[11px] text-[color:var(--hmr-muted)]">
          Quota dello 0 °C. Le linee tratteggiate sono le quote del percorso: dove il percorso sta sopra lo zero termico cade neve.
        </p>
      </>
    );
  } else {
    const c = col((h) => h.cloud);
    chart = (
      <>
        <HourlyChart
          times={times}
          series={[{ id: "c", label: "Nuvolosità", color: C_ALT, kind: "bar", values: c }]}
          spans={spans}
          unit="%"
          yMin={0}
          yMax={100}
          height={height}
          ariaLabel={frame(`media ${Math.round(c.reduce<number>((s, v) => s + (v ?? 0), 0) / Math.max(1, c.filter((v) => v != null).length))} %`)}
        />
        <p className="text-[11px] text-[color:var(--hmr-muted)]">Copertura del cielo per ora: più alta la barra, più è coperto.</p>
      </>
    );
  }

  return (
    <div>
      {metrics.length > 1 ? (
        <div role="tablist" aria-label="Grafico meteo" className="mb-1.5 flex flex-wrap gap-1">
          {metrics.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={m === metric}
              onClick={() => setSel(m)}
              className="ui-chip !min-h-8 !px-2.5 !text-[11.5px]"
            >
              {METRIC_LABEL[m]}
            </button>
          ))}
        </div>
      ) : null}
      {chart}
    </div>
  );
}

/** Tabella oraria numerica (per il popup "Dati in tabella"). */
export function HourlyTable({ hours }: { hours: readonly ChartHour[] }) {
  if (hours.length === 0) return <p className="text-[12px] text-[color:var(--hmr-muted)]">Nessun dato.</p>;
  const hasWind = hours.some((h) => h.wind != null || h.gust != null);
  const hasFl = hours.some((h) => h.freezing != null);
  const hasSnow = hours.some((h) => (h.snow ?? 0) > 0);
  const hasCloud = hours.some((h) => h.cloud != null);
  const num = (v: number | null, d = 0) => (v == null ? "—" : v.toLocaleString("it-IT", { maximumFractionDigits: d, minimumFractionDigits: d }));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[22rem] border-collapse text-right text-[12px] tabular-nums">
        <thead className="text-[color:var(--hmr-muted)]">
          <tr>
            <th scope="col" className="py-1 pr-2 text-left font-medium">Ora</th>
            <th scope="col" className="px-1.5 font-medium">°C</th>
            <th scope="col" className="px-1.5 font-medium">Perc.</th>
            <th scope="col" className="px-1.5 font-medium">mm</th>
            {hasSnow ? <th scope="col" className="px-1.5 font-medium">Neve cm</th> : null}
            {hasWind ? <th scope="col" className="px-1.5 font-medium">Vento</th> : null}
            {hasWind ? <th scope="col" className="px-1.5 font-medium">Raff.</th> : null}
            {hasFl ? <th scope="col" className="px-1.5 font-medium">0 °C m</th> : null}
            {hasCloud ? <th scope="col" className="px-1.5 font-medium">Nubi %</th> : null}
          </tr>
        </thead>
        <tbody>
          {hours.map((h) => (
            <tr key={h.time} className="border-t border-[color:var(--hmr-border)]/50">
              <th scope="row" className="py-1 pr-2 text-left font-normal text-[color:var(--hmr-muted)]">
                {h.time.slice(5, 10).split("-").reverse().join("/")} {h.time.slice(11, 16)}
              </th>
              <td className="px-1.5 font-medium">{num(h.temp, 1)}</td>
              <td className="px-1.5">{num(h.apparent, 1)}</td>
              <td className="px-1.5">{num(h.precip, 1)}</td>
              {hasSnow ? <td className="px-1.5">{num(h.snow, 1)}</td> : null}
              {hasWind ? <td className="px-1.5">{num(h.wind)}</td> : null}
              {hasWind ? <td className="px-1.5">{num(h.gust)}</td> : null}
              {hasFl ? <td className="px-1.5">{num(h.freezing)}</td> : null}
              {hasCloud ? <td className="px-1.5">{num(h.cloud)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
