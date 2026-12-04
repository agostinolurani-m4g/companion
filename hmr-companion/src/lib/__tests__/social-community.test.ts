import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, resetDbConnection } from "@/lib/db";
import { buildFeed, suggestPeople } from "@/lib/feed/feed";
import { addComment, COMMENT_RATE, commentsBatch, editComment, kudosBatch, notifyMentions, setKudos } from "@/lib/feed/store";
import { chatTime, extractMentions, groupByDay, isRateLimited, splitMentions } from "@/lib/social-pure";

describe("menzioni", () => {
  it("estrae @utente unici, non email", () => {
    expect(extractMentions("ciao @Ago e @ale, scrivimi a me@x.it @ago")).toEqual(["ago", "ale"]);
    expect(extractMentions("nessuna @ x")).toEqual([]);
  });
  it("limita a 5", () => {
    expect(extractMentions("@aa @bb @cc @dd @ee @ff")).toHaveLength(5);
  });
  it("spezza il testo e rispetta known", () => {
    const parts = splitMentions("ciao @ago, e @zzz!", new Set(["ago"]));
    expect(parts.filter((p) => p.type === "mention").map((p) => p.username)).toEqual(["ago"]);
    expect(parts.map((p) => p.text).join("")).toBe("ciao @ago, e @zzz!");
  });
});

describe("raggruppamento e rate limit", () => {
  const now = new Date(2026, 11, 4, 15, 0).getTime();
  it("raggruppa per giorno con Oggi/Ieri", () => {
    const g = groupByDay(
      [{ created_at: now - 1000 }, { created_at: now - 2000 }, { created_at: now - 86_400_000 }, { created_at: now - 5 * 86_400_000 }],
      now,
    );
    expect(g.map((x) => x.label).slice(0, 2)).toEqual(["Oggi", "Ieri"]);
    expect(g[0].items).toHaveLength(2);
    expect(g).toHaveLength(3);
  });
  it("rate limit sulla finestra", () => {
    expect(isRateLimited([now - 100, now - 200], now, 2, 1000)).toBe(true);
    expect(isRateLimited([now - 100, now - 5000], now, 2, 1000)).toBe(false);
  });
  it("orario chat", () => {
    expect(chatTime(now, now)).toMatch(/15[:.]00/);
  });
});

describe("commenti e feed (db)", () => {
  let dir: string;
  let db: Database.Database;
  const now = Date.now();
  const deps = {
    label: (u: string) => ({ username: u, display_name: u, avatar_url: null }),
    photoUrl: () => null,
  };

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hmr-social-"));
    process.env.HMR_DB_PATH = path.join(dir, "social.db");
    resetDbConnection();
    db = getDb();
    for (const u of ["ale", "ago", "marti", "gala"]) {
      db.prepare(`INSERT OR IGNORE INTO app_users (username, password_hash, role, active, created_at) VALUES (?, 'x', 'user', 1, ?)`).run(u, now);
    }
    db.prepare(
      `INSERT INTO user_routes (id, owner, name, activity, geojson, length_km, elev_gain_m, visibility, created_at, updated_at)
       VALUES ('r1','ale','R','hike','{}',5,100,'public',?,?)`,
    ).run(now, now);
    const o = (id: string, owner: string, vis: string, at: number) =>
      db
        .prepare(
          `INSERT INTO outings (id, route_id, owner, title, notes, status, story, visibility, created_at, updated_at)
           VALUES (?, 'r1', ?, ?, '', 'done', 'storia', ?, ?, ?)`,
        )
        .run(id, owner, `Gita ${id}`, vis, at, at);
    o("o1", "ale", "public", now - 1000);
    o("o2", "ale", "public", now - 2000);
    o("o3", "gala", "participants", now - 3000);
  });
  afterAll(() => {
    resetDbConnection();
    delete process.env.HMR_DB_PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("modifica solo il proprio commento", () => {
    const c = addComment(db, { type: "outing", id: "o1" }, "ago", "ciao", now);
    if (!c.ok) throw new Error("add");
    expect(editComment(db, c.comment.id, "marti", "x", now).ok).toBe(false);
    const e = editComment(db, c.comment.id, "ago", "ciao a tutti", now + 1);
    expect(e.ok && e.comment.body).toBe("ciao a tutti");
    expect(e.ok && e.comment.edited_at).toBe(now + 1);
  });

  it("notifica le menzioni (non se stessi, non il proprietario, non chi non vede)", () => {
    const ref = { type: "outing" as const, id: "o1" };
    const c = addComment(db, ref, "ago", "ehi @marti @ago @ale @nessuno", now + 2);
    if (!c.ok) throw new Error("add");
    expect(notifyMentions(db, ref, c.comment, now + 2)).toEqual(["marti"]);
    // gita privata di gala: marti non la vede
    const ref3 = { type: "outing" as const, id: "o3" };
    const c3 = { id: "x3", user_id: "gala", body: "@marti" };
    expect(notifyMentions(db, ref3, c3, now)).toEqual([]);
  });

  it("limita i commenti per minuto", () => {
    const ref = { type: "outing" as const, id: "o2" };
    let last = true;
    for (let i = 0; i < COMMENT_RATE.max + 2; i++) last = addComment(db, ref, "spam", `m${i}`, now + 10).ok;
    expect(last).toBe(false);
  });

  it("batch commenti/kudos coincidono con i singoli", () => {
    setKudos(db, { type: "outing", id: "o1" }, "marti", now);
    const refs = [
      { type: "outing" as const, id: "o1" },
      { type: "outing" as const, id: "o2" },
    ];
    const k = kudosBatch(db, refs, "marti");
    expect(k.get("outing:o1")).toMatchObject({ count: 1, mine: true, recent: ["marti"] });
    const c = commentsBatch(db, refs);
    expect(c.get("outing:o1")!.count).toBeGreaterThanOrEqual(2);
    expect(c.get("outing:o1")!.latest.length).toBeLessThanOrEqual(3);
  });

  it("filtro gruppi e suggerimenti rispettano la privacy", () => {
    db.prepare(`INSERT INTO groups (id, name, type, description, created_by, created_at, updated_at) VALUES ('g1','G','friends','','ago',?,?)`).run(now, now);
    db.prepare(`INSERT INTO group_members (group_id, username, role, joined_at) VALUES ('g1','ago','admin',?),('g1','gala','member',?)`).run(now, now);
    const page = buildFeed(db, { viewer: "ago", filter: "groups" }, deps);
    // o3 è di gala ma 'participants': non visibile ad ago (non partecipa/gruppo non collegato)
    expect(page.items.map((i) => i.id)).not.toContain("o3");
    const sug = suggestPeople(db, "ago", deps);
    expect(sug.map((p) => p.username)).toContain("ale");
    expect(sug.map((p) => p.username)).not.toContain("gala");
    expect(sug.map((p) => p.username)).not.toContain("ago");
  });
});
