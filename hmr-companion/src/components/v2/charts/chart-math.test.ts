import { describe, expect, it } from "vitest";
import { bandPath, dayShort, extent, linePath, linearScale, nearestIndex, niceStep, niceTicks, timeMs, timeTicks } from "./chart-math";

describe("chart-math", () => {
  it("linearScale mappa e gestisce il dominio nullo", () => {
    const s = linearScale(0, 10, 100, 200);
    expect(s(0)).toBe(100);
    expect(s(5)).toBe(150);
    expect(linearScale(3, 3, 0, 10)(3)).toBe(5);
  });

  it("niceStep sceglie 1/2/5", () => {
    expect(niceStep(10, 5)).toBe(2);
    expect(niceStep(100, 4)).toBe(50);
    expect(niceStep(0, 4)).toBe(1);
  });

  it("niceTicks allarga il dominio ai tick", () => {
    const t = niceTicks(-3.2, 11.4, 4);
    expect(t.min).toBeLessThanOrEqual(-3.2);
    expect(t.max).toBeGreaterThanOrEqual(11.4);
    expect(t.ticks[0]).toBe(t.min);
    expect(t.ticks[t.ticks.length - 1]).toBe(t.max);
  });

  it("niceTicks con valore costante non degenera", () => {
    const t = niceTicks(5, 5);
    expect(t.max).toBeGreaterThan(t.min);
  });

  it("linePath interrompe sui null", () => {
    expect(linePath([{ x: 0, y: 1 }, { x: 1, y: null }, { x: 2, y: 3 }, { x: 3, y: 4 }])).toBe("M0 1M2 3L3 4");
    expect(linePath([])).toBe("");
  });

  it("bandPath chiude l'area e salta i null", () => {
    expect(bandPath([0, 1, 2], [1, 1, 1], [2, 2, 2])).toBe("M0 2L1 2L2 2L2 1L1 1L0 1Z");
    expect(bandPath([0, 1], [null, 1], [2, 2])).toBe("");
  });

  it("nearestIndex", () => {
    expect(nearestIndex([0, 10, 20, 30], 14)).toBe(1);
    expect(nearestIndex([0, 10, 20, 30], 26)).toBe(3);
    expect(nearestIndex([], 1)).toBe(-1);
    expect(nearestIndex([5], 100)).toBe(0);
  });

  it("timeMs e timeTicks", () => {
    expect(timeMs("2026-12-11T06:00") - timeMs("2026-12-11T05:00")).toBe(3_600_000);
    const times = Array.from({ length: 25 }, (_, i) => `2026-12-${i < 24 ? "11" : "12"}T${String(i % 24).padStart(2, "0")}:00`);
    const ticks = timeTicks(times, 6);
    expect(ticks.map((t) => t.label)).toEqual(["ven 11", "6", "12", "18", "sab 12"]);
    expect(ticks[0].major).toBe(true);
  });

  it("dayShort e extent", () => {
    expect(dayShort("2026-12-11")).toBe("ven 11");
    expect(extent([[1, null, 5], [-2]])).toEqual([-2, 5]);
    expect(extent([[null]])).toBeNull();
  });
});
