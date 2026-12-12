import { describe, expect, it } from "vitest";
import { addDay, backtest, beatsPersistence, fitModel, forecastPath, step, type DayHs, type Driver } from "./model";

/** Serie sintetica con coefficienti noti: nevicate periodiche + giorni caldi. */
function synth(days: number, truth = { c: 0.8, a: 0.02, b: 1.5 }, noise = 0) {
  const series: DayHs[] = [];
  const drivers = new Map<string, Driver>();
  let hs = 10;
  let day = "2026-10-20";
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < days; i++) {
    const snowfall = i % 6 === 2 ? 10 + 10 * rnd() : i % 11 === 5 ? 25 : 0;
    const tMean = i % 6 < 3 ? -6 + 3 * rnd() : 2 + 4 * rnd();
    drivers.set(day, { snowfallCm: snowfall, tMeanC: tMean });
    if (i > 0) hs = step(hs, { snowfallCm: snowfall, tMeanC: tMean }, truth);
    series.push({ day, hs: Math.max(0, hs + (noise ? (rnd() - 0.5) * noise : 0)) });
    day = addDay(day, 1);
  }
  return { series, drivers };
}

describe("snow forecast model", () => {
  it("step: neve nuova sale, fusione scende, mai sotto zero", () => {
    const p = { c: 0.8, a: 0, b: 2 };
    expect(step(20, { snowfallCm: 10, tMeanC: -5 }, p)).toBeCloseTo(28);
    expect(step(20, { snowfallCm: 0, tMeanC: 3 }, p)).toBeCloseTo(14);
    expect(step(2, { snowfallCm: 0, tMeanC: 10 }, p)).toBe(0);
  });

  it("forecastPath concatena i passi", () => {
    const p = { c: 1, a: 0, b: 0 };
    expect(forecastPath(10, [{ snowfallCm: 5, tMeanC: -2 }, { snowfallCm: 0, tMeanC: -2 }, { snowfallCm: 5, tMeanC: -2 }], p)).toEqual([15, 15, 20]);
  });

  it("fitModel recupera i coefficienti veri su serie senza rumore", () => {
    const { series, drivers } = synth(90);
    const p = fitModel(series, drivers)!;
    expect(p.c).toBeCloseTo(0.8, 1);
    expect(Math.abs(p.a - 0.02)).toBeLessThan(0.015); // il taglio a 0 cm introduce un piccolo bias
    expect(Math.abs(p.b - 1.5)).toBeLessThan(0.3);
  });

  it("fitModel: storico troppo corto -> null", () => {
    const { series, drivers } = synth(10);
    expect(fitModel(series, drivers)).toBeNull();
  });

  it("backtest: il modello batte la persistenza su una stagione con dinamica reale", () => {
    const { series, drivers } = synth(120, undefined, 1);
    const r = backtest(series, drivers);
    expect(r.origins).toBeGreaterThan(20);
    expect(r.beats).toBe(true);
    expect(r.maeModel[2]).toBeLessThan(r.maePersistence[2]);
  });

  it("backtest: serie piatta (nessuna dinamica) non batte la persistenza", () => {
    const series: DayHs[] = [];
    const drivers = new Map<string, Driver>();
    let day = "2026-11-01";
    for (let i = 0; i < 60; i++) {
      series.push({ day, hs: 50 });
      drivers.set(day, { snowfallCm: i % 5 === 0 ? 10 : 0, tMeanC: -4 });
      day = addDay(day, 1);
    }
    expect(backtest(series, drivers).beats).toBe(false);
  });

  it("backtest: storia insufficiente", () => {
    const { series, drivers } = synth(10);
    expect(backtest(series, drivers).beats).toBe(false);
    expect(backtest(series, drivers).origins).toBe(0);
  });

  it("beatsPersistence richiede il 5% di miglioramento", () => {
    expect(beatsPersistence([1, 2, 3], [1, 2, 3])).toBe(false);
    expect(beatsPersistence([0.9, 1.8, 2.7], [1, 2, 3])).toBe(true);
    expect(beatsPersistence([0.5, 1, 3.5], [1, 2, 3])).toBe(false);
  });
});
