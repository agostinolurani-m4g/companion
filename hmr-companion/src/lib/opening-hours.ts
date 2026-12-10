/**
 * Valutatore PURO degli orari OSM (`opening_hours`).
 *
 * Sottoinsieme supportato (tutto il resto -> state "unknown", mai indovinare):
 *  - "24/7"
 *  - regole separate da ";" nella forma `[giorni] <orari|off|closed>`
 *  - giorni: Mo..Su, intervalli (Mo-Fr, anche con giro Sa-Mo), liste (Mo,We,Fr), "PH" (festivi italiani)
 *  - orari: HH:MM-HH:MM, liste separate da virgola, "24:00" come fine, intervalli oltre mezzanotte (18:00-02:00)
 *  - "off" / "closed"; "open" = 00:00-24:00
 *  - selettore senza orari (es. "Sa,Su", "May-Oct") = 00:00-24:00
 *  - mesi e date: "May-Oct", "Jun,Jul", "Jun 15-Sep 20", "Nov-Mar" (con giro d'anno), prima dei giorni
 *  - le regole successive sovrascrivono le precedenti per i giorni che coincidono
 *
 * NON supportato (-> unknown): settimane, anni, "SH", "+", "sunrise/sunset", commenti tra virgolette,
 * "||" (fallback), "easter" e simili.
 *
 * Fuso orario: Europe/Rome di default (via Intl, nessuna dipendenza).
 */
import type { OpenInfo } from "./help-types";

const DAY_CODES = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
const DAY_NAMES_IT = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];

const UNKNOWN_EMPTY: OpenInfo = { state: "unknown", label: "Orari sconosciuti" };
const UNKNOWN_UNSUPPORTED: OpenInfo = { state: "unknown", label: "Orari da verificare" };

type Interval = [number, number]; // minuti dall'inizio del giorno; fine può superare 1440 (oltre mezzanotte)

/** Intervallo di date nell'anno, chiavi mese*100+giorno; start > end = giro d'anno. */
type MonthRange = { start: number; end: number };

type Rule = {
  /** null = nessun filtro sui mesi. */
  months: MonthRange[] | null;
  /** Giorni della settimana (0 = lunedì). */
  days: Set<number>;
  ph: boolean;
  /** null = nessun filtro giorni (tutti i giorni). */
  allDays: boolean;
  intervals: Interval[]; // vuoto = chiuso
};

// ------------------------------------------------------------------ parsing

const DAY_RE = "(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)";
const DAY_ITEM_RE = new RegExp(`^(${DAY_RE})(?:-(${DAY_RE}))?$`);
const TIME_RE = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/;

function parseDays(sel: string): { days: Set<number>; ph: boolean } | null {
  const days = new Set<number>();
  let ph = false;
  for (const raw of sel.split(",")) {
    const item = raw.trim();
    const m = DAY_ITEM_RE.exec(item);
    if (!m) return null;
    const a = m[1]!;
    const b = m[2];
    if (a === "PH" || b === "PH") {
      if (b) return null; // "PH-Mo" non valido
      ph = true;
      continue;
    }
    const ia = DAY_CODES.indexOf(a as (typeof DAY_CODES)[number]);
    if (!b) {
      days.add(ia);
      continue;
    }
    const ib = DAY_CODES.indexOf(b as (typeof DAY_CODES)[number]);
    for (let i = ia; ; i = (i + 1) % 7) {
      days.add(i);
      if (i === ib) break;
    }
  }
  return { days, ph };
}

function parseTimes(s: string): Interval[] | null {
  const out: Interval[] = [];
  for (const raw of s.split(",")) {
    const m = TIME_RE.exec(raw.trim());
    if (!m) return null;
    const h1 = Number(m[1]);
    const m1 = Number(m[2]);
    const h2 = Number(m[3]);
    const m2 = Number(m[4]);
    if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) return null;
    const start = h1 * 60 + m1;
    let end = h2 * 60 + m2;
    if (start > 1440) return null;
    if (end === start) return null; // ambiguo
    if (end < start) end += 1440;
    out.push([start, end]);
  }
  return out;
}

