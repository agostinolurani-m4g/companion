import type { Map as MaplibreMap } from "maplibre-gl";
import { PATTERN_IDS } from "@/lib/map/swiss-style";

/** Icone cartografiche disegnate su canvas (stile carta svizzera): vetta ▲ e rifugio ■. */
function draw(size: number, paint: (ctx: CanvasRenderingContext2D, s: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  paint(ctx, size);
  const data = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(data.data.buffer) };
}

function peak(fill: string, halo: string) {
  return () =>
    draw(24, (ctx, s) => {
      ctx.beginPath();
      ctx.moveTo(s / 2, 3);
      ctx.lineTo(s - 3, s - 5);
      ctx.lineTo(3, s - 5);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.strokeStyle = halo;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fill();
    });
}

/* ───────────── Trame "disegnate" (carta svizzera) per fill-pattern ───────────── */

/** PRNG deterministico: la trama è identica a ogni avvio (niente "sfarfallio" tra sessioni). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Disegna `mark` anche sui bordi opposti, così la trama si ripete senza cuciture. */
function tiled(ctx: CanvasRenderingContext2D, s: number, x: number, y: number, mark: (x: number, y: number) => void) {
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) mark(x + dx, y + dy);
}

/**
 * Detriti/ghiaioni: puntinato a inchiostro come sulla carta svizzera. Punti di grana diversa,
 * a grappoli irregolari (mai una griglia), con qualche blocco più grosso.
 * Coordinate in pixel canvas (pixelRatio 2).
 */
function screeStipple(ink: [number, number, number], strength: number) {
  return () =>
    draw(160, (ctx, s) => {
      const r = rng(11);
      const dot = (x: number, y: number, rad: number, alpha: number) => {
        ctx.fillStyle = `rgba(${ink[0]},${ink[1]},${ink[2]},${alpha * strength})`;
        const sq = 0.65 + r() * 0.35;
        const rot = r() * Math.PI;
        tiled(ctx, s, x, y, (px, py) => {
          ctx.beginPath();
          ctx.ellipse(px, py, rad, rad * sq, rot, 0, Math.PI * 2);
          ctx.fill();
        });
      };
      // grappoli: un centro e punti che si diradano allontanandosi
      for (let g = 0; g < 14; g++) {
        const cx = r() * s;
        const cy = r() * s;
        const n = 5 + Math.floor(r() * 9);
        for (let k = 0; k < n; k++) {
          const d = r() * r() * 17;
          const a = r() * Math.PI * 2;
          dot(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.8, 0.75 + r() * 0.9, 0.5 + r() * 0.35);
        }
      }
      for (let i = 0; i < 60; i++) dot(r() * s, r() * s, 0.6 + r() * 0.6, 0.35 + r() * 0.3);
      // blocchi: sasso con lato in ombra
      for (let i = 0; i < 5; i++) {
        const x = r() * s;
        const y = r() * s;
        const rad = 2 + r() * 1.5;
        dot(x + 0.7, y + 0.7, rad, 0.5);
        dot(x, y, rad * 0.8, 0.85);
      }
    });
}

type TreeInk = { conifer: string; coniferShade: string; leaf: string; leafShade: string; trunk: string; ground: string };

/**
 * Bosco: simboli d'albero sparsi (abeti a due palchi e latifoglie tonde), con lato in ombra a
 * sud-est e ombra a terra. Griglia sfalsata con jitter: uniforme ma non meccanica.
 * Coordinate in pixel canvas (pixelRatio 2): un abete alto 17 ≈ 8,5 px a schermo.
 */
