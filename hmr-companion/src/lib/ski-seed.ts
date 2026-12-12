import { simplifyLineString } from "@/lib/line-simplify";
import { SKI_MAX_WAYPOINT_GAP_KM, waypointGapKm } from "@/lib/ski-track";

/** ~12 m in gradi: la traccia ricostruita dalle tappe resta dentro questa distanza dall'originale. */
export const SKI_SEED_EPSILON_DEG = 0.00011;

/**
 * Ricava le tappe di una traccia gia' caricata (quando il salvataggio non le conservava),
 * cosi' un nuovo punto la estende invece di sostituirla. Semplifica con Douglas-Peucker e
 * rispetta il massimo scarto tra tappe consecutive (SKI_MAX_WAYPOINT_GAP_KM).
 */
export function seedWaypointsFromTrack(
  coords: readonly [number, number][] | null | undefined,
  maxGapKm = SKI_MAX_WAYPOINT_GAP_KM,
  epsilonDeg = SKI_SEED_EPSILON_DEG,
): { lng: number; lat: number }[] {
  if (!coords || coords.length < 2) return [];
  const simple = simplifyLineString(coords.map((c) => [c[0], c[1]]), epsilonDeg);
  const out: { lng: number; lat: number }[] = [{ lng: simple[0][0], lat: simple[0][1] }];
  for (let i = 1; i < simple.length; i++) {
    const a = out[out.length - 1];
    const b = { lng: simple[i][0], lat: simple[i][1] };
    const d = waypointGapKm(a, b);
    if (d > maxGapKm) {
      const parts = Math.ceil(d / (maxGapKm * 0.95));
      for (let k = 1; k < parts; k++) {
        const t = k / parts;
        out.push({ lng: a.lng + (b.lng - a.lng) * t, lat: a.lat + (b.lat - a.lat) * t });
      }
    }
    out.push(b);
  }
  return out;
}
