import { describe, expect, it } from "vitest";
import {
  brouterProfileForActivity,
  buildBrouterUrl,
  parseBrouterGeoJson,
  parseBrouterWayTags,
} from "../brouter-route";

describe("brouter-route", () => {
  it("selects trekking profile for loaded bikepacking", () => {
    expect(brouterProfileForActivity("bikepacking", true)).toBe("trekking");
    expect(brouterProfileForActivity("mtb", true)).toBe("trekking");
    expect(brouterProfileForActivity("mtb", false)).toBe("mtb");
  });

  it("builds valid BRouter GeoJSON URL", () => {
    const url = buildBrouterUrl([[10.1, 46.2], [10.2, 46.3]], "trekking", "https://brouter.de/brouter");
    expect(url).toContain("https://brouter.de/brouter?");
    expect(url).toContain("profile=trekking");
    expect(url).toContain("format=geojson");
  });

  it("parses OSM way tags for surface, waytype and mtb:scale/sac_scale", () => {
    expect(parseBrouterWayTags("highway=track surface=gravel tracktype=grade2")).toEqual({
      surface: "gravel",
      waytype: "track",
      difficulty: "",
    });
    expect(parseBrouterWayTags("highway=path mtb:scale=3 surface=rock")).toEqual({
      surface: "single",
      waytype: "path",
      difficulty: "S3",
    });
    expect(parseBrouterWayTags("highway=steps")).toEqual({
      surface: "single",
      waytype: "steps",
      difficulty: "",
    });
  });

  it("parses BRouter GeoJSON messages into RouteTech", () => {
    const parsed = parseBrouterGeoJson({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: [
              [10.0, 46.0, 1000],
              [10.01, 46.0, 1050],
              [10.02, 46.0, 1120],
            ],
          },
          properties: {
            messages: [
              ["Longitude", "Latitude", "Elevation", "Distance", "WayTags"],
              ["10010000", "46000000", "1050", "800", "highway=track surface=gravel"],
              ["10020000", "46000000", "1120", "700", "highway=path mtb:scale=2 surface=dirt"],
            ],
          },
        },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.tech.segments).toHaveLength(2);
    expect(parsed!.tech.summary.surface_pct.gravel).toBeGreaterThan(80);
    expect(parsed!.tech.summary.max_difficulty).toBe("S2");
    expect(parsed!.tech.colored_segments.length).toBeGreaterThanOrEqual(1);
  });
});
