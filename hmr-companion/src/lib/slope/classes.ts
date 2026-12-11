/**
 * Classi di pendenza del terreno (gradi), condivise da overlay mappa, traccia,
 * profilo e legenda. Soglie come le carte valanghive (swisstopo, CalTopo, Skitourenguru):
 * 30° = soglia di distacco dei lastroni, 35°/40° = aumento marcato della probabilità.
 */
export const SLOPE_BREAKS = [30, 35, 40, 45] as const;
export type SlopeBreak = (typeof SLOPE_BREAKS)[number];

export type SlopeClass = { min: number; label: string; color: string };

/** Indice 0 = sotto 30° (nessun colore), 1..4 = classi ≥ 30/35/40/45. */
export const SLOPE_COLOR_CLASSES: SlopeClass[] = [
  { min: 0, label: "< 30°", color: "#94a3b8" },
  { min: 30, label: "30–35°", color: "#facc15" },
  { min: 35, label: "35–40°", color: "#f97316" },
  { min: 40, label: "40–45°", color: "#dc2626" },
  { min: 45, label: "> 45°", color: "#7e22ce" },
];

/** Indice di classe (0..4) per una pendenza in gradi. */
export function slopeClassIndex(slope: number | null | undefined): number {
  if (slope == null || !Number.isFinite(slope)) return 0;
  let k = 0;
  for (let i = 0; i < SLOPE_BREAKS.length; i++) if (slope >= SLOPE_BREAKS[i]) k = i + 1;
  return k;
}

/** Soglia (30/35/40/45) più alta raggiunta, o null sotto i 30°. */
export function slopeBreakOf(slope: number): SlopeBreak | null {
  const k = slopeClassIndex(slope);
  return k === 0 ? null : SLOPE_BREAKS[k - 1];
}

/** Colore RGB (0-255) delle classi per il rendering raster; alpha 0 sotto 30°. */
export const SLOPE_RGBA: Array<[number, number, number, number]> = [
  [0, 0, 0, 0],
  [250, 204, 21, 255],
  [249, 115, 22, 255],
  [220, 38, 38, 255],
  [126, 34, 206, 255],
];
