import type { TrackPickerItem } from "@/components/TrackPicker";
import { listTracks } from "@/lib/db";

/** Tracce caricate, senza geometria: solo ciò che serve all'elenco. */
export function listTrackPickerItems(): TrackPickerItem[] {
  return listTracks().map((t) => ({
    id: t.id,
    name: t.name,
    length_km: t.length_km,
    elev_gain_m: t.elev_gain_m,
    elev_loss_m: t.elev_loss_m,
    point_count: t.point_count,
    created_at: t.created_at,
  }));
}
