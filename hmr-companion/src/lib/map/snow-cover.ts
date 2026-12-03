/**
 * Neve sul terreno 3D: funzioni pure (quota neve, copertura per pixel, ombreggiatura).
 * Usate dal worker che genera le tile `hmrsnow://` e dall'hook `useSnowCover`.
 */

/** Quota neve in modalita "inverno pieno". */
export const WINTER_SNOWLINE_M = 700;
/** Passo di quantizzazione della quota (m) per le chiavi di cache delle tile. */
export const SNOWLINE_STEP_M = 50;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function quantizeSnowline(m: number): number {
  return Math.round(m / SNOWLINE_STEP_M) * SNOWLINE_STEP_M;
}

/**
 * Quota neve dalla griglia del modello: soglia di quota che separa meglio le celle con neve
 * (>= 5 cm) da quelle senza (minimo errore di classificazione, robusto a outlier).
 * null se i dati sono insufficienti.
 */
export function estimateSnowline(
  cells: { elevM: number; depthCm: number | null }[],
  thresholdCm = 5,
): number | null {
  const pts = cells
    .filter((c) => Number.isFinite(c.elevM) && c.depthCm != null && Number.isFinite(c.depthCm))
    .map((c) => ({ e: c.elevM, s: (c.depthCm as number) >= thresholdCm }))
    .sort((a, b) => a.e - b.e);
  if (pts.length < 6) return null;
  const totalSnow = pts.filter((p) => p.s).length;
  if (totalSnow === 0) return Math.round(pts[pts.length - 1].e + 100);
  if (totalSnow === pts.length) return Math.round(pts[0].e - 50);
  // errori(i) = celle con neve sotto la soglia + celle senza neve sopra la soglia.
  let snowBelow = 0;
  let bareBelow = 0;
  let best = Infinity;
  let bestSum = 0;
  let bestN = 0;
  for (let i = 0; i <= pts.length; i++) {
    const err = snowBelow + (pts.length - i - (totalSnow - snowBelow));
    const thr = i === 0 ? pts[0].e - 50 : i === pts.length ? pts[i - 1].e + 50 : (pts[i - 1].e + pts[i].e) / 2;
    if (err < best - 1e-9) {
      best = err;
      bestSum = thr;
      bestN = 1;
    } else if (Math.abs(err - best) < 1e-9) {
      bestSum += thr; // pareggio: media dei minimi
      bestN++;
    }
    if (i < pts.length) {
      if (pts[i].s) snowBelow++;
      else bareBelow++;
    }
  }
  void bareBelow;
  return Math.round(bestSum / bestN);
}

/** Quota neve climatologica (Alpi/Europa) per data e latitudine: fallback senza modello. */
export function seasonalSnowline(date: Date, lat: number): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = (date.getTime() - start) / 86400000;
  // Punti (giorno dell'anno, quota m) per ~46 N; interpolazione lineare ciclica.
  const pts: [number, number][] = [
    [0, 1100],
    [30, 1000],
    [60, 1200],
    [100, 1700],
    [135, 2100],
    [170, 2700],
    [215, 3200],
    [250, 2900],
    [290, 2200],
    [320, 1500],
    [345, 1150],
    [366, 1100],
  ];
  let base = pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (doy <= pts[i][0]) {
      const [d0, v0] = pts[i - 1];
      const [d1, v1] = pts[i];
      base = v0 + ((v1 - v0) * (doy - d0)) / (d1 - d0);
      break;
    }
  }
  // Circa -100 m ogni grado verso nord, + verso sud (limitato).
  return Math.round(base + clamp(46 - lat, -8, 8) * 100);
}

export type SnowAlphaInput = {
  elevM: number;
  /** Pendenza in gradi (0 = piano). */
  slopeDeg: number;
  /** Direzione di discesa del versante in gradi bussola (0 = esposto a nord). */
  aspectDeg: number;
  /** >0 convesso (cresta), <0 concavo (canale), circa -1..1. */
  curvature: number;
  /** Rumore (-1..1) in coordinate mondo. */
  noise: number;
  snowlineM: number;
};

/** Spostamento della quota neve per esposizione: nord piu in basso, sud piu in alto. */
export function aspectSnowlineOffset(aspectDeg: number): number {
  const c = Math.cos((aspectDeg * Math.PI) / 180); // 1 = nord, -1 = sud
  return c > 0 ? -175 * c : 250 * -c;
}

