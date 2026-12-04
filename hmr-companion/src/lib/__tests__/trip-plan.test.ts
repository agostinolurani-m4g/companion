import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrateNotifications, listNotifications } from "@/lib/notifications";
import {
  createCheckin,
  getActiveCheckin,
  getCheckinForContact,
  migrateCheckins,
  sweepCheckins,
  updateCheckin,
  type CheckinDeps,
} from "@/lib/safety/checkins";
import { migrateEmergencyContacts, type EmergencyContact } from "@/lib/safety/contacts";
import {
  buildAlertMessage,
  buildPlanMessage,
  computeDeadlines,
  evaluateCheckin,
  extendedDueAt,
  formatTimeRome,
  parseLocalInput,
  smsHref,
  validateTripPlan,
} from "@/lib/safety/trip-plan";

const MIN = 60_000;
// 2026-12-05 08:00 UTC = 09:00 Europe/Rome
const t0 = Date.parse("2026-12-05T08:00:00Z");
const ret = t0 + 8 * 60 * MIN; // 17:00 Rome

describe("trip-plan (pure)", () => {
  it("formats times in Europe/Rome", () => {
    expect(formatTimeRome(t0)).toBe("09:00");
    expect(formatTimeRome(Date.parse("2026-07-01T15:30:00Z"))).toBe("17:30");
  });

  it("computes deadlines with margin and falls back to 60", () => {
    expect(computeDeadlines(ret, 30).overdueAt).toBe(ret + 30 * MIN);
    expect(computeDeadlines(ret, 999).overdueAt).toBe(ret + 60 * MIN);
  });

  it("evaluates check-in transitions", () => {
    const c = { status: "active" as const, due_at: ret, margin_min: 60, due_notified_at: null, notified_at: null };
    expect(evaluateCheckin(c, ret - 1)).toBe("none");
    expect(evaluateCheckin(c, ret)).toBe("notify_due");
    expect(evaluateCheckin({ ...c, due_notified_at: ret }, ret + 59 * MIN)).toBe("none");
    expect(evaluateCheckin(c, ret + 60 * MIN)).toBe("mark_overdue");
    expect(evaluateCheckin({ ...c, status: "overdue", notified_at: ret + 60 * MIN }, ret + 999 * MIN)).toBe("none");
    expect(evaluateCheckin({ ...c, status: "done" }, ret + 999 * MIN)).toBe("none");
  });

  it("extends from the later of due_at and now", () => {
    expect(extendedDueAt({ due_at: ret }, 30, t0)).toBe(ret + 30 * MIN);
    expect(extendedDueAt({ due_at: ret }, 60, ret + 10 * MIN)).toBe(ret + 70 * MIN);
  });

  it("validates input", () => {
    expect(validateTripPlan({ itinerary: "", returnAt: ret }, t0).ok).toBe(false);
    expect(validateTripPlan({ itinerary: "Grigna", returnAt: t0 - 1 }, t0).ok).toBe(false);
    expect(validateTripPlan({ itinerary: "Grigna", returnAt: ret, departAt: ret + 1 }, t0).ok).toBe(false);
    const ok = validateTripPlan({ itinerary: "  Grigna   Nord ", returnAt: ret, departAt: t0, gear: "x".repeat(900) }, t0);
    expect(ok.ok && ok.value.itinerary).toBe("Grigna Nord");
    expect(ok.ok && ok.value.gear.length).toBe(500);
  });

  it("builds messages with the 112 wording and no false promises", () => {
    const plan = { itinerary: "Grigna", sport: "scialpinismo", departAt: t0, returnAt: ret, companions: "Luca", vehicle: "", gear: "" };
    const m = buildPlanMessage(plan, { name: "Ago", marginMin: 60, now: t0 });
    expect(m).toContain("Se non mi senti entro 18:00, prova a chiamarmi; se non rispondo chiama il 112 e leggi questo piano.");
    const a = buildAlertMessage(plan, { name: "Ago", now: t0 });
    expect(a).toContain("Ago aveva previsto di rientrare alle 17:00 da Grigna e non ha confermato.");
    expect(a).toContain("non è un servizio di soccorso");
  });

  it("builds sms links per platform and parses local input", () => {
    expect(smsHref(["+391", "+392"], "a b", "ios")).toBe("sms:+391,+392&body=a%20b");
    expect(smsHref(["+391"], "a", "android")).toBe("sms:+391?body=a");
    expect(parseLocalInput("2026-12-05T17:30")).not.toBeNull();
    expect(parseLocalInput("boh")).toBeNull();
  });
});

