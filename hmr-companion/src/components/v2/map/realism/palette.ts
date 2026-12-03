/**
 * Palette stagionale per alberi / arbusti / rocce 3D (RGB 0..1) + coperture fogliari.
 * Indici palette = specie shader: 0 abete, 1 larice, 2 pino, 3 latifoglia, 4 arbusto, 5 roccia, 6 tronco.
 */
export type SeasonState = {
  /** Copertura fogliare latifoglie (0 spoglie, 1 piene). */
  broadLeaf: number;
  /** Copertura aghi del larice (0 spoglio, 1 pieno). */
  larchLeaf: number;
  /** Palette 7 x RGB. */
  palette: Float32Array;
  /** Stagione 0 inverno, 1 primavera, 2 estate, 3 autunno. */
  season: 0 | 1 | 2 | 3;
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mix3(a: number[], b: number[], t: number): number[] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function hex(h: number): number[] {
  return [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
}

/** Giorno dell'anno frazionario -> stagione (emisfero sud: sfasato di 6 mesi). */
export function seasonFor(date: Date, latDeg: number): SeasonState {
  const month = date.getUTCMonth() + (date.getUTCDate() - 1) / 31; // 0..12
  const m = latDeg < 0 ? (month + 6) % 12 : month;

  let broadLeaf: number;
  let larchLeaf: number;
  let season: 0 | 1 | 2 | 3;
  let broadCol: number[];
  let larchCol: number[];
  const springGreen = hex(0x7aa35a);
  const summerBroad = hex(0x4c7a38);
  const autumnBroad = hex(0xb07a2c);
  const winterBare = hex(0x6b5d50);
  const larchSummer = hex(0x6a8f3f);
  const larchGold = hex(0xd29a2e);
  const larchBare = hex(0x8a7455);

  if (m < 2.5 || m >= 11) {
    // dic-feb: inverno
    broadLeaf = 0.0;
    larchLeaf = 0.0;
    season = 0;
    broadCol = winterBare;
    larchCol = larchBare;
    if (m >= 11) {
      // fine novembre/dicembre: ancora in transizione dal marrone d'autunno
      broadCol = winterBare;
    }
  } else if (m < 4.5) {
    // meta' marzo - meta' maggio: germogli
    const t = (m - 2.5) / 2;
    broadLeaf = t;
    larchLeaf = Math.min(1, t * 1.1);
    season = 1;
    broadCol = mix3(winterBare, springGreen, Math.min(1, t * 1.4));
    larchCol = mix3(larchBare, hex(0x93b24f), Math.min(1, t * 1.4));
  } else if (m < 8.8) {
    broadLeaf = 1;
    larchLeaf = 1;
    season = 2;
    const t = Math.min(1, (m - 4.5) / 1.5);
    broadCol = mix3(springGreen, summerBroad, t);
    larchCol = mix3(hex(0x93b24f), larchSummer, t);
  } else if (m < 11) {
    // fine settembre - novembre: autunno
    const t = (m - 8.8) / 2.2;
    broadLeaf = t < 0.6 ? 1 : lerp(1, 0.15, (t - 0.6) / 0.4);
    larchLeaf = t < 0.8 ? 1 : lerp(1, 0.45, (t - 0.8) / 0.2);
    season = 3;
    broadCol = mix3(summerBroad, autumnBroad, Math.min(1, t * 1.6));
    larchCol = mix3(larchSummer, larchGold, Math.min(1, t * 1.8));
  } else {
    broadLeaf = 0;
    larchLeaf = 0;
    season = 0;
    broadCol = winterBare;
    larchCol = larchBare;
  }

  const spruce = hex(0x37683f);
  const pine = hex(0x3b6340);
  const shrub = mix3(hex(0x5f7d45), hex(0x7a6a50), season === 0 ? 0.5 : season === 3 ? 0.35 : 0);
  const rock = hex(0x8d8a84);
  const trunk = hex(0x5a4331);
  const colors = [spruce, larchCol, pine, broadCol, shrub, rock, trunk];
  const palette = new Float32Array(21);
  colors.forEach((c, i) => palette.set(c, i * 3));
  return { broadLeaf, larchLeaf, palette, season };
}
