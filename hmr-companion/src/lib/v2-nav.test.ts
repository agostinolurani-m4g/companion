import { describe, expect, it } from "vitest";
import { mobileBarCount, mobileBarLinks, moreSheetLinks, V2_NAV_LINKS } from "./v2-nav";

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
  it("Live è marcata come demo e raggiungibile da Altro", () => {
    const live = V2_NAV_LINKS.find((l) => l.id === "live");
    expect(live?.demo).toBe(true);
    expect(moreSheetLinks().some((l) => l.id === "live")).toBe(true);
  });
});