const MONTH_CODES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES_IT = [
  "gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno",
  "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre",
];
const MON = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)";
const MONTH_ITEM = `${MON}(?: \\d{1,2})?(?:-(?:${MON}(?: \\d{1,2})?|\\d{1,2}))?`;
const HEAD_RE = new RegExp(`^(${MONTH_ITEM}(?:,${MONTH_ITEM})*)(?:\\s+(.+))?$`);
const MONTH_ITEM_RE = new RegExp(`^(${MON})(?: (\\d{1,2}))?(?:-(?:(${MON})(?: (\\d{1,2}))?|(\\d{1,2})))?$`);
const TAIL_RE = /(?:^|\s)((?:\d{1,2}:\d{2}-\d{1,2}:\d{2})(?:,\d{1,2}:\d{2}-\d{1,2}:\d{2})*|off|closed|open)$/;

function parseMonths(sel: string): MonthRange[] | null {
  const out: MonthRange[] = [];
  for (const raw of sel.split(",")) {
    const m = MONTH_ITEM_RE.exec(raw.trim());
    if (!m) return null;
    const m1 = MONTH_CODES.indexOf(m[1]!) + 1;
    const d1 = m[2] ? Number(m[2]) : undefined;
    let m2 = m1;
    let d2: number | undefined;
    if (m[3]) {
      m2 = MONTH_CODES.indexOf(m[3]) + 1;
      d2 = m[4] ? Number(m[4]) : undefined;
    } else if (m[5]) {
      d2 = Number(m[5]);
    } else if (d1 !== undefined) {
      d2 = d1; // singolo giorno
    }
    const sd = d1 ?? 1;
    const ed = d2 ?? 31;
    if (sd < 1 || sd > 31 || ed < 1 || ed > 31) return null;
    out.push({ start: m1 * 100 + sd, end: m2 * 100 + ed });
  }
  return out;
}

function monthMatches(ranges: MonthRange[] | null, date: YMD): boolean {
  if (!ranges) return true;
  const key = date.m * 100 + date.d;
  return ranges.some((r) => (r.start <= r.end ? key >= r.start && key <= r.end : key >= r.start || key <= r.end));
}

/** null = sintassi non supportata. */
function parseRules(oh: string): Rule[] | null {
  const trimmed = oh.trim();
  if (trimmed === "24/7") return [{ months: null, days: new Set(), ph: false, allDays: true, intervals: [[0, 1440]] }];
  if (/["[\]+<>@]|\|\||sunrise|sunset|dawn|dusk|easter|week|SH\b|\d{4}/i.test(trimmed)) return null;
  const rules: Rule[] = [];
  for (const part of trimmed.split(";")) {
    const p = part.trim();
    if (!p) continue;
    let head = p;
    let intervals: Interval[] = [[0, 1440]]; // selettore senza orari = tutto il giorno
    const tail = TAIL_RE.exec(p);
    if (tail) {
      head = p.slice(0, tail.index).trim();
      const rest = tail[1]!;
      if (rest === "off" || rest === "closed") intervals = [];
      else if (rest === "open") intervals = [[0, 1440]];
      else {
        const t = parseTimes(rest);
        if (!t) return null;
        intervals = t;
      }
    }
    let months: MonthRange[] | null = null;
    let daySel = head;
    const hmatch = HEAD_RE.exec(head);
    if (hmatch) {
      months = parseMonths(hmatch[1]!);
      if (!months) return null;
      daySel = (hmatch[2] ?? "").trim();
    }
    if (!daySel) {
      rules.push({ months, days: new Set(), ph: false, allDays: true, intervals });
      continue;
    }
    const d = parseDays(daySel);
    if (!d) return null;
    rules.push({ months, days: d.days, ph: d.ph, allDays: false, intervals });
  }
  return rules.length ? rules : null;
}

// ------------------------------------------------------------------ calendario

type YMD = { y: number; m: number; d: number };

function easterSunday(year: number): YMD {
  // Algoritmo anonimo gregoriano
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { y: year, m: month, d: day };
}

const FIXED_HOLIDAYS = ["1/1", "6/1", "25/4", "1/5", "2/6", "15/8", "1/11", "8/12", "25/12", "26/12"];

/** Festività nazionali italiane (fisse + Lunedì dell'Angelo). */
export function isItalianHoliday(y: number, m: number, d: number): boolean {
  if (FIXED_HOLIDAYS.includes(`${d}/${m}`)) return true;
  const e = easterSunday(y);
  const mon = new Date(Date.UTC(e.y, e.m - 1, e.d + 1));
  return mon.getUTCMonth() + 1 === m && mon.getUTCDate() === d;
}

function addDays(p: YMD, n: number): YMD {
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** 0 = lunedì. */
function weekdayOf(p: YMD): number {
  const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); // 0 = domenica
  return (wd + 6) % 7;
}

function localParts(at: Date, timeZone: string): { date: YMD; minutes: number } {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  });
  const get: Record<string, number> = {};
  for (const part of fmt.formatToParts(at)) if (part.type !== "literal") get[part.type] = Number(part.value);
  return { date: { y: get.year!, m: get.month!, d: get.day! }, minutes: (get.hour! % 24) * 60 + get.minute! };
}

