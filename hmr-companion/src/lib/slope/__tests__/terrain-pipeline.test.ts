import { describe, expect, it } from "vitest";
import { analyzeTrackHires, summarizeTerrain } from "@/lib/ski-terrain";
import { buildSlopeColoredSegments, steepSectionsOfPoints } from "@/lib/ski-track";
import { demOf, line, plane } from "./helpers";

describe("analyzeTrackHires", () => {
  const dem = demOf(plane(36, 200)); // versante a SSO, 36°
  const pts = analyzeTrackHires(dem, line(110, 300, [-150, 0])); // traversata a mezza costa

  it("punti ogni ~5 m con pendenza del terreno e esposizione", () => {
    expect(pts.length).toBeGreaterThan(55);
    expect((pts[1].km - pts[0].km) * 1000).toBeCloseTo(5, 1);
    for (const p of pts) {
      expect(p.slope!).toBeGreaterThan(35.5);
      expect(p.slope!).toBeLessThan(36.6);
      expect(p.aspect).toBe("S");
    }
  });

  it("alimenta il riepilogo e la classe 35–40", () => {
    const s = summarizeTerrain(pts);
    expect(s.max_slope).toBe(36);
    expect(s.slope_km[2]).toBeGreaterThan(0.25); // classe 35–40°
  });

  it("un unico tratto ripido lungo quanto la traversata, tutto colorato", () => {
    const sec = steepSectionsOfPoints(pts);
    expect(sec).toHaveLength(1);
    expect(sec[0].lengthM).toBeGreaterThan(290);
    expect(sec[0].cls).toBe(35);
    const segs = buildSlopeColoredSegments(pts, "#6fb3ab");
    expect(segs).toHaveLength(1);
    expect(segs[0].color).toBe("#f97316");
  });

  it("pendio dolce: nessun tratto e traccia a colore base", () => {
    const flat = analyzeTrackHires(demOf(plane(15, 0)), line(0, 200));
    expect(steepSectionsOfPoints(flat)).toHaveLength(0);
    const segs = buildSlopeColoredSegments(flat, "#6fb3ab");
    expect(segs).toHaveLength(1);
    expect(segs[0].color).toBe("#6fb3ab");
  });
});
