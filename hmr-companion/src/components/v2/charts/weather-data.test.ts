import { describe, expect, it } from "vitest";
import { availableMetrics, fromConditionHours, type ChartHour } from "./weather-data";

const base: ChartHour = {
  time: "2026-12-11T06:00",
  temp: 1,
  apparent: null,
  tMin: null,
  tMax: null,
  humidity: null,
  precip: 0,
  precipProb: null,
  snow: null,
  wind: null,
  gust: null,
  cloud: null,
  freezing: null,
};

describe("weather-data", () => {
  it("availableMetrics: solo temperatura e pioggia senza altri dati", () => {
    expect(availableMetrics([base])).toEqual(["temp", "precip"]);
    expect(availableMetrics([])).toEqual([]);
  });

  it("availableMetrics aggiunge neve, vento, zero termico, nubi quando ci sono", () => {
    const h = { ...base, snow: 0.4, gust: 30, freezing: 2500, cloud: 80 };
    expect(availableMetrics([h])).toEqual(["temp", "precip", "snow", "wind", "freezing", "cloud"]);
    expect(availableMetrics([{ ...base, snow: 0 }])).not.toContain("snow");
  });

  it("fromConditionHours normalizza i campi opzionali", () => {
    const [h] = fromConditionHours([
      { time: "2026-12-11T06:00", temperature_c: 2, precipitation_mm: 0.2, wind_gust_kmh: 40, cape: 0, lightning_index: 0, freezing_level_m: 2200 },
    ]);
    expect(h).toMatchObject({ temp: 2, gust: 40, wind: null, freezing: 2200, apparent: null });
  });
});
