import { describe, expect, it } from "vitest";
import { parseTripPrefill, tripPlanHref } from "@/lib/safety/trip-plan";

describe("piano di uscita precompilato da una gita", () => {
  it("andata e ritorno del link", () => {
    const href = tripPlanHref({
      itinerary: "Via Valtellina & Bernina",
      sport: "Escursionismo",
      routeId: "r-1",
      departAt: Date.parse("2027-07-10T05:30:00Z"),
      returnAt: Date.parse("2027-07-13T19:13:00Z"),
    });
    expect(href.startsWith("/v2/sicurezza?")).toBe(true);
    expect(href.endsWith("#piano-uscita")).toBe(true);
    const pre = parseTripPrefill(href.slice(href.indexOf("?"), href.indexOf("#")));
    expect(pre).toEqual({
      itinerary: "Via Valtellina & Bernina",
      sport: "Escursionismo",
      routeId: "r-1",
      departAt: Date.parse("2027-07-10T05:30:00Z"),
      returnAt: Date.parse("2027-07-13T19:13:00Z"),
    });
  });

  it("senza orari resta valido", () => {
    const href = tripPlanHref({ itinerary: "Giro corto" });
    const pre = parseTripPrefill(href.slice(href.indexOf("?"), href.indexOf("#")));
    expect(pre?.itinerary).toBe("Giro corto");
    expect(pre?.departAt).toBeNull();
    expect(pre?.returnAt).toBeNull();
  });

  it("ignora link che non sono un piano o con valori non validi", () => {
    expect(parseTripPrefill("?tab=contatti")).toBeNull();
    expect(parseTripPrefill("?piano=1")).toBeNull();
    const pre = parseTripPrefill("?piano=1&itinerary=X&depart=abc&return=12");
    expect(pre?.departAt).toBeNull();
    expect(pre?.returnAt).toBeNull();
  });

  it("taglia l'itinerario troppo lungo", () => {
    const pre = parseTripPrefill(`?piano=1&itinerary=${"a".repeat(500)}`);
    expect(pre?.itinerary.length).toBe(300);
  });
});
