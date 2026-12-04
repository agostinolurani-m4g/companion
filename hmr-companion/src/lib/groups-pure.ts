/** Logica pura dei gruppi (permessi, link d'invito, menzioni, .ics, non letti): sicura anche nel browser. */

// --- ruoli e permessi -------------------------------------------------------

export type GroupRole = "owner" | "admin" | "member";

export type GroupAction =
  | "view"
  | "post_message"
  | "invite"
  | "manage_links"
  | "approve_requests"
  | "remove_member"
  | "promote_admin"
  | "demote_admin"
  | "transfer_ownership"
  | "edit_settings"
  | "delete_group"
  | "delete_any_message"
  | "set_meeting_point"
  | "leave";

const PERMS: Record<GroupAction, readonly GroupRole[]> = {
  view: ["owner", "admin", "member"],
  post_message: ["owner", "admin", "member"],
  invite: ["owner", "admin"],
  manage_links: ["owner", "admin"],
  approve_requests: ["owner", "admin"],
  remove_member: ["owner", "admin"],
  promote_admin: ["owner"],
  demote_admin: ["owner"],
  transfer_ownership: ["owner"],
  edit_settings: ["owner"],
  delete_group: ["owner"],
  delete_any_message: ["owner", "admin"],
  set_meeting_point: ["owner", "admin"],
  // il proprietario deve prima trasferire la proprietà o eliminare il gruppo
  leave: ["admin", "member"],
};

/** Chi può fare cosa. `role` null = non membro: nessuna azione. */
export function canGroup(role: GroupRole | null | undefined, action: GroupAction): boolean {
  if (!role) return false;
  return PERMS[action].includes(role);
}

/** Rimozione di un membro: l'owner rimuove chiunque (tranne sé), l'admin solo i semplici membri. */
export function canRemoveTarget(actor: GroupRole | null, target: GroupRole): boolean {
  if (!canGroup(actor, "remove_member")) return false;
  if (target === "owner") return false;
  if (actor === "admin") return target === "member";
  return true;
}

// --- visibilità e modalità di ingresso -------------------------------------

export const GROUP_VISIBILITIES = ["private", "public"] as const;
export type GroupVisibility = (typeof GROUP_VISIBILITIES)[number];
export const GROUP_JOIN_MODES = ["invite", "request", "open"] as const;
export type GroupJoinMode = (typeof GROUP_JOIN_MODES)[number];

export function parseVisibility(x: unknown): GroupVisibility | null {
  return x === "private" || x === "public" ? x : null;
}
export function parseJoinMode(x: unknown): GroupJoinMode | null {
  return x === "invite" || x === "request" || x === "open" ? x : null;
}

export const JOIN_MODE_LABELS: Record<GroupJoinMode, string> = {
  invite: "Solo su invito",
  request: "Su richiesta (approvata da un admin)",
  open: "Ingresso libero",
};

// --- link d'invito ----------------------------------------------------------

export const INVITE_DEFAULT_DAYS = 7;
export const INVITE_MAX_DAYS = 30;

export function inviteExpiry(now: number, days: number = INVITE_DEFAULT_DAYS): number {
  const d = Number.isFinite(days) ? Math.min(Math.max(Math.round(days), 1), INVITE_MAX_DAYS) : INVITE_DEFAULT_DAYS;
  return now + d * 86_400_000;
}

export type InviteLinkState = "active" | "expired" | "revoked";

export function inviteLinkState(link: { expires_at: number; revoked_at: number | null }, now: number): InviteLinkState {
  if (link.revoked_at != null) return "revoked";
  if (link.expires_at <= now) return "expired";
  return "active";
}

/** Un token ben formato (base64url, 32-64 caratteri) prima ancora di interrogare il db. */
export function isPlausibleInviteToken(t: unknown): t is string {
  return typeof t === "string" && /^[A-Za-z0-9_-]{32,64}$/.test(t);
}

// --- menzioni ---------------------------------------------------------------

export { extractMentions, MAX_MENTIONS } from "@/lib/social-pure";

/** Se il cursore sta dentro "@abc", restituisce la query ("abc") e la posizione della chiocciola. */
export function activeMentionQuery(text: string, caret: number): { query: string; start: number } | null {
  const head = text.slice(0, caret);
  const m = /(^|[^\w@.])@([a-z0-9._-]{0,32})$/i.exec(head);
  if (!m) return null;
  const query = m[2];
  return { query: query.toLowerCase(), start: head.length - query.length - 1 };
}

/** Sostituisce "@que" con "@utente " e restituisce testo e nuova posizione del cursore. */
export function applyMention(text: string, caret: number, start: number, username: string): { text: string; caret: number } {
  const before = text.slice(0, start);
  const after = text.slice(caret);
  const insert = `@${username} `;
  return { text: before + insert + after, caret: before.length + insert.length };
}

