import { describe, expect, it } from "vitest";
import {
  AML_NOTE,
  AVALANCHE_DANGER_SCALE,
  CALL_SCRIPT,
  checklistForSport,
  EMERGENCY_NUMBERS,
  RESCUE_SIGNALS,
  WHERE_ARE_U,
} from "@/lib/content/safety";
import { USER_ROUTE_ACTIVITIES } from "@/lib/sports";

describe("contenuti sicurezza", () => {
  it("scala europea a 5 gradi con nomi italiani", () => {
    expect(AVALANCHE_DANGER_SCALE.map((d) => d.level)).toEqual([1, 2, 3, 4, 5]);
    expect(AVALANCHE_DANGER_SCALE.map((d) => d.name)).toEqual(["Debole", "Moderato", "Marcato", "Forte", "Molto forte"]);
  });

  it("112 presente e guida alla chiamata con la posizione", () => {
    expect(EMERGENCY_NUMBERS[0].number).toBe("112");
    expect(CALL_SCRIPT.some((c) => c.title === "Dove sei")).toBe(true);
  });

  it("ogni sport ha la checklist di base più quella specifica", () => {
    for (const a of USER_ROUTE_ACTIVITIES) {
      const groups = checklistForSport(a);
      expect(groups[0].id).toBe("base");
      expect(groups.length).toBeGreaterThan(1);
    }
    expect(checklistForSport("ski").some((g) => g.items.some((i) => i.includes("ARTVA")))).toBe(true);
    expect(checklistForSport("road").some((g) => g.items.some((i) => i.includes("ARTVA")))).toBe(false);
  });

  it("script chiamata: meteo/visibilità e non riattaccare", () => {
    expect(CALL_SCRIPT.some((c) => /Meteo/.test(c.title))).toBe(true);
    expect(CALL_SCRIPT.some((c) => /riattaccare/.test(c.title))).toBe(true);
  });

  it("segnali, Where ARE U e AML", () => {
    expect(RESCUE_SIGNALS.some((s) => s.detail.includes("6 segnali al minuto") && s.detail.includes("3 segnali"))).toBe(true);
    expect(WHERE_ARE_U.appStoreUrl).toBe("https://apps.apple.com/app/id888964800");
    expect(AML_NOTE).toMatch(/AML/);
  });
});
