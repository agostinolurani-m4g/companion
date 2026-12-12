import { describe, expect, it } from "vitest";
import { downsampleProfile, eleAtKm, etaTime } from "./roadbook-plan";
import type { ProfilePoint } from "./multiday";

describe("roadbook-plan", () => {
  it("estrae l'ora dall'etichetta", () => {
    expect(etaTime({ etaLabel: "sab 14 dic, 14:20", eta: "2026-12-14T14:20:00" })).toBe("14:20");
    expect(etaTime({ etaLabel: "", eta: "2026-12-14T09:05:00" })).toBe("09:05");
    expect(etaTime({ etaLabel: "", eta: "" })).toBe("—");
  });
  it("quota al km e downsample", () => {
    const p: ProfilePoint[] = Array.from({ length: 1000 }, (_, i) => [0, 0, i, i / 10] as const);
    expect(eleAtKm(p, 50)).toBe(500);
    const d = downsampleProfile(p, 100);
    expect(d.length).toBe(100);
    expect(d[0]).toBe(p[0]);
    expect(d[99]).toBe(p[999]);
  });
});
