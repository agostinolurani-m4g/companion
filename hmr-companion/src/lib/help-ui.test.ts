import { describe, expect, it } from "vitest";
import {
  bearingLabel,
  cacheAgeText,
  directionsUrl,
  formatDistance,
  formatRadius,
  primaryEmergencyNumber,
  readHelpCache,
  shouldReload,
} from "@/lib/help-ui";

describe("help-ui", () => {
  it("formatta le distanze", () => {
    expect(formatDistance(4)).toBe("<10 m");
    expect(formatDistance(347)).toBe("350 m");
    expect(formatDistance(1234)).toBe("1,2 km");
    expect(formatDistance(12400)).toBe("12 km");
    expect(formatDistance(-1)).toBe("");
  });
  it("formatta il raggio", () => {
    expect(formatRadius(800)).toBe("800 m");
    expect(formatRadius(5000)).toBe("5 km");
    expect(formatRadius(2500)).toBe("2,5 km");
  });
  it("etichetta il bearing", () => {
    expect(bearingLabel(0)).toBe("a nord");
    expect(bearingLabel(44)).toBe("a nord-est");
    expect(bearingLabel(180)).toBe("a sud");
    expect(bearingLabel(350)).toBe("a nord");
    expect(bearingLabel(-90)).toBe("a ovest");
  });
  it("ricarica solo oltre 300 m", () => {
    const a = { lat: 46, lng: 11 };
    expect(shouldReload(null, a)).toBe(true);
    expect(shouldReload(a, { lat: 46.001, lng: 11 })).toBe(false); // ~111 m
    expect(shouldReload(a, { lat: 46.004, lng: 11 })).toBe(true); // ~444 m
  });
  it("testo età cache", () => {
    const now = 1_000_000_000;
    expect(cacheAgeText(now - 10_000, now)).toBe("adesso");
    expect(cacheAgeText(now - 60_000, now)).toBe("1 minuto fa");
    expect(cacheAgeText(now - 5 * 60_000, now)).toBe("5 minuti fa");
    expect(cacheAgeText(now - 2 * 3_600_000, now)).toBe("2 ore fa");
    expect(cacheAgeText(now - 3 * 86_400_000, now)).toBe("3 giorni fa");
  });
  it("numero di emergenza", () => {
    expect(primaryEmergencyNumber(null, null).number).toBe("112");
    expect(primaryEmergencyNumber(46.5, 11.35).country).toBe("Italia");
  });
  it("legge la cache solo se valida", () => {
    expect(readHelpCache(null)).toBeNull();
    expect(readHelpCache("{")).toBeNull();
    expect(readHelpCache(JSON.stringify({ savedAt: 1, data: { at: { lat: 1, lng: 1 }, groups: [] } }))).not.toBeNull();
  });
  it("url indicazioni", () => {
    expect(directionsUrl(46.1, 11.2)).toContain("destination=46.1,11.2");
  });
});
