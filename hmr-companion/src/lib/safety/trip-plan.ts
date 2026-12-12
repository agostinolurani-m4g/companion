/**
 * Piano di uscita e check-in di rientro: logica pura (nessun I/O), `now` sempre iniettato.
 * Il sistema avvisa i CONTATTI dell'utente, non i soccorsi.
 */

export const TZ = "Europe/Rome";
export const MARGIN_OPTIONS = [30, 60, 120] as const;
export const DEFAULT_MARGIN_MIN = 60;
export const EXTEND_OPTIONS = [30, 60] as const;
const MIN = 60_000;

export type CheckinStatus = "active" | "overdue" | "done" | "cancelled";

export type TripPlan = {
  itinerary: string;
  sport: string;
  departAt: number | null;
  returnAt: number;
  companions: string;
  vehicle: string;
  gear: string;
};

export type TripPlanInput = Partial<Record<keyof TripPlan, unknown>>;

const LIMITS = { itinerary: 300, sport: 40, companions: 200, vehicle: 200, gear: 500 } as const;

const fmtTime = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const fmtDay = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const fmtDayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });

/** HH:MM nel fuso Europe/Rome. */
export function formatTimeRome(ts: number): string {
  return fmtTime.format(new Date(ts));
}

/** "HH:MM" se è lo stesso giorno di `now`, altrimenti "ven 5 dic, HH:MM". */
export function formatWhenRome(ts: number, now: number): string {
  const t = formatTimeRome(ts);
  if (fmtDayKey.format(new Date(ts)) === fmtDayKey.format(new Date(now))) return t;
  return `${fmtDay.format(new Date(ts))}, ${t}`;
}

