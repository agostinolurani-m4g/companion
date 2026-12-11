import type { PlannedStop, SupplyCategory, SupplyGap } from "@/lib/supply-types";

/** Righe massime mostrate in linea nel pannello (il resto sta nel popup con filtri e ricerca). */
export const SUPPLY_INLINE_MAX = 40;
/** Larghezza della fascia in km: dentro ogni fascia si tiene al massimo un punto per categoria. */
export const SUPPLY_BAND_KM = 10;

function inGap(km: number, gaps: readonly SupplyGap[]): boolean {
  return gaps.some((g) => km >= g.fromKm && km <= g.toKm);
}

/** Meglio prima: sul percorso, poi meno deviazione, poi con orari noti. */
function rank(s: PlannedStop): number {
  return (s.onRoute ? 0 : 1_000_000) + s.candidate.offRouteM + (s.open.state === "unknown" ? 50 : 0);
}

/**
 * Sottoinsieme "utile" da mostrare in linea: per ogni fascia di ~10 km un punto per categoria
 * (il migliore), poi, se ancora troppi, prima quelli dentro i tratti scoperti e quelli sul percorso.
 * Restituisce al massimo `max` righe in ordine di km. Non muta l'input.
 */
export function pickInlineStops(
  stops: readonly PlannedStop[],
  gaps: readonly SupplyGap[],
  opts: { max?: number; bandKm?: number } = {},
): PlannedStop[] {
  const max = opts.max ?? SUPPLY_INLINE_MAX;
  const band = opts.bandKm ?? SUPPLY_BAND_KM;
  const best = new Map<string, PlannedStop>();
  for (const s of stops) {
    const key = `${Math.floor(s.candidate.alongKm / band)}:${s.candidate.category}`;
    const cur = best.get(key);
    if (!cur || rank(s) < rank(cur)) best.set(key, s);
  }
  let picked = [...best.values()];
  if (picked.length > max) {
    picked = picked
      .map((s) => ({ s, k: (inGap(s.candidate.alongKm, gaps) ? 0 : 2_000_000) + rank(s) }))
      .sort((a, b) => a.k - b.k)
      .slice(0, max)
      .map((x) => x.s);
  }
  return picked.sort((a, b) => a.candidate.alongKm - b.candidate.alongKm);
}

/** Filtro per il popup completo: categorie, deviazioni, testo libero (nome o tipo). */
export function filterSupplyStops(
  stops: readonly PlannedStop[],
  f: { cats: ReadonlySet<SupplyCategory>; detours: boolean; query: string },
): PlannedStop[] {
  const q = f.query.trim().toLowerCase();
  return stops.filter((s) => {
    if (!f.cats.has(s.candidate.category)) return false;
    if (!f.detours && !s.onRoute) return false;
    if (!q) return true;
    return `${s.candidate.name ?? ""} ${s.candidate.kindLabel}`.toLowerCase().includes(q);
  });
}
