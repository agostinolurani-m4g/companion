import { describe, expect, it } from "vitest";
import { activeNavId, mobileBarCount, mobileBarLinks, moreSheetLinks, V2_NAV_LINKS } from "./v2-nav";

describe("v2 nav", () => {
  it("la barra mobile ha al massimo 6 elementi (SOS e Altro inclusi)", () => {
    expect(mobileBarCount()).toBeLessThanOrEqual(6);
  });
  it("ogni voce sta o nella barra o in Altro, senza duplicati", () => {
    const bar = mobileBarLinks().map((l) => l.id);
    const more = moreSheetLinks().map((l) => l.id);
    expect(bar.filter((id) => more.includes(id))).toEqual([]);
    expect([...bar, ...more].sort()).toEqual(V2_NAV_LINKS.map((l) => l.id).sort());
  });
  it("la barra mobile mostra Pianifica e le tre sezioni, in quest'ordine", () => {
    expect(mobileBarLinks().map((l) => l.id)).toEqual(["plan", "ski", "bike", "trek"]);
  });
  it("Live e Segmenti non sono più nel menu", () => {
    const ids = V2_NAV_LINKS.map((l) => l.id);
    expect(ids).not.toContain("live");
    expect(ids).not.toContain("segments");
  });
  it("le etichette della barra mobile restano corte", () => {
    for (const l of mobileBarLinks()) expect((l.short ?? l.label).length).toBeLessThanOrEqual(9);
  });
  it("riconosce la sezione attiva dal percorso", () => {
    expect(activeNavId("/v2/plan", null)).toBe("plan");
    expect(activeNavId("/v2/plan", "explore")).toBe("explore");
    expect(activeNavId("/v2/scialpinismo", null)).toBe("ski");
    expect(activeNavId("/v2/scialpinismo/esplora", null)).toBe("ski");
    expect(activeNavId("/v2/bike", null)).toBe("bike");
    expect(activeNavId("/v2/trekking", null)).toBe("trek");
    expect(activeNavId("/v2/aiuto", null)).toBe("help");
  });
});
