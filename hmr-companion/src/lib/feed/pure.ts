import type { FeedItem } from "./types";

/** Funzioni pure del feed (merge/cursore, autolink, testi): sicure anche nel browser. */

// --- cursore ---------------------------------------------------------------

export type FeedCursor = { at: number; key: string };

export function encodeCursor(c: FeedCursor): string {
  return `${c.at}~${c.key}`;
}

export function decodeCursor(raw: string | null | undefined): FeedCursor | null {
  if (!raw) return null;
  const i = raw.indexOf("~");
  if (i < 1) return null;
  const at = Number(raw.slice(0, i));
  const key = raw.slice(i + 1);
  if (!Number.isInteger(at) || at < 0 || !key) return null;
  return { at, key };
}

/** Ordine del feed: più recente prima, a parità di momento chiave decrescente. */
export function compareFeed(a: Pick<FeedItem, "at" | "key">, b: Pick<FeedItem, "at" | "key">): number {
  if (a.at !== b.at) return b.at - a.at;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

/** Vero se l'elemento viene DOPO il cursore nell'ordine del feed (cioè è più vecchio). */
export function isAfterCursor(item: Pick<FeedItem, "at" | "key">, cursor: FeedCursor | null): boolean {
  if (!cursor) return true;
  return compareFeed(item, cursor) > 0;
}

/** Unisce più sorgenti già filtrate, ordina, toglie i doppioni e taglia la pagina. */
export function mergeFeed<T extends Pick<FeedItem, "at" | "key">>(
  lists: T[][],
  limit: number,
  cursor: FeedCursor | null = null,
): { items: T[]; nextCursor: string | null } {
  const seen = new Set<string>();
  const all: T[] = [];
  for (const list of lists) {
    for (const it of list) {
      if (seen.has(it.key) || !isAfterCursor(it, cursor)) continue;
      seen.add(it.key);
      all.push(it);
    }
  }
  all.sort(compareFeed);
  const items = all.slice(0, limit);
  const last = items[items.length - 1];
  const nextCursor = all.length > limit && last ? encodeCursor({ at: last.at, key: last.key }) : null;
  return { items, nextCursor };
}

// --- autolink --------------------------------------------------------------

export type TextPart = { type: "text"; text: string } | { type: "link"; text: string; href: string };

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/gi;

/** Spezza un testo semplice in parti testo/link (solo http/https). Niente HTML. */
export function autolink(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    let url = m[0];
    // Toglie la punteggiatura finale; ")" resta solo se bilanciata da una "(".
    for (;;) {
      const ch = url[url.length - 1];
      if (!ch || !".,;:!?)]}".includes(ch)) break;
      if (ch === ")" && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) break;
      url = url.slice(0, -1);
    }
    if (!/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(url) && !/^https?:\/\/localhost/i.test(url)) continue;
    if (start > last) parts.push({ type: "text", text: text.slice(last, start) });
    parts.push({ type: "link", text: url, href: url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts.length ? parts : [{ type: "text", text }];
}

/** Normalizza il corpo di un commento: trim, spazi finali per riga, max 2 righe vuote di fila. */
export function normalizeCommentBody(raw: string, max: number): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max)
    .trim();
}

// --- testi -----------------------------------------------------------------

/** "Marco", "Marco e Anna", "Marco e altri 3" (names = più recente prima, total = tutti). */
export function kudosSummaryText(names: string[], total: number): string {
  if (total <= 0 || !names.length) return "";
  if (total === 1) return names[0];
  if (total === 2) return names.length >= 2 ? `${names[0]} e ${names[1]}` : `${names[0]} e un altro`;
  return `${names[0]} e altri ${total - 1}`;
}

export function commentsLabel(n: number): string {
  return n === 0 ? "Commenta" : n === 1 ? "1 commento" : `${n} commenti`;
}

export function kudosLabel(n: number): string {
  return n === 1 ? "1 complimento" : `${n} complimenti`;
}

// --- anteprima tracciato ---------------------------------------------------

/**
 * Riduce una linea [lng, lat] a ≤ `maxPoints` punti proiettati in 0..100
 * (equirettangolare con correzione cos(lat), y verso il basso) per un'SVG polyline.
 */
export function previewPoints(coords: [number, number][], maxPoints = 48): [number, number][] | null {
  const pts = coords.filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
  if (pts.length < 2) return null;
  const step = Math.max(1, Math.ceil(pts.length / maxPoints));
  const sampled: [number, number][] = [];
  for (let i = 0; i < pts.length; i += step) sampled.push(pts[i]);
  const lastPt = pts[pts.length - 1];
  if (sampled[sampled.length - 1] !== lastPt) sampled.push(lastPt);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of sampled) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const k = Math.cos((((minY + maxY) / 2) * Math.PI) / 180) || 1;
  const w = (maxX - minX) * k;
  const h = maxY - minY;
  const size = Math.max(w, h);
  if (!(size > 0)) return null;
  const offX = (size - w) / 2;
  const offY = (size - h) / 2;
  return sampled.map(([x, y]) => [
    Math.round((((x - minX) * k + offX) / size) * 1000) / 10,
    Math.round(((size - ((y - minY) + offY)) / size) * 1000) / 10,
  ]);
}

export function timeAgoIt(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "ora";
  if (s < 3600) return `${Math.round(s / 60)} min fa`;
  if (s < 86400) return `${Math.round(s / 3600)} h fa`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)} g fa`;
  return new Date(t).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}

/** m:ss oppure h:mm:ss. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}