function forestTrees(ink: TreeInk) {
  return () =>
    draw(176, (ctx, s) => {
      const r = rng(23);
      const conifer = (px: number, py: number, k: number) => {
        const w = 5 * k;
        const h = 16 * k;
        const top = py - h * 0.6;
        // ombra a terra
        ctx.fillStyle = ink.ground;
        ctx.beginPath();
        ctx.ellipse(px + w * 0.75, py + h * 0.36, w * 0.95, w * 0.42, 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ink.trunk;
        ctx.fillRect(px - 0.9, py + h * 0.26, 1.8, h * 0.14);
        for (const [y0, y1, half] of [
          [top, top + h * 0.55, w * 0.7],
          [top + h * 0.3, py + h * 0.3, w],
        ]) {
          ctx.fillStyle = ink.conifer;
          ctx.beginPath();
          ctx.moveTo(px, y0);
          ctx.lineTo(px + half, y1);
          ctx.lineTo(px - half, y1);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = ink.coniferShade;
          ctx.beginPath();
          ctx.moveTo(px, y0);
          ctx.lineTo(px + half, y1);
          ctx.lineTo(px + half * 0.1, y1);
          ctx.closePath();
          ctx.fill();
        }
      };
      const broadleaf = (px: number, py: number, k: number) => {
        const rad = 5 * k;
        ctx.fillStyle = ink.ground;
        ctx.beginPath();
        ctx.ellipse(px + rad * 0.7, py + rad * 0.9, rad, rad * 0.5, 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ink.leafShade;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ink.leaf;
        ctx.beginPath();
        ctx.arc(px - rad * 0.22, py - rad * 0.22, rad * 0.74, 0, Math.PI * 2);
        ctx.fill();
      };
      const cols = 4;
      const step = s / cols;
      for (let gy = 0; gy < cols; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          if (r() < 0.12) continue;
          const x = (gx + 0.5 + (gy % 2) * 0.5) * step + (r() - 0.5) * step * 0.62;
          const y = (gy + 0.5) * step + (r() - 0.5) * step * 0.62;
          const k = 0.82 + r() * 0.4;
          const kind = r() < 0.68 ? conifer : broadleaf;
          tiled(ctx, s, x, y, (px, py) => kind(px, py, k));
        }
      }
    });
}

/** Grana della carta: puntini minimi su fondo trasparente (effetto stampa), sopra P.paper. */
function paperGrain(speck: string) {
  return () =>
    draw(128, (ctx, s) => {
      const r = rng(5);
      ctx.fillStyle = speck;
      for (let i = 0; i < 700; i++) {
        const x = Math.floor(r() * s);
        const y = Math.floor(r() * s);
        ctx.globalAlpha = 0.3 + r() * 0.7;
        ctx.fillRect(x, y, r() < 0.3 ? 2 : 1, 1 + Math.floor(r() * 2));
      }
      ctx.globalAlpha = 1;
    });
}

const TREES_LIGHT: TreeInk = {
  conifer: "rgba(96,146,84,0.95)",
  coniferShade: "rgba(62,108,60,0.95)",
  leaf: "rgba(128,172,104,0.95)",
  leafShade: "rgba(86,132,74,0.95)",
  trunk: "rgba(96,74,52,0.8)",
  ground: "rgba(60,92,56,0.22)",
};
const TREES_DARK: TreeInk = {
  conifer: "rgba(84,120,96,0.8)",
  coniferShade: "rgba(52,80,64,0.85)",
  leaf: "rgba(98,132,104,0.8)",
  leafShade: "rgba(60,90,72,0.85)",
  trunk: "rgba(150,130,110,0.5)",
  ground: "rgba(0,0,0,0.25)",
};

const PATTERNS: Record<string, () => ReturnType<typeof draw>> = {
  [PATTERN_IDS.light.scree]: screeStipple([72, 62, 54], 1),
  [PATTERN_IDS.dark.scree]: screeStipple([206, 212, 218], 0.28),
  [PATTERN_IDS.light.forest]: forestTrees(TREES_LIGHT),
  [PATTERN_IDS.dark.forest]: forestTrees(TREES_DARK),
  [PATTERN_IDS.light.paper]: paperGrain("rgba(140,122,95,0.13)"),
  [PATTERN_IDS.dark.paper]: paperGrain("rgba(255,255,255,0.045)"),
};

const ICONS: Record<string, () => ReturnType<typeof draw>> = {
  ...PATTERNS,
  "v2-peak-light": peak("#c3c9cc", "rgba(20,23,26,0.9)"),
  "v2-peak": peak("#57504a", "rgba(244,243,239,0.95)"),
  "v2-hut": () =>
    draw(24, (ctx, s) => {
      ctx.fillStyle = "rgba(244,243,239,0.95)";
      ctx.fillRect(3, 3, s - 6, s - 6);
      ctx.fillStyle = "#5f9e97";
      ctx.fillRect(6, 6, s - 12, s - 12);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(s / 2, 8.5);
      ctx.lineTo(s - 8.5, s / 2);
      ctx.lineTo(8.5, s / 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(9.5, s / 2, s - 19, 5);
    }),
};

/** Registra il gestore: lo stile chiede un'icona o una trama mancante → la generiamo. */
export function attachMapImages(map: MaplibreMap): void {
  map.on("styleimagemissing", (e: { id: string }) => {
    const make = ICONS[e.id];
    if (!make || map.hasImage(e.id)) return;
    const img = make();
    if (img) map.addImage(e.id, img, { pixelRatio: 2 });
  });
}
