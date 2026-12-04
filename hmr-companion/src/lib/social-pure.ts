/** Logica pura della community (menzioni, raggruppamento notifiche, rate limit): sicura anche nel browser. */

// --- menzioni ---------------------------------------------------------------

/** @utente: 2-32 caratteri tra lettere, cifre, punto, trattino, underscore. Non dentro un'email o una parola. */
const MENTION_RE = /(^|[^\w@.])@([a-z0-9][a-z0-9._-]{1,31})/gi;

export const MAX_MENTIONS = 5;

/** Nomi utente menzionati (minuscoli, unici, max 5), nell'ordine in cui compaiono. */
export function extractMentions(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(MENTION_RE)) {
    const u = m[2].replace(/[._-]+$/, "").toLowerCase();
    if (u.length >= 2 && !out.includes(u)) out.push(u);
    if (out.length >= MAX_MENTIONS) break;
  }
  return out;
}

export type RichPart =
  | { type: "text"; text: string }
  | { type: "link"; text: string; href: string }
  | { type: "mention"; text: string; username: string };

/** Spezza un testo in testo / menzione. `known` (se dato) limita le menzioni a utenti esistenti. */
export function splitMentions(text: string, known?: ReadonlySet<string>): { type: "text" | "mention"; text: string; username?: string }[] {
  const parts: { type: "text" | "mention"; text: string; username?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(MENTION_RE)) {
    const lead = m[1].length;
    const start = (m.index ?? 0) + lead;
    const raw = m[2].replace(/[._-]+$/, "");
    const username = raw.toLowerCase();
    if (raw.length < 2 || (known && !known.has(username))) continue;
    if (start > last) parts.push({ type: "text", text: text.slice(last, start) });
    parts.push({ type: "mention", text: `@${raw}`, username });
    last = start + 1 + raw.length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts.length ? parts : [{ type: "text", text }];
}

// --- raggruppamento per giorno ----------------------------------------------

export type DayGroup<T> = { key: string; label: string; items: T[] };

function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "Oggi", "Ieri", poi data estesa (es. "lunedì 3 dicembre"). Elementi già ordinati dal più recente. */
export function groupByDay<T extends { created_at: number }>(items: T[], now = Date.now()): DayGroup<T>[] {
  const today = dayKey(now);
  const yesterday = dayKey(now - 86_400_000);
  const groups: DayGroup<T>[] = [];
  for (const it of items) {
    const key = dayKey(it.created_at);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      const label =
        key === today
          ? "Oggi"
          : key === yesterday
            ? "Ieri"
            : new Date(it.created_at).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
      g = { key, label, items: [] };
      groups.push(g);
    }
    g.items.push(it);
  }
  return groups;
}

// --- rate limit --------------------------------------------------------------

/** Vero se, contando `recent` (timestamp ms delle azioni passate), un'altra azione supera `max` nella finestra. */
export function isRateLimited(recent: number[], now: number, max: number, windowMs: number): boolean {
  let n = 0;
  for (const t of recent) if (now - t < windowMs) n++;
  return n >= max;
}

/** Orario breve per i messaggi di chat: "14:32" oggi, altrimenti "3 dic 14:32". */
export function chatTime(t: number, now = Date.now()): string {
  const d = new Date(t);
  const hm = d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  if (dayKey(t) === dayKey(now)) return hm;
  return `${d.toLocaleDateString("it-IT", { day: "numeric", month: "short" })} ${hm}`;
}
