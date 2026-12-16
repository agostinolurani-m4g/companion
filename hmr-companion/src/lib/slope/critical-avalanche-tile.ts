/**
 * Maschera DEM dinamica delle zone valanghive critiche del bollettino EAWS del giorno:
 * incrocia in tempo reale pendenza (>= 30°), esposizione (8 settori cardinali) e fascia di quota
 * con i problemi/gradi del bollettino della micro-regione attiva.
 * Funzioni pure su TypedArray, testabili in Node senza DOM.
 */
import type { RegionBulletin } from "@/lib/avalanche-caaml";
import { aspectDeg, hornGradient, metersPerPixel, slopeDeg } from "@/lib/slope/horn";
import { aspectSectorIndex } from "@/lib/slope/aspect-cliff-tile";

const SECTOR_INDEX: Record<string, number> = {
  N: 0,
  NE: 1,
  E: 2,
  SE: 3,
  S: 4,
  SW: 5,
  W: 6,
  NW: 7,
};

const SECTOR_LABELS_IT = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"] as const;

export const ALL_ASPECTS_MASK = 0xff;
export const TREELINE_ELEVATION_M = 2000;

export type CriticalBandRule = {
  /** Bitmask 8 bit (bit 0 = N .. bit 7 = NW). */
  aspectMask: number;
  minEleM: number | null;
  maxEleM: number | null;
  danger: number;
};

export const CRITICAL_AVALANCHE_LEGEND = [
  { label: "1 problema attivo (30–35°)", color: "#f97316" },
  { label: "Critico ≥35° o grado ≥3", color: "#dc2626" },
  { label: "2+ problemi sovrapposti / ≥40°", color: "#a21caf" },
] as const;

export function aspectMaskFromList(aspects: readonly string[] | null | undefined): number {
  if (!aspects || aspects.length === 0) return ALL_ASPECTS_MASK;
  let mask = 0;
  for (const a of aspects) {
    const idx = SECTOR_INDEX[a.toUpperCase()];
    if (idx != null) mask |= 1 << idx;
  }
  return mask === 0 ? ALL_ASPECTS_MASK : mask;
}

export function aspectLabelsFromMask(mask: number): string[] {
  if ((mask & ALL_ASPECTS_MASK) === ALL_ASPECTS_MASK) return ["Tutte"];
  const out: string[] = [];
  for (let i = 0; i < 8; i++) {
    if (mask & (1 << i)) out.push(SECTOR_LABELS_IT[i]);
  }
  return out;
}

