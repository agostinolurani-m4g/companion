import { describe, expect, it } from "vitest";
import { dedupePlaces, formatDistance, parseCoordinates, placeDetail, placeTitle } from "@/lib/place-search";

describe("parseCoordinates", () => {
  it("legge lat, lng in vari formati", () => {
    expect(parseCoordinates("46.32, 9.40")).toEqual({ lat: 46.32, lng: 9.4 });
    expect(parseCoordinates("46.32 9.40")).toEqual({ lat: 46.32, lng: 9.4 });
    expect(parseCoordinates("46,32; 9,40")).toEqual({ lat: 46.32, lng: 9.4 });
    expect(parseCoordinates("N46.32 E9.40")).toEqual({ lat: 46.32, lng: 9.4 });
    expect(parseCoordinates("-33.9, 18.4")).toEqual({ lat: -33.9, lng: 18.4 });
  });
  it("ignora testo e numeri fuori scala", () => {
    expect(parseCoordinates("Piz Bernina")).toBeNull();
    expect(parseCoordinates("3451")).toBeNull();
    expect(parseCoordinates("200, 300")).toBeNull();
  });
});

describe("etichette", () => {
  it("titolo e dettaglio da archivio locale e geocoder", () => {
    const local = { lat: 46.4, lng: 9.9, display_name: "Capanna Boval · Rifugio", type: "outdoor", category: "x" };
    expect(placeTitle(local)).toBe("Capanna Boval");
    expect(placeDetail(local)).toBe("Rifugio");
    const remote = { lat: 46.38, lng: 9.9, display_name: "Piz Bernina, Pontresina, Maloja, Grigioni, 7504, Svizzera", type: "peak", category: "natural" };
    expect(placeTitle(remote)).toBe("Piz Bernina");
    expect(placeDetail(remote)).toBe("Vetta · Pontresina, Maloja, Svizzera");
  });
  it("distanze leggibili", () => {
    expect(formatDistance(0.42)).toBe("400 m");
    expect(formatDistance(3.26)).toBe("3,3 km");
    expect(formatDistance(42.7)).toBe("43 km");
  });
});

describe("dedupePlaces", () => {
  it("unisce lo stesso posto da due fonti e tiene gli omonimi lontani", () => {
    const a = { lat: 46.3822, lng: 9.9081, display_name: "Piz Bernina · Vetta", type: "outdoor", category: "1" };
    const b = { lat: 46.3824, lng: 9.9083, display_name: "Piz Bernina, Pontresina, Svizzera", type: "peak", category: "natural" };
    const c = { lat: 45.9, lng: 7.6, display_name: "Piz Bernina, Altrove", type: "peak", category: "natural" };
    expect(dedupePlaces([a, b, c])).toEqual([a, c]);
  });
});