export function clampMargin(v: unknown): number {
  const n = Number(v);
  return (MARGIN_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_MARGIN_MIN;
}

export function computeDeadlines(returnAt: number, marginMin: number): { dueAt: number; overdueAt: number } {
  return { dueAt: returnAt, overdueAt: returnAt + clampMargin(marginMin) * MIN };
}

function text(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function validateTripPlan(
  input: TripPlanInput,
  now: number,
): { ok: true; value: TripPlan } | { ok: false; error: string } {
  const itinerary = text(input.itinerary, LIMITS.itinerary);
  if (!itinerary) return { ok: false, error: "Indica l'itinerario" };
  const returnAt = Number(input.returnAt);
  if (!Number.isFinite(returnAt) || returnAt <= 0) return { ok: false, error: "Indica il rientro previsto" };
  if (returnAt <= now) return { ok: false, error: "Il rientro previsto deve essere nel futuro" };
  if (returnAt > now + 7 * 24 * 60 * MIN) return { ok: false, error: "Il rientro previsto non può superare 7 giorni" };
  let departAt: number | null = null;
  if (input.departAt != null && input.departAt !== "") {
    const d = Number(input.departAt);
    if (!Number.isFinite(d) || d <= 0) return { ok: false, error: "Orario di partenza non valido" };
    if (d >= returnAt) return { ok: false, error: "La partenza deve essere prima del rientro" };
    departAt = d;
  }
  return {
    ok: true,
    value: {
      itinerary,
      sport: text(input.sport, LIMITS.sport),
      departAt,
      returnAt,
      companions: text(input.companions, LIMITS.companions),
      vehicle: text(input.vehicle, LIMITS.vehicle),
      gear: text(input.gear, LIMITS.gear),
    },
  };
}

/** Testo del piano (corpo comune a SMS/WhatsApp/email). */
export function planLines(plan: TripPlan, now: number): string[] {
  const lines = [`Itinerario: ${plan.itinerary}`];
  if (plan.sport) lines.push(`Attività: ${plan.sport}`);
  if (plan.departAt) lines.push(`Partenza: ${formatWhenRome(plan.departAt, now)}`);
  lines.push(`Rientro previsto: ${formatWhenRome(plan.returnAt, now)}`);
  if (plan.companions) lines.push(`Compagni: ${plan.companions}`);
  if (plan.vehicle) lines.push(`Auto/parcheggio: ${plan.vehicle}`);
  if (plan.gear) lines.push(`Attrezzatura/note: ${plan.gear}`);
  return lines;
}

/** Messaggio "lascio detto dove vado", da inviare dal dispositivo. */
export function buildPlanMessage(plan: TripPlan, o: { name?: string; marginMin?: number; now: number }): string {
  const limit = formatWhenRome(plan.returnAt + clampMargin(o.marginMin) * MIN, o.now);
  return [
    `${o.name ? `${o.name}: piano` : "Piano"} di uscita in montagna.`,
    ...planLines(plan, o.now),
    "",
    `Se non mi senti entro ${limit}, prova a chiamarmi; se non rispondo chiama il 112 e leggi questo piano.`,
  ].join("\n");
}

/** Testo (email/notifica) per i contatti quando il rientro non è stato confermato. */
export function buildAlertMessage(plan: TripPlan, o: { name: string; now: number }): string {
  return [
    `${o.name} aveva previsto di rientrare alle ${formatWhenRome(plan.returnAt, o.now)} da ${plan.itinerary} e non ha confermato.`,
    "Prova a contattarlo; se non riesci e sei preoccupato chiama il 112 e comunica questo piano.",
    "",
    ...planLines(plan, o.now),
    "",
    "Messaggio automatico di HMR Companion: non è un servizio di soccorso e non ha avvisato i soccorritori.",
  ].join("\n");
}

export function buildAllClearMessage(plan: TripPlan, o: { name: string }): string {
  return `${o.name} ha confermato di essere rientrato da ${plan.itinerary}. Nessuna azione necessaria.`;
}

export type CheckinState = {
  status: CheckinStatus;
  due_at: number;
  margin_min: number;
  due_notified_at: number | null;
  notified_at: number | null;
};

export type CheckinAction = "none" | "notify_due" | "mark_overdue";

/** Cosa fare adesso per un check-in. Idempotente: dopo l'azione i campi *_notified_at la rendono "none". */
export function evaluateCheckin(c: CheckinState, now: number): CheckinAction {
  if (c.status === "done" || c.status === "cancelled") return "none";
  const { overdueAt } = computeDeadlines(c.due_at, c.margin_min);
  if (now >= overdueAt) return c.notified_at == null ? "mark_overdue" : "none";
  if (now >= c.due_at && c.status === "active" && c.due_notified_at == null) return "notify_due";
  return "none";
}

/** Nuova scadenza dopo una proroga: parte dalla scadenza attuale, ma mai prima di `now`. */
export function extendedDueAt(c: Pick<CheckinState, "due_at">, minutes: number, now: number): number {
  const m = (EXTEND_OPTIONS as readonly number[]).includes(minutes) ? minutes : 30;
  return Math.max(c.due_at, now) + m * MIN;
}

/** Converte `datetime-local` ("2026-12-05T17:30") nel timestamp del dispositivo. */
export function parseLocalInput(v: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}

export function toLocalInput(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Link `sms:` per più destinatari. iOS usa `&body=`, Android `?body=`. */
export function smsHref(phones: string[], body: string, platform: "ios" | "android"): string {
  const to = phones.join(",");
  return `sms:${to}${platform === "ios" ? "&" : "?"}body=${encodeURIComponent(body)}`;
}

export function whatsappHref(body: string, phone?: string): string {
  const base = phone ? `https://wa.me/${phone.replace(/\D/g, "")}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(body)}`;
}

/** Dati per precompilare il piano di uscita da una gita (link verso /v2/sicurezza). */
export type TripPrefill = {
  itinerary: string;
  sport?: string;
  routeId?: string | null;
  departAt?: number | null;
  returnAt?: number | null;
};

/** Link alla pagina Sicurezza con il piano già compilato. */
export function tripPlanHref(p: TripPrefill): string {
  const q = new URLSearchParams();
  q.set("piano", "1");
  q.set("itinerary", p.itinerary.slice(0, LIMITS.itinerary));
  if (p.sport) q.set("sport", p.sport.slice(0, LIMITS.sport));
  if (p.routeId) q.set("route", p.routeId);
  if (p.departAt != null && Number.isFinite(p.departAt)) q.set("depart", String(Math.round(p.departAt)));
  if (p.returnAt != null && Number.isFinite(p.returnAt)) q.set("return", String(Math.round(p.returnAt)));
  return `/v2/sicurezza?${q.toString()}#piano-uscita`;
}

/** Legge il precompilato dalla query string; null se il link non è un piano. */
export function parseTripPrefill(search: string): TripPrefill | null {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (q.get("piano") !== "1") return null;
  const itinerary = (q.get("itinerary") ?? "").trim().slice(0, LIMITS.itinerary);
  if (!itinerary) return null;
  const num = (k: string): number | null => {
    const v = q.get(k);
    if (!v || !/^\d{10,14}$/.test(v)) return null;
    return Number(v);
  };
  return {
    itinerary,
    sport: (q.get("sport") ?? "").trim().slice(0, LIMITS.sport) || undefined,
    routeId: q.get("route") || null,
    departAt: num("depart"),
    returnAt: num("return"),
  };
}
