import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, resetDbConnection } from "@/lib/db";
import { buildFeed, profileActivity, suggestPeople } from "@/lib/feed/feed";
import { addComment, canViewItem, commentsBatch, listComments, notifyComment, notifyMentions } from "@/lib/feed/store";
import { listNotifications, unreadCount } from "@/lib/notifications";
import {
  blockUser,
  createReport,
  hiddenUsers,
  isBlockedPair,
  listReports,
  resolveReport,
  rsvpFor,
  setRsvp,
  clearRsvp,
  unblockUser,
} from "@/lib/social-moderation";

describe("moderazione e uscite di gruppo (db)", () => {
  let dir: string;
  let db: Database.Database;
  const now = Date.now();
  const deps = { label: (u: string) => ({ username: u, display_name: u, avatar_url: null }), photoUrl: () => null };

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hmr-mod-"));
    process.env.HMR_DB_PATH = path.join(dir, "mod.db");
    resetDbConnection();
    db = getDb();
    for (const u of ["ale", "ago", "marti"]) {
      db.prepare(`INSERT OR IGNORE INTO app_users (username, password_hash, role, active, created_at) VALUES (?, 'x', 'user', 1, ?)`).run(u, now);
    }
    db.prepare(
      `INSERT INTO user_routes (id, owner, name, activity, geojson, length_km, elev_gain_m, visibility, created_at, updated_at)
       VALUES ('r1','ale','R','hike','{}',5,100,'public',?,?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO outings (id, route_id, owner, title, notes, status, story, visibility, created_at, updated_at)
       VALUES ('o1','r1','ale','Gita','', 'done','storia','public',?,?)`,
    ).run(now, now);
    db.prepare(`INSERT INTO user_follows (follower, following, created_at) VALUES ('ago','ale',?),('ale','ago',?)`).run(now, now);
  });
  afterAll(() => {
    resetDbConnection();
    delete process.env.HMR_DB_PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("blocco bidirezionale: feed, commenti, visibilità, notifiche, follow", () => {
    const ref = { type: "outing" as const, id: "o1" };
    const c = addComment(db, ref, "ago", "ciao @marti", now);
    if (!c.ok) throw new Error("add");
    notifyComment(db, ref, c.comment, now);
    expect(unreadCount(db, "ale")).toBe(1);
    expect(buildFeed(db, { viewer: "ago", filter: "all" }, deps).items.map((i) => i.id)).toContain("o1");

    blockUser(db, "ale", "ago", now);
    expect(isBlockedPair(db, "ago", "ale")).toBe(true);
    expect(hiddenUsers(db, "ago")).toEqual(["ale"]);
    expect(hiddenUsers(db, "ale")).toEqual(["ago"]);
    // feed: niente contenuti dell'altro (entrambi i versi)
    expect(buildFeed(db, { viewer: "ago", filter: "all" }, deps).items.map((i) => i.id)).not.toContain("o1");
    // non può più vedere/commentare
    expect(canViewItem(db, "outing", "o1", "ago")).toBe(false);
    // notifiche dell'altro sparite, follow rimossi
    expect(unreadCount(db, "ale")).toBe(0);
    expect(listNotifications(db, "ale")).toHaveLength(0);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM user_follows`).get()).toEqual({ n: 0 });
    // commenti dell'altro nascosti
    expect(listComments(db, ref, 500, hiddenUsers(db, "ale"))).toHaveLength(0);
    expect(commentsBatch(db, [ref], hiddenUsers(db, "ale")).get("outing:o1")!.count).toBe(0);
    expect(commentsBatch(db, [ref]).get("outing:o1")!.count).toBe(1);
    // menzioni verso chi ha bloccato: nessuna notifica
    expect(notifyMentions(db, ref, { id: "m2", user_id: "ago", body: "@ale @marti" }, now)).toEqual(["marti"]);
    expect(suggestPeople(db, "ago", deps).map((p) => p.username)).not.toContain("ale");
    expect(profileActivity(db, "ale", "ago", deps).length).toBeGreaterThan(0); // l'API profilo risponde 404 prima

    unblockUser(db, "ale", "ago");
    expect(isBlockedPair(db, "ago", "ale")).toBe(false);
  });

  it("segnalazioni: dedup, rate limit, risoluzione con rimozione", () => {
    const ref = { type: "outing" as const, id: "o1" };
    const c = addComment(db, ref, "marti", "contenuto brutto", now + 5);
    if (!c.ok) throw new Error("add");
    const base = { reporter: "ago", type: "comment" as const, id: c.comment.id, owner: "marti", reason: "offensive" as const, note: "", snapshot: "contenuto brutto", now };
    const r1 = createReport(db, base);
    const r2 = createReport(db, base);
    expect(r1.ok && r2.ok && r2.duplicate && r1.ok && r1.id === (r2.ok && r2.id)).toBe(true);
    createReport(db, { ...base, reporter: "ale" });
    const open = listReports(db, "open");
    expect(open).toHaveLength(2);
    expect(open[0].reports_on_target).toBe(2);
    expect(resolveReport(db, open[0].id, "admin", "resolve", true, "ok", now)).toBe(true);
    expect(listReports(db, "open")).toHaveLength(0);
    expect(listComments(db, ref).some((x) => x.id === c.comment.id)).toBe(false);
    const flood = Array.from({ length: 12 }, (_, i) => createReport(db, { ...base, reporter: "spam", id: `x${i}` }));
    expect(flood.some((r) => !r.ok)).toBe(true);
  });

  it("partecipazione: imposta, cambia e toglie", () => {
    setRsvp(db, "o1", "ago", "yes", now);
    setRsvp(db, "o1", "marti", "maybe", now + 1);
    setRsvp(db, "o1", "ago", "no", now + 2);
    expect(rsvpFor(db, ["o1"]).get("o1")).toEqual(expect.arrayContaining([{ username: "ago", status: "no" }, { username: "marti", status: "maybe" }]));
    clearRsvp(db, "o1", "ago");
    expect(rsvpFor(db, ["o1"]).get("o1")).toEqual([{ username: "marti", status: "maybe" }]);
  });
});