/** Copertura nevosa 0..1 (0 = roccia/terra a vista). */
export function snowAlpha(i: SnowAlphaInput): number {
  return snowAlphaRaw(i.elevM, i.slopeDeg, i.aspectDeg, i.curvature, i.noise, i.snowlineM);
}

/** Come snowAlpha ma senza oggetto di input (niente allocazioni nel loop per pixel). */
export function snowAlphaRaw(
  elevM: number,
  slopeDeg: number,
  aspectDeg: number,
  curvature: number,
  noise: number,
  snowlineM: number,
): number {
  const eff = snowlineM + aspectSnowlineOffset(aspectDeg) + noise * 110;
  const cover = smoothstep(-70, 130, elevM - eff);
  if (cover <= 0) return 0;
  // Oltre ~48-55 gradi la neve non si accumula; piu in quota resiste un po' di piu.
  const above = clamp((elevM - eff) / 600, 0, 1);
  const limit = 47 + above * 6 + noise * 4;
  const steep = smoothstep(limit - 6, limit + 6, slopeDeg);
  // Creste convesse spazzate dal vento.
  const scour = smoothstep(0.25, 0.9, curvature + noise * 0.15) * 0.65;
  // Canali e conche trattengono la neve.
  const trap = smoothstep(0.1, 0.8, -curvature) * 0.15;
  return clamp(cover * (1 - steep * 0.95) * (1 - scour) + trap * cover * (1 - steep), 0, 1);
}

const SUN_AZ = (315 * Math.PI) / 180;
const SUN_ALT = (40 * Math.PI) / 180;
const SUN = [
  Math.cos(SUN_ALT) * Math.sin(SUN_AZ),
  Math.cos(SUN_ALT) * Math.cos(SUN_AZ),
  Math.sin(SUN_ALT),
] as const;

/** Illuminazione 0..1 (sole da NW, altezza 40): 0 = ombra piena, 1 = pieno sole. */
export function snowShade(slopeDeg: number, aspectDeg: number): number {
  const s = (slopeDeg * Math.PI) / 180;
  const a = (aspectDeg * Math.PI) / 180;
  const nx = Math.sin(s) * Math.sin(a);
  const ny = Math.sin(s) * Math.cos(a);
  const nz = Math.cos(s);
  const inc = nx * SUN[0] + ny * SUN[1] + nz * SUN[2]; // piano = sin(40) ~ 0.64
  return clamp(0.5 + (inc - Math.sin(SUN_ALT)) * 1.35, 0, 1);
}

export type RGB = readonly [number, number, number];
const PALETTE = {
  // Chiaro: neve candida al sole, ombre fredde azzurre (come in foto), non grigie.
  light: { lit: [255, 255, 255] as RGB, shade: [150, 172, 210] as RGB },
  dark: { lit: [158, 170, 194] as RGB, shade: [62, 76, 108] as RGB },
};

const mix3 = (a: RGB, b: RGB, t: number): [number, number, number] => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

/** Scrive in `out` (3 elementi) il colore neve, senza allocare. Identico a snowColorFor. */
export function snowColorInto(shade: number, dark: boolean, out: number[] | Float64Array): void {
  const p = dark ? PALETTE.dark : PALETTE.light;
  const t = clamp(shade, 0, 1);
  out[0] = Math.round(p.shade[0] + (p.lit[0] - p.shade[0]) * t);
  out[1] = Math.round(p.shade[1] + (p.lit[1] - p.shade[1]) * t);
  out[2] = Math.round(p.shade[2] + (p.lit[2] - p.shade[2]) * t);
}

/** Colore della neve in base all'illuminazione. */
export function snowColorFor(shade: number, dark: boolean): [number, number, number] {
  const p = dark ? PALETTE.dark : PALETTE.light;
  return mix3(p.shade, p.lit, clamp(shade, 0, 1));
}

export type RockAlphaInput = {
  elevM: number;
  slopeDeg: number;
  noise: number;
  /** Copertura nevosa gia calcolata nel pixel (la roccia sta sotto la neve). */
  snow: number;
};

/** Quota neve "infinita": usata per renderizzare solo la roccia (neve spenta). */
export const NO_SNOW_LINE_M = 9000;

