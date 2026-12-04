import { describe, expect, it } from "vitest";
import { parsePrefs, snowTogglePatch } from "@/components/v2/map/useMapPrefs";

describe("map prefs", () => {
  it("localStorage vecchio senza snowLast: default today", () => {
    const p = parsePrefs(JSON.stringify({ snow3d: "off", hillshade: false }));
    expect(p.snow3d).toBe("off");
    expect(p.snowLast).toBe("today");
    expect(p.hillshade).toBe(false);
  });
  it("vecchio con snow3d winter ricorda winter", () => {
    expect(parsePrefs(JSON.stringify({ snow3d: "winter" })).snowLast).toBe("winter");
  });
  it("raw nullo o corrotto -> default", () => {
    expect(parsePrefs(null).snow3d).toBe("today");
    expect(parsePrefs("{x").snowLast).toBe("today");
  });
  it("toggle neve", () => {
    expect(snowTogglePatch({ snow3d: "winter", snowLast: "today" })).toEqual({ snow3d: "off", snowLast: "winter" });
    expect(snowTogglePatch({ snow3d: "off", snowLast: "winter" })).toEqual({ snow3d: "winter" });
  });
});