/** Membri che iniziano per `query` (poi quelli che la contengono), esclusi i nomi in `exclude`. */
export function suggestMentions(members: string[], query: string, exclude: string[] = [], limit = 5): string[] {
  const q = query.toLowerCase();
  const ex = new Set(exclude.map((e) => e.toLowerCase()));
  const pool = members.filter((m) => !ex.has(m.toLowerCase()));
  const starts = pool.filter((m) => m.toLowerCase().startsWith(q));
  const contains = pool.filter((m) => !m.toLowerCase().startsWith(q) && m.toLowerCase().includes(q));
  return [...starts, ...contains].slice(0, limit);
}

// --- non letti --------------------------------------------------------------

/** "9+" oltre la soglia, stringa vuota se 0. */
export function unreadBadge(n: number, max = 9): string {
  if (!(n > 0)) return "";
  return n > max ? `${max}+` : String(n);
}

/** Conta i messaggi altrui arrivati dopo l'ultima lettura. */
export function countUnread(
  messages: { from_user: string; created_at: number }[],
  lastReadAt: number,
  me: string,
  hidden: ReadonlySet<string> = new Set(),
): number {
  let n = 0;
  for (const m of messages) if (m.created_at > lastReadAt && m.from_user !== me && !hidden.has(m.from_user)) n++;
  return n;
}

// --- calendario (.ics) ------------------------------------------------------

export type IcsEvent = {
  uid: string;
  title: string;
  /** YYYY-MM-DD, ora locale Europe/Rome. */
  date: string;
  /** HH:MM; se assente l'evento dura tutto il giorno. */
  time?: string | null;
  durationMin?: number;
  location?: string | null;
  description?: string | null;
};

export const ICS_TZ = "Europe/Rome";

const CONTROL_CHARS = new RegExp("[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029]", "g");

/** Escape dei campi TEXT (RFC 5545 3.3.11). */
export function icsEscape(s: string): string {
  // niente altri caratteri di controllo (NUL, U+2028/9, ...): non devono poter iniettare righe
  return s.replace(CONTROL_CHARS, " ").replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
}

/** Riga lunga max 75 ottetti: va a capo con CRLF + spazio (conta i byte UTF-8). */
export function icsFold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let curBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (curBytes + b > limit) {
      out.push(cur);
      cur = "";
      curBytes = 0;
      limit = 74; // la riga di continuazione inizia con uno spazio
    }
    cur += ch;
    curBytes += b;
  }
  if (cur) out.push(cur);
  return out.join("\r\n ");
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function compact(date: string, time?: string | null): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!dm) return null;
  if (!time) return `${dm[1]}${dm[2]}${dm[3]}`;
  const tm = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!tm) return `${dm[1]}${dm[2]}${dm[3]}`;
  return `${dm[1]}${dm[2]}${dm[3]}T${pad(+tm[1])}${tm[2]}00`;
}

/** Somma minuti a data+ora "floating" senza passare dal fuso del browser. */
function addMinutes(date: string, time: string, minutes: number): string {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi + minutes, 0));
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00`;
}

function nextDay(date: string): string {
  const [y, mo, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d + 1));
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`;
}

const VTIMEZONE_ROME = [
  "BEGIN:VTIMEZONE",
  "TZID:Europe/Rome",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

function stamp(now: number): string {
  const t = new Date(now);
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}Z`;
}

/** File .ics (CRLF, righe piegate a 75 ottetti, fuso Europe/Rome). Eventi con data non valida sono saltati. */
export function buildIcs(events: IcsEvent[], now: number = Date.now(), calName = "Uscite del gruppo"): string {
  const lines: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//HMR Companion//Gruppi//IT", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsEscape(calName)}`];
  const body: string[] = [];
  let timed = false;
  for (const e of events) {
    const start = compact(e.date, e.time);
    if (!start) continue;
    const hasTime = !!e.time && start.includes("T");
    body.push("BEGIN:VEVENT", `UID:${icsEscape(e.uid)}@hmr-companion`, `DTSTAMP:${stamp(now)}`);
    if (hasTime) {
      timed = true;
      const dur = Math.min(Math.max(Math.round(e.durationMin ?? 240), 15), 24 * 60);
      body.push(`DTSTART;TZID=${ICS_TZ}:${start}`, `DTEND;TZID=${ICS_TZ}:${addMinutes(e.date, e.time as string, dur)}`);
    } else {
      body.push(`DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${nextDay(e.date)}`);
    }
    body.push(`SUMMARY:${icsEscape(e.title || "Uscita")}`);
    if (e.location) body.push(`LOCATION:${icsEscape(e.location)}`);
    if (e.description) body.push(`DESCRIPTION:${icsEscape(e.description)}`);
    body.push("END:VEVENT");
  }
  if (timed) lines.push(...VTIMEZONE_ROME);
  lines.push(...body, "END:VCALENDAR");
  return lines.map(icsFold).join("\r\n") + "\r\n";
}

/** Nome file sicuro per il download. */
export function icsFileName(title: string): string {
  const base = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "uscita"}.ics`;
}