/**
 * Roccia a vista 0..1: pareti ripide (oltre ~38-50 gradi) in montagna, dove la carta mostra
 * solo un beige chiaro. In inverno e la roccia che spunta dalla neve; d'estate le pareti.
 * Sotto ~900 m i pendii ripidi sono quasi sempre boscati: niente roccia.
 * Sui pendii moderati (< 38 gradi) non disegna nulla: prati e bosco restano i colori della carta.
 */
export function rockAlpha(i: RockAlphaInput): number {
  return rockAlphaRaw(i.elevM, i.slopeDeg, i.noise, i.snow);
}

/** Come rockAlpha ma senza oggetto di input. */
export function rockAlphaRaw(elevM: number, slopeDeg: number, noise: number, snow: number): number {
  const steep = smoothstep(38 + noise * 3, 49 + noise * 3, slopeDeg);
  if (steep <= 0) return 0;
  const alpine = smoothstep(800, 1400, elevM);
  return clamp(steep * alpine * (1 - snow) * 0.92, 0, 0.92);
}

const ROCK = {
  light: { lit: [176, 166, 152] as RGB, shade: [86, 80, 80] as RGB },
  dark: { lit: [104, 102, 104] as RGB, shade: [30, 32, 38] as RGB },
};

/**
 * Illuminazione della roccia vista dall'alto: contrasto piu netto tra facce a NW (in luce) e a SE (in ombra),
 * spigoli (curvatura > 0 = cresta) piu chiari, canali piu scuri, grana fine in coordinate mondo.
 * `grain` e `curv` in -1..1.
 */
export function rockContrast(shade: number, curv: number, grain: number): number {
  return clamp(0.5 + (shade - 0.5) * 1.3 + curv * 0.14 + grain * 0.08, 0, 1);
}

/** Colore della roccia (grigio caldo, piu scuro in ombra); `shade` gia passato da rockContrast. */
export function rockColorFor(shade: number, dark: boolean, noise = 0): [number, number, number] {
  const p = dark ? ROCK.dark : ROCK.light;
  const c = mix3(p.shade, p.lit, clamp(shade, 0, 1));
  const j = Math.round(noise * 6);
  return [clamp(c[0] + j, 0, 255), clamp(c[1] + j, 0, 255), clamp(c[2] + j, 0, 255)];
}

/** Scrive in `out` il colore roccia, senza allocare. Identico a rockColorFor. */
export function rockColorInto(shade: number, dark: boolean, noise: number, out: number[] | Float64Array): void {
  const p = dark ? ROCK.dark : ROCK.light;
  const t = clamp(shade, 0, 1);
  const j = Math.round(noise * 6);
  out[0] = clamp(Math.round(p.shade[0] + (p.lit[0] - p.shade[0]) * t) + j, 0, 255);
  out[1] = clamp(Math.round(p.shade[1] + (p.lit[1] - p.shade[1]) * t) + j, 0, 255);
  out[2] = clamp(Math.round(p.shade[2] + (p.lit[2] - p.shade[2]) * t) + j, 0, 255);
}

/** Composizione neve sopra roccia: colore e alpha finali del pixel. */
export function compositeSnowRock(
  snowRgb: readonly number[],
  snowA: number,
  rockRgb: readonly number[],
  rockA: number,
): { rgb: [number, number, number]; a: number } {
  const a = snowA + rockA * (1 - snowA);
  if (a <= 0) return { rgb: [0, 0, 0], a: 0 };
  const w = snowA / a;
  return {
    rgb: [
      Math.round(snowRgb[0] * w + rockRgb[0] * (1 - w)),
      Math.round(snowRgb[1] * w + rockRgb[1] * (1 - w)),
      Math.round(snowRgb[2] * w + rockRgb[2] * (1 - w)),
    ],
    a,
  };
}

/** Come compositeSnowRock: scrive l'rgb in `out` e ritorna l'alpha (0..1), senza allocare. */
export function compositeInto(
  snowRgb: ArrayLike<number>,
  snowA: number,
  rockRgb: ArrayLike<number>,
  rockA: number,
  out: number[] | Float64Array,
): number {
  const a = snowA + rockA * (1 - snowA);
  if (a <= 0) {
    out[0] = out[1] = out[2] = 0;
    return 0;
  }
  const w = snowA / a;
  out[0] = Math.round(snowRgb[0] * w + rockRgb[0] * (1 - w));
  out[1] = Math.round(snowRgb[1] * w + rockRgb[1] * (1 - w));
  out[2] = Math.round(snowRgb[2] * w + rockRgb[2] * (1 - w));
  return a;
}
