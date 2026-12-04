import { describe, expect, it } from "vitest";
import {
  buildSosMessage,
  detectCountries,
  emergencyNumbersFor,
  formatFixAge,
  isIosUserAgent,
  isPoorAccuracy,
  osmLink,
  smsUri,
  toDMS,
  toDMSPair,
  toUTM,
  waLink,
} from "@/lib/emergency";

describe("coordinate", () => {
  it("DMS con emisferi", () => {
    expect(toDMS(45.5, "lat")).toBe("45°30′0.0″N");
    expect(toDMS(-9.25, "lng")).toBe("9°15′0.0″W");
    expect(toDMSPair(46.0, 8.0)).toBe("46°0′0.0″N 8°0′0.0″E");
  });

  it("DMS non produce 60 secondi", () => {
    expect(toDMS(45.99999999, "lat")).toBe("46°0′0.0″N");
  });

  it("UTM: riferimento lat 45 lon 9 -> zona 32, E 500000, N ~4982950", () => {
    const u = toUTM(45, 9)!;
    expect(u.zone).toBe(32);
    expect(u.band).toBe("T");
    expect(u.easting).toBe(500000);
    expect(Math.abs(u.northing - 4982950.4)).toBeLessThanOrEqual(1);
  });

  it("UTM: altro riferimento (Monte Bianco)", () => {
    const u = toUTM(45.8326, 6.8652)!;
    expect(u.zone).toBe(32);
    expect(u.easting).toBeGreaterThan(330000);
    expect(u.easting).toBeLessThan(340000);
  });

  it("UTM: emisfero sud e fuori range", () => {
    expect(toUTM(-33.9, 18.4)!.northing).toBeGreaterThan(6_000_000);
    expect(toUTM(89, 0)).toBeNull();
  });
});

describe("tempo e precisione", () => {
  it("età del fix", () => {
    expect(formatFixAge(1000, 13_000)).toBe("aggiornata 12 s fa");
    expect(formatFixAge(0, 2000)).toBe("aggiornata adesso");
    expect(formatFixAge(0, 180_000)).toBe("aggiornata 3 min fa");
  });
  it("soglia 50 m", () => {
    expect(isPoorAccuracy(50)).toBe(false);
    expect(isPoorAccuracy(51)).toBe(true);
    expect(isPoorAccuracy(null)).toBe(false);
  });
});

describe("messaggio e link", () => {
  const fix = { lat: 46.5, lng: 11.35, alt: 2410.4, acc: 8.2, ts: Date.UTC(2026, 6, 1, 10, 30) };
  it("messaggio SOS completo", () => {
    const m = buildSosMessage(fix, "gamba rotta");
    expect(m.startsWith("SOS – ho bisogno di aiuto")).toBe(true);
    expect(m).toContain("46.50000, 11.35000");
    expect(m).toContain("46°30′0.0″N");
    expect(m).toContain("quota 2410 m");
    expect(m).toContain("precisione ±8 m");
    expect(m).toContain("gamba rotta");
    expect(m).toContain(osmLink(46.5, 11.35));
  });
  it("URI SMS iOS e Android", () => {
    expect(smsUri(["+39 333 111 2222", "0471 123456"], "a b", "ios")).toBe("sms:+393331112222,0471123456&body=a%20b");
    expect(smsUri(["+393331112222"], "SOS\nx", "android")).toBe("sms:+393331112222?body=SOS%0Ax");
  });
  it("riconosce iOS", () => {
    expect(isIosUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe(true);
    expect(isIosUserAgent("Mozilla/5.0 (Linux; Android 14)")).toBe(false);
  });
  it("wa.me", () => {
    expect(waLink("+39 333 111 2222", "ciao")).toBe("https://wa.me/393331112222?text=ciao");
    expect(waLink("3331112222", "x")).toBe("https://wa.me/393331112222?text=x");
    expect(waLink("0041791234567", "x")).toBe("https://wa.me/41791234567?text=x");
    expect(waLink("abc", "x")).toBeNull();
  });
});

describe("paese e numeri utili", () => {
  it("Dolomiti: Italia", () => {
    const m = detectCountries(46.41, 11.84);
    expect(m.primary).toBe("IT");
    expect(m.nearBorder).toBe(false);
  });
  it("Zermatt: Svizzera con 144 e 1414", () => {
    const r = emergencyNumbersFor(46.02, 7.75);
    expect(r.match.primary).toBe("CH");
    const nums = r.groups.find((g) => g.code === "CH")!.numbers.map((n) => n.number);
    expect(nums).toEqual(expect.arrayContaining(["144", "1414", "112"]));
  });
  it("Innsbruck: Austria con 140", () => {
    const r = emergencyNumbersFor(47.27, 11.4);
    expect(r.match.primary).toBe("AT");
    expect(r.groups[0].numbers.map((n) => n.number)).toContain("140");
  });
  it("Chamonix: Francia; Lubiana: Slovenia; Monaco: Germania", () => {
    expect(detectCountries(45.92, 6.87).primary).toBe("FR");
    expect(detectCountries(46.05, 14.5).primary).toBe("SI");
    expect(detectCountries(48.14, 11.58).primary).toBe("DE");
  });
  it("vicino al confine mostra più paesi", () => {
    // Passo del Brennero (IT/AT)
    const r = emergencyNumbersFor(47.0, 11.5);
    expect(r.match.nearBorder).toBe(true);
    expect(r.groups.length).toBeGreaterThanOrEqual(2);
    expect(r.note).toMatch(/Svizzera/);
  });
  it("fuori copertura: solo 112", () => {
    const r = emergencyNumbersFor(40.4, -3.7);
    expect(r.match.primary).toBeNull();
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0].numbers.map((n) => n.number)).toEqual(["112"]);
  });
});