function intervalsFor(rules: Rule[], date: YMD): Interval[] {
  const wd = weekdayOf(date);
  const ph = isItalianHoliday(date.y, date.m, date.d);
  let result: Interval[] = [];
  for (const r of rules) {
    if (!monthMatches(r.months, date)) continue;
    if (r.allDays || r.days.has(wd) || (r.ph && ph)) result = r.intervals;
  }
  return result;
}

// ------------------------------------------------------------------ etichette

function hm(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

function dayWord(offset: number, date: YMD): string {
  return offset === 1 ? "domani" : DAY_NAMES_IT[weekdayOf(addDays(date, offset))]!;
}

/** Chiuso fuori stagione: cerca (entro un anno) il primo giorno con orari per dire quando riapre. */
function seasonClosedLabel(rules: Rule[], date: YMD): string {
  const base = "Chiuso in questo periodo";
  for (let off = 9; off <= 400; off++) {
    const day = addDays(date, off);
    if (intervalsFor(rules, day).length === 0) continue;
    const month = MONTH_NAMES_IT[day.m - 1]!;
    return day.d === 1 ? `${base} · riapre a ${month}` : `${base} · riapre il ${day.d} ${month}`;
  }
  return base;
}

/** true se l'orario è interpretabile da evaluateOpening (non "unknown" per sintassi). */
export function isSupportedOpeningHours(oh: string | null | undefined): boolean {
  if (oh == null || !oh.trim()) return false;
  return parseRules(oh) !== null;
}

// ------------------------------------------------------------------ API

export function evaluateOpening(
  oh: string | null | undefined,
  at: Date,
  opts?: { timeZone?: string },
): OpenInfo {
  if (oh == null || !oh.trim()) return UNKNOWN_EMPTY;
  const rules = parseRules(oh);
  if (!rules) return UNKNOWN_UNSUPPORTED;
  if (oh.trim() === "24/7") return { state: "open", label: "Aperto 24 ore" };

  let local: { date: YMD; minutes: number };
  try {
    local = localParts(at, opts?.timeZone ?? "Europe/Rome");
  } catch {
    return UNKNOWN_UNSUPPORTED;
  }
  const { date, minutes: now } = local;

  // Intervalli assoluti (minuti dall'inizio di "oggi") su una finestra [-1, +8] giorni.
  const abs: Interval[] = [];
  for (let off = -1; off <= 8; off++) {
    const day = addDays(date, off);
    for (const [s, e] of intervalsFor(rules, day)) abs.push([off * 1440 + s, off * 1440 + e]);
  }
  abs.sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const iv of abs) {
    const last = merged[merged.length - 1];
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else merged.push([iv[0], iv[1]]);
  }

  const cur = merged.find((iv) => iv[0] <= now && now < iv[1]);
  if (cur) {
    if (cur[1] - Math.max(cur[0], -1440) >= 7 * 1440) return { state: "open", label: "Aperto 24 ore" };
    return { state: "open", label: `Aperto · chiude alle ${hm(cur[1])}` };
  }

  const next = merged.find((iv) => iv[0] > now);
  const todayHasHours = merged.some((iv) => iv[1] > 0 && iv[0] < 1440);
  if (!next && merged.length === 0 && rules.some((r) => r.months)) {
    return { state: "closed", label: seasonClosedLabel(rules, date) };
  }
  if (!next) return { state: "closed", label: todayHasHours ? "Chiuso" : "Chiuso oggi" };
  const nextDay = Math.floor(next[0] / 1440);
  const when = nextDay === 0 ? "" : `${dayWord(nextDay, date)} `;
  const prefix = todayHasHours ? "Chiuso" : "Chiuso oggi";
  return { state: "closed", label: `${prefix} · apre ${when}alle ${hm(next[0])}` };
}
