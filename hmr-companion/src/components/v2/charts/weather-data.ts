import type { HourlyWeather } from "@/lib/conditions";
import type { PrecisionHour } from "@/lib/precision-weather";

/** Ora meteo normalizzata: stessa forma per previsione di precisione e briefing. */
export type ChartHour = {
  /** `YYYY-MM-DDTHH:MM` */
  time: string;
  temp: number;
  apparent: number | null;
  /** Estremi tra modelli (banda). */
  tMin: number | null;
  tMax: number | null;
  humidity: number | null;
  precip: number;
  precipProb: number | null;
  snow: number | null;
  wind: number | null;
  gust: number | null;
  cloud: number | null;
  freezing: number | null;
};

export function fromPrecisionHours(hours: readonly PrecisionHour[]): ChartHour[] {
  return hours.map((h) => ({
    time: h.time,
    temp: h.temperature_c,
    apparent: h.apparent_c,
    tMin: h.t_min_c,
    tMax: h.t_max_c,
    humidity: h.humidity_pct,
    precip: h.precipitation_mm,
    precipProb: h.precip_prob_pct,
    snow: h.snowfall_cm,
    wind: h.wind_kmh,
    gust: h.gust_kmh,
    cloud: h.cloud_pct,
    freezing: h.freezing_level_m,
  }));
}

export function fromConditionHours(hours: readonly HourlyWeather[]): ChartHour[] {
  return hours.map((h) => ({
    time: h.time,
    temp: h.temperature_c,
    apparent: h.apparent_c ?? null,
    tMin: null,
    tMax: null,
    humidity: h.humidity_pct ?? null,
    precip: h.precipitation_mm,
    precipProb: null,
    snow: h.snowfall_cm ?? null,
    wind: h.wind_speed_kmh ?? null,
    gust: Number.isFinite(h.wind_gust_kmh) ? h.wind_gust_kmh : null,
    cloud: null,
    freezing: h.freezing_level_m ?? null,
  }));
}

export type MetricId = "temp" | "precip" | "snow" | "wind" | "freezing" | "cloud";

export const METRIC_LABEL: Record<MetricId, string> = {
  temp: "Temperatura",
  precip: "Pioggia",
  snow: "Neve",
  wind: "Vento",
  freezing: "Zero termico",
  cloud: "Nubi",
};

/** Grafici sensati per i dati presenti (la neve solo se nevica davvero). */
export function availableMetrics(hours: readonly ChartHour[]): MetricId[] {
  if (hours.length === 0) return [];
  const out: MetricId[] = ["temp", "precip"];
  if (hours.some((h) => (h.snow ?? 0) > 0)) out.push("snow");
  if (hours.some((h) => h.wind != null || h.gust != null)) out.push("wind");
  if (hours.some((h) => h.freezing != null)) out.push("freezing");
  if (hours.some((h) => h.cloud != null)) out.push("cloud");
  return out;
}