function setup() {
  const db = new Database(":memory:");
  migrateNotifications(db);
  migrateEmergencyContacts(db);
  migrateCheckins(db);
  const contacts: EmergencyContact[] = [
    { id: "1", owner: "ago", name: "Mamma", phone: "+39123456", email: "mamma@example.com", app_username: "ale", created_at: 1 },
    { id: "2", owner: "ago", name: "Papà", phone: null, email: null, app_username: null, created_at: 2 },
  ];
  db.prepare(`INSERT INTO emergency_contacts (id, owner, name, phone, email, app_username, created_at) VALUES ('1','ago','Mamma','+39123456','mamma@example.com','ale',1)`).run();
  const mails: { to: string; text: string }[] = [];
  const deps: CheckinDeps = {
    listContacts: () => contacts,
    displayName: () => "Ago",
    mail: async (m) => {
      mails.push(m);
      return { ok: true };
    },
  };
  return { db, deps, mails };
}

describe("checkins (sqlite)", () => {
  it("allows a single open check-in per user", () => {
    const { db } = setup();
    const a = createCheckin(db, "Ago", { itinerary: "Grigna", returnAt: ret, marginMin: 30 }, t0);
    expect(a.ok).toBe(true);
    const b = createCheckin(db, "ago", { itinerary: "Resegone", returnAt: ret }, t0);
    expect(b.ok).toBe(false);
    expect(!b.ok && b.status).toBe(409);
  });

  it("notifies the owner at due, then alerts contacts once at due+margin", async () => {
    const { db, deps, mails } = setup();
    createCheckin(db, "ago", { itinerary: "Grigna", returnAt: ret, marginMin: 60 }, t0);
    expect(await sweepCheckins(db, ret - 1, deps)).toEqual({ due: 0, overdue: 0 });
    expect(await sweepCheckins(db, ret + MIN, deps)).toEqual({ due: 1, overdue: 0 });
    expect(await sweepCheckins(db, ret + 2 * MIN, deps)).toEqual({ due: 0, overdue: 0 });
    expect(listNotifications(db, "ago")[0].kind).toBe("checkin_due");

    expect(await sweepCheckins(db, ret + 61 * MIN, deps)).toEqual({ due: 0, overdue: 1 });
    expect(await sweepCheckins(db, ret + 62 * MIN, deps)).toEqual({ due: 0, overdue: 0 });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe("mamma@example.com");
    expect(mails[0].text).toContain("chiama il 112");
    const n = listNotifications(db, "ale");
    expect(n).toHaveLength(1);
    expect(n[0].kind).toBe("checkin_overdue");
    const c = getActiveCheckin(db, "ago")!;
    expect(c.status).toBe("overdue");
    expect(c.email_sent).toBe(1);
    expect(getCheckinForContact(db, "ale", c.id)?.id).toBe(c.id);
    expect(getCheckinForContact(db, "marti", c.id)).toBeNull();
  });

  it("does not alert if the user confirmed return", async () => {
    const { db, deps, mails } = setup();
    const r = createCheckin(db, "ago", { itinerary: "Grigna", returnAt: ret }, t0);
    if (!r.ok) throw new Error("x");
    await updateCheckin(db, "ago", r.checkin.id, "done", { now: ret - MIN }, deps);
    await sweepCheckins(db, ret + 999 * MIN, deps);
    expect(mails).toHaveLength(0);
    expect(getActiveCheckin(db, "ago")).toBeNull();
  });

  it("extension postpones alerts and only owner can act", async () => {
    const { db, deps, mails } = setup();
    const r = createCheckin(db, "ago", { itinerary: "Grigna", returnAt: ret, marginMin: 30 }, t0);
    if (!r.ok) throw new Error("x");
    const bad = await updateCheckin(db, "ale", r.checkin.id, "done", { now: ret }, deps);
    expect(bad.ok).toBe(false);
    await updateCheckin(db, "ago", r.checkin.id, "extend", { minutes: 60, now: ret + 5 * MIN }, deps);
    await sweepCheckins(db, ret + 40 * MIN, deps);
    expect(mails).toHaveLength(0);
    await sweepCheckins(db, ret + 5 * MIN + 60 * MIN + 31 * MIN, deps);
    expect(mails).toHaveLength(1);
  });

  it("sends an all-clear if contacts were already alerted and user then confirms", async () => {
    const { db, deps, mails } = setup();
    const r = createCheckin(db, "ago", { itinerary: "Grigna", returnAt: ret, marginMin: 30 }, t0);
    if (!r.ok) throw new Error("x");
    await sweepCheckins(db, ret + 31 * MIN, deps);
    await updateCheckin(db, "ago", r.checkin.id, "done", { now: ret + 40 * MIN }, deps);
    expect(mails).toHaveLength(2);
    expect(mails[1].text).toContain("rientrato");
  });
});