export function parseElevationBoundM(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s === "treeline") return TREELINE_ELEVATION_M;
  const n = Number(s.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** Estrae le fasce critiche (esposizione + quota + grado) da un bollettino regionale EAWS. */
export function extractCriticalRulesFromBulletin(
  b: Pick<RegionBulletin, "maxDanger" | "problems" | "ratings">,
): CriticalBandRule[] {
  const maxD = b.maxDanger ?? 0;
  if (maxD < 1) return [];

  const rules: CriticalBandRule[] = [];
  for (const p of b.problems ?? []) {
    if (p.type === "favourable_situation" || p.type === "no_distinct_avalanche_problem") continue;
    rules.push({
      aspectMask: aspectMaskFromList(p.aspects),
      minEleM: parseElevationBoundM(p.elevation?.lower),
      maxEleM: parseElevationBoundM(p.elevation?.upper),
      danger: maxD,
    });
  }

  if (rules.length === 0) {
    for (const r of b.ratings ?? []) {
      if (r.level == null || r.level < 1) continue;
      if (maxD >= 2 && r.level < 2) continue;
      rules.push({
        aspectMask: aspectMaskFromList(r.aspects),
        minEleM: parseElevationBoundM(r.elevation?.lower),
        maxEleM: parseElevationBoundM(r.elevation?.upper),
        danger: r.level,
      });
    }
  }

  if (rules.length === 0) {
    rules.push({ aspectMask: ALL_ASPECTS_MASK, minEleM: null, maxEleM: null, danger: maxD });
  }
  return rules;
}

/** Serializza compattamente le regole per la query string `hmr-avalanche-crit://z/x/y?r=...`. */
export function encodeCriticalRulesParam(rules: readonly CriticalBandRule[]): string {
  return rules
    .slice(0, 6)
    .map((r) => `${r.aspectMask & 0xff}:${r.minEleM ?? ""}:${r.maxEleM ?? ""}:${r.danger}`)
    .join(",");
}

export function decodeCriticalRulesParam(param: string | null | undefined): CriticalBandRule[] {
  if (!param) return [];
  const out: CriticalBandRule[] = [];
  for (const part of param.split(",")) {
    const [mRaw, loRaw, hiRaw, dRaw] = part.split(":");
    const mask = Number(mRaw);
    const danger = Number(dRaw);
    if (!Number.isFinite(mask) || !Number.isFinite(danger) || danger < 1) continue;
    const minEleM = loRaw ? Number(loRaw) : null;
    const maxEleM = hiRaw ? Number(hiRaw) : null;
    out.push({
      aspectMask: mask & 0xff,
      minEleM: minEleM != null && Number.isFinite(minEleM) ? minEleM : null,
      maxEleM: maxEleM != null && Number.isFinite(maxEleM) ? maxEleM : null,
      danger,
    });
  }
  return out;
}

/** Riepilogo leggibile per la legenda UI (es. ">2200 m · N, NE, E, O, NO"). */
export function summarizeCriticalRules(rules: readonly CriticalBandRule[]): string {
  if (rules.length === 0) return "Nessuna fascia attiva";
  let mask = 0;
  let minEle: number | null = null;
  let anyNoLower = false;
  let maxDanger = 0;
  for (const r of rules) {
    mask |= r.aspectMask;
    maxDanger = Math.max(maxDanger, r.danger);
    if (r.minEleM == null) anyNoLower = true;
    else minEle = minEle == null ? r.minEleM : Math.min(minEle, r.minEleM);
  }
  const eleStr = !anyNoLower && minEle != null ? `>${minEle} m` : "tutte le quote";
  const aspStr = aspectLabelsFromMask(mask).join(", ");
  return `Grado ${maxDanger} · ${eleStr} · ${aspStr} · ≥30°`;
}

/**
 * Renderizza un tile RGBA colorando SOLO i pixel che soddisfano contemporaneamente:
 * - pendenza >= minSlopeDeg (default 30°)
 * - esposizione nel bitmask critico del bollettino
 * - quota nella fascia altimetrica critica del bollettino
 */
export function renderCriticalAvalancheTile(
  win: Float32Array,
  z: number,
  y: number,
  rules: readonly CriticalBandRule[],
  size = 512,
  k = 1,
  minSlopeDeg = 30,
): { rgba: Uint8ClampedArray; any: boolean } {
  const rgba = new Uint8ClampedArray(size * size * 4);
  if (rules.length === 0) return { rgba, any: false };

  const W = size + 2 * k;
  const kW = k * W;
  const n = size * 2 ** z;
  let any = false;

  for (let r = 0; r < size; r++) {
    const py = y * size + r + 0.5;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) * 180) / Math.PI;
    const s = metersPerPixel(lat, z, size) * k;
    const o = (r + k) * W + k;
    for (let c = 0; c < size; c++) {
      const i = o + c;
      const ele = win[i];
      if (!Number.isFinite(ele)) continue;
      const { dzdx, dzdy } = hornGradient(
        win[i - kW - k], win[i - kW], win[i - kW + k],
        win[i - k], win[i + k],
        win[i + kW - k], win[i + kW], win[i + kW + k],
        s,
      );
      const slope = slopeDeg(dzdx, dzdy);
      if (!(slope >= minSlopeDeg)) continue;
      const asp = aspectDeg(dzdx, dzdy);
      if (!Number.isFinite(asp)) continue;
      const bit = 1 << aspectSectorIndex(asp);

      let matchedDanger = 0;
      let matchCount = 0;
      for (let j = 0; j < rules.length; j++) {
        const rule = rules[j];
        if ((rule.aspectMask & bit) === 0) continue;
        if (rule.minEleM != null && ele < rule.minEleM) continue;
        if (rule.maxEleM != null && ele > rule.maxEleM) continue;
        matchCount++;
        if (rule.danger > matchedDanger) matchedDanger = rule.danger;
      }
      if (matchedDanger === 0) continue;

      const p = (r * size + c) * 4;
      if (matchCount >= 2 || slope >= 40 || (matchedDanger >= 4 && slope >= 35)) {
        rgba[p] = 162;
        rgba[p + 1] = 28;
        rgba[p + 2] = 175;
        rgba[p + 3] = 215;
      } else if (slope >= 35 || matchedDanger >= 3) {
        rgba[p] = 220;
        rgba[p + 1] = 38;
        rgba[p + 2] = 38;
        rgba[p + 3] = 195;
      } else {
        rgba[p] = 249;
        rgba[p + 1] = 115;
        rgba[p + 2] = 22;
        rgba[p + 3] = 170;
      }
      any = true;
    }
  }
  return { rgba, any };
}
