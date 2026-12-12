/**
 * Roadbook: righe della tabella per tappa e quota del profilo, pure e testabili.
 */
import type { ProfilePoint } from "@/lib/multiday";
import type { PlannedStop, SupplyPlan } from "@/lib/supply-types";

export type RoadbookRow = {
  id: string;
  km: number;
  /** "14:20" oppure "—". */
  time: string;
  name: string;
  typeLabel: string;
  category: PlannedStop["candidate"]["category"];
  /** Stato all'arrivo ("Aperto · chiude alle 19:30", "Orari sconosciuti"). */
  open: string;
  /** Note brevi: deviazione, telefono, avvertenza acqua, piano B. */
  note: string;
  planB: boolean;
};

/** Ora (HH:MM) da `etaLabel` tipo "sab 14 dic, 14:20"; ripiega sull'ISO. */
export function etaTime(stop: Pick<PlannedStop, "etaLabel" | "eta">): string {
  const m = /(\d{1,2}:\d{2})\s*$/.exec(stop.etaLabel ?? "");
  if (m) return m[1];
  const iso = /T(\d{2}:\d{2})/.exec(stop.eta ?? "");
  return iso ? iso[1] : "—";
}

function rowOf(p: PlannedStop, planB: boolean): RoadbookRow {
  const c = p.candidate;
  const notes: string[] = [];
  if (!p.onRoute) notes.push(`deviazione ${(Math.max(c.offRouteM, 0) / 1000).toFixed(1)} km`);
  if (planB) notes.push("piano B");
  if (c.waterCaveat) notes.push(c.waterCaveat);
  if (c.seasonal) notes.push("stagionale");
  if (c.phone) notes.push(`tel. ${c.phone}`);
  const open = p.open.state === "unknown" ? "orari sconosciuti" : p.open.label;
  return {
    id: c.id,
    km: c.alongKm,
    time: etaTime(p),
    name: c.name?.trim() || c.kindLabel,
    typeLabel: c.kindLabel,
    category: c.category,
    open,
    note: notes.join(" · "),
    planB,
  };
}

/** Righe d'una tappa: punti sul percorso + alternative piano B dei tratti scoperti. */
export function stageRows(plan: SupplyPlan | null, day: number, fromKm: number, toKm: number): RoadbookRow[] {
  if (!plan) return [];
  const planBIds = new Set<string>();
  for (const g of plan.gaps) {
    if (g.toKm < fromKm - 0.01 || g.fromKm > toKm + 0.01) continue;
    for (const b of g.planB) planBIds.add(b.candidate.id);
  }
  const seen = new Set<string>();
  const rows: RoadbookRow[] = [];
  for (const s of plan.stops) {
    const c = s.candidate;
    if (c.category === "bailout") continue;
    if (s.day !== day) continue;
    const pb = planBIds.has(c.id);
    if (!s.onRoute && !pb) continue;
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    rows.push(rowOf(s, !s.onRoute && pb));
  }
  return rows.sort((a, b) => a.km - b.km);
}

/** Quota interpolata al km richiesto. */
export function eleAtKm(profile: readonly ProfilePoint[], km: number): number | null {
  if (profile.length === 0) return null;
  let lo = 0;
  let hi = profile.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (profile[mid][3] < km) lo = mid + 1;
    else hi = mid;
  }
  return profile[lo][2];
}

/** Riduce il profilo a ~max punti per il disegno SVG. */
export function downsampleProfile(profile: readonly ProfilePoint[], max = 500): ProfilePoint[] {
  if (profile.length <= max) return [...profile];
  const step = (profile.length - 1) / (max - 1);
  const out: ProfilePoint[] = [];
  for (let i = 0; i < max; i++) out.push(profile[Math.min(profile.length - 1, Math.round(i * step))]);
  return out;
}
