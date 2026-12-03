import { describe, expect, it } from "vitest";
import { parseOdhWebcams } from "../webcams/providers/odh";
import { parseWindyWebcams } from "../webcams/providers/windy";
import { fmtWebcamAge, haversineKm } from "../webcams/types";

describe("parseWindyWebcams", () => {
  const json = {
    total: 3,
    webcams: [
      {
        webcamId: 1358084658,
        status: "active",
        title: "Cervinia - Plateau Rosa",
        lastUpdatedOn: "2026-12-03T10:00:00.000Z",
        images: { current: { icon: "https://imgproxy.windy.com/a/icon.jpg?token=x", thumbnail: "https://imgproxy.windy.com/a/thumb.jpg?token=x", preview: "https://imgproxy.windy.com/a/prev.jpg?token=x" } },
        location: { city: "Valtournenche", latitude: 45.93, longitude: 7.63 },
        urls: { detail: "https://www.windy.com/webcams/1358084658" },
        player: { day: "https://webcams.windy.com/webcams/public/embed/player/1358084658/day" },
      },
      { webcamId: 2, status: "inactive", title: "x", images: { current: {} }, location: { latitude: 1, longitude: 1 }, urls: { detail: "u" } },
      { webcamId: 3, status: "active", title: "senza immagine", images: { current: {} }, location: { latitude: 1, longitude: 1 }, urls: { detail: "https://w" } },
    ],
  };
  it("preferisce preview, scarta inattive e senza immagine", () => {
    const r = parseWindyWebcams(json);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: "windy:1358084658", provider: "windy", lat: 45.93, preview_url: expect.stringContaining("prev.jpg") });
    expect(r[0].attribution).toBe("Webcams provided by windy.com");
    expect(r[0].page_url).toBe("https://www.windy.com/webcams/1358084658");
  });
  it("gestisce input non valido", () => {
    expect(parseWindyWebcams(null)).toEqual([]);
    expect(parseWindyWebcams({})).toEqual([]);
  });
});

describe("parseOdhWebcams", () => {
  const json = {
    Items: [
      {
        Id: "FERATEL_X_6179",
        Shortname: "Piazza Centrale - Livigno",
        Active: true,
        Webcamurl: "http://webtv.feratel.com/webtv/?design=v5&cam=6179",
        GpsInfo: [{ Latitude: 46.538545, Longitude: 10.135904, Altitude: 1825 }],
        ImageGallery: [{ ImageUrl: "http://wtvthmb.feratel.com/thumbnails/6179.jpeg?t=38" }],
        LicenseInfo: { License: "CC0", ClosedData: false },
      },
      { Id: "B", Shortname: "chiusa", Active: true, Webcamurl: "http://x", GpsInfo: [{ Latitude: 1, Longitude: 1 }], ImageGallery: [{ ImageUrl: "http://i" }], LicenseInfo: { License: "CC0", ClosedData: true } },
      { Id: "C", Shortname: "senza gps", Active: true, Webcamurl: "http://x", GpsInfo: [{ Latitude: null, Longitude: null }], ImageGallery: [{ ImageUrl: "http://i" }], LicenseInfo: { License: "CC0", ClosedData: false } },
      { Id: "D", Shortname: "licenza ignota", Active: true, Webcamurl: "http://x", GpsInfo: [{ Latitude: 1, Longitude: 1 }], ImageGallery: [{ ImageUrl: "http://i" }], LicenseInfo: { License: "Proprietary", ClosedData: false } },
    ],
  };
  it("tiene solo licenze aperte con coordinate e forza https", () => {
    const r = parseOdhWebcams(json);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: "odh:FERATEL_X_6179", elevation_m: 1825, updated_at: null });
    expect(r[0].preview_url.startsWith("https://")).toBe(true);
    expect(r[0].page_url.startsWith("https://")).toBe(true);
  });
});

describe("util", () => {
  it("haversine ~ distanza nota", () => {
    expect(haversineKm(46.54, 10.13, 46.54, 10.13)).toBe(0);
    expect(haversineKm(45.93, 7.63, 46.93, 7.63)).toBeCloseTo(111.2, 0);
  });
  it("fmtWebcamAge", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(fmtWebcamAge("2026-12-03T11:48:00Z", now)).toBe("aggiornata 12 min fa");
    expect(fmtWebcamAge(null, now)).toBe("");
  });
});
