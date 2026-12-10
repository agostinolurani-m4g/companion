import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, resetDbConnection } from "@/lib/db";

// I record sui segmenti sono dietro il flag: qui testiamo la funzione accesa.
vi.mock("@/lib/features", () => ({ FEATURES: { segments: true } }));
import { buildFeed } from "@/lib/feed/feed";
import {
  autolink,
  commentsLabel,
  compareFeed,
  decodeCursor,
  encodeCursor,
  kudosSummaryText,
  mergeFeed,
  normalizeCommentBody,
  previewPoints,
} from "@/lib/feed/pure";
import {
  addComment,
  canViewItem,
  deleteComment,
  kudosFor,
  listComments,
  listKudos,
  notifyComment,
  setKudos,
  syncKudosNotification,
} from "@/lib/feed/store";
import type { FeedPerson } from "@/lib/feed/types";

describe("feed: cursore e merge", () => {
  const mk = (type: string, id: string, at: number) => ({ key: `${type}:${id}`, at });

  it("codifica e decodifica il cursore", () => {
    const c = { at: 1700000000000, key: "outing:abc-1" };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor("")).toBeNull();
    expect(decodeCursor("xx~a")).toBeNull();
    expect(decodeCursor("12")).toBeNull();
    expect(decodeCursor("-5~a")).toBeNull();
  });

  it("ordina dal più recente e usa la chiave come spareggio", () => {
    const items = [mk("a", "1", 10), mk("b", "1", 30), mk("a", "2", 30)].sort(compareFeed);
    expect(items.map((i) => i.key)).toEqual(["b:1", "a:2", "a:1"]);
  });

  it("unisce le sorgenti, toglie doppioni e pagina col cursore", () => {
    const l1 = [mk("outing", "1", 50), mk("outing", "2", 30), mk("outing", "3", 10)];
    const l2 = [mk("highlight", "1", 40), mk("outing", "1", 50)];
    const p1 = mergeFeed([l1, l2], 2);
    expect(p1.items.map((i) => i.key)).toEqual(["outing:1", "highlight:1"]);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = mergeFeed([l1, l2], 2, decodeCursor(p1.nextCursor));
    expect(p2.items.map((i) => i.key)).toEqual(["outing:2", "outing:3"]);
    expect(p2.nextCursor).toBeNull();
  });

  it("a parità di momento il cursore non perde né ripete elementi", () => {
    const l = [mk("o", "c", 5), mk("o", "b", 5), mk("o", "a", 5)];
    const p1 = mergeFeed([l], 1);
    const p2 = mergeFeed([l], 1, decodeCursor(p1.nextCursor));
    const p3 = mergeFeed([l], 1, decodeCursor(p2.nextCursor));
    expect([p1, p2, p3].flatMap((p) => p.items.map((i) => i.key))).toEqual(["o:c", "o:b", "o:a"]);
    expect(p3.nextCursor).toBeNull();
  });
});

describe("feed: autolink e testi", () => {
  it("riconosce gli URL e toglie la punteggiatura finale", () => {
    const parts = autolink("Guarda https://example.com/a?b=1, poi (http://x.org/foo) ok.");
    expect(parts.filter((p) => p.type === "link").map((p) => (p as { href: string }).href)).toEqual([
      "https://example.com/a?b=1",
      "http://x.org/foo",
    ]);
    expect(parts.map((p) => p.text).join("")).toBe("Guarda https://example.com/a?b=1, poi (http://x.org/foo) ok.");
  });

  it("tiene la parentesi finale se bilanciata e ignora schemi non http", () => {
    const parts = autolink("https://it.wikipedia.org/wiki/Monte_(cima) e javascript:alert(1) e ftp://x.y");
    const links = parts.filter((p) => p.type === "link");
    expect(links).toHaveLength(1);
    expect((links[0] as { href: string }).href).toBe("https://it.wikipedia.org/wiki/Monte_(cima)");
  });

  it("testo senza link resta testo (HTML non interpretato)", () => {
    expect(autolink("<b>ciao</b>")).toEqual([{ type: "text", text: "<b>ciao</b>" }]);
  });

  it("normalizza il corpo del commento", () => {
    expect(normalizeCommentBody("  ciao  \r\n\r\n\r\n\r\nmondo  ", 100)).toBe("ciao\n\nmondo");
    expect(normalizeCommentBody("x".repeat(20), 5)).toBe("xxxxx");
  });

  it("testo di aggregazione dei complimenti", () => {
    expect(kudosSummaryText([], 0)).toBe("");
    expect(kudosSummaryText(["Marco"], 1)).toBe("Marco");
    expect(kudosSummaryText(["Marco", "Anna"], 2)).toBe("Marco e Anna");
    expect(kudosSummaryText(["Marco", "Anna", "Gigi"], 4)).toBe("Marco e altri 3");
    expect(commentsLabel(0)).toBe("Commenta");
    expect(commentsLabel(1)).toBe("1 commento");
    expect(commentsLabel(3)).toBe("3 commenti");
  });

  it("anteprima del tracciato: ≤ N punti, dentro 0..100", () => {
    const line: [number, number][] = Array.from({ length: 500 }, (_, i) => [9 + i * 0.001, 46 + Math.sin(i / 20) * 0.01]);
    const p = previewPoints(line, 40)!;
    expect(p.length).toBeLessThanOrEqual(42);
    for (const [x, y] of p) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(100);
    }
    expect(previewPoints([[1, 1]])).toBeNull();
    expect(previewPoints([[1, 1], [1, 1]])).toBeNull();
  });
});

describe("feed: SQLite (DB temporaneo)", () => {
  let dir: string;
  let db: Database.Database;
  const now = Date.parse("2026-11-20T10:00:00Z");
  const deps = {
    label: (u: string): FeedPerson => ({ username: u, display_name: u.toUpperCase(), avatar_url: null }),
    photoUrl: (p: string | null | undefined) => (p ? `/photo/${p}` : null),
  };

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hmr-feed-"));
    process.env.HMR_DB_PATH = path.join(dir, "feed.db");
    resetDbConnection();
    db = getDb();

    const route = (id: string, owner: string, vis: string) =>
      db
        .prepare(
          `INSERT INTO user_routes (id, owner, name, activity, geojson, length_km, elev_gain_m, visibility, created_at, updated_at)
           VALUES (?, ?, ?, 'hike', ?, 12.5, 800, ?, ?, ?)`,
        )
        .run(id, owner, `Percorso ${id}`, JSON.stringify({ type: "LineString", coordinates: [[9, 46], [9.01, 46.01], [9.02, 46.0]] }), vis, now, now);
    route("r-pub", "ale", "public");
    route("r-priv", "ale", "private");
    const outing = (id: string, owner: string, routeId: string, vis: string, status: string, story: string, at: number) =>
      db
        .prepare(
          `INSERT INTO outings (id, route_id, owner, title, notes, status, story, visibility, created_at, updated_at)
           VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)`,
        )
        .run(id, routeId, owner, `Gita ${id}`, status, story, vis, at, at);
    outing("o-pub", "ale", "r-pub", "public", "done", "Bellissima", now - 1000);
    outing("o-priv", "ale", "r-priv", "participants", "done", "Solo per noi", now - 2000);
    outing("o-plan", "ale", "r-pub", "public", "planned", "", now - 3000);
    outing("o-noreport", "ale", "r-pub", "public", "done", "", now - 4000);
    outing("o-me", "ago", "r-pub", "public", "done", "Mia", now - 5000);
    db.prepare(`INSERT INTO outing_participants (outing_id, username) VALUES ('o-priv','marti')`).run();
    db.prepare(`INSERT INTO user_follows (follower, following, created_at) VALUES ('ago','ale',?)`).run(now);
    db.prepare(`INSERT INTO user_follows (follower, following, created_at) VALUES ('babbo','ale',?)`).run(now);

    db.prepare(
      `INSERT INTO highlights (id, owner, name, tip, sport, lat, lng, created_at, updated_at) VALUES ('h1','ale','Belvedere','Al tramonto','',46,9,?,?)`,
    ).run(now - 500, now - 500);

    db.prepare(
      `INSERT INTO segments (id, owner, name, sport, geojson, length_m, bbox_w, bbox_s, bbox_e, bbox_n, visibility, created_at)
       VALUES ('s1','ale','Salita','hike','{}',1000,9,46,9.1,46.1,'public',?)`,
    ).run(now);
    const eff = (id: string, owner: string, provider: string, publicOk: number, el: number, at: number) =>
      db
        .prepare(
          `INSERT INTO segment_efforts (id, segment_id, activity_id, owner, provider, public_ok, start_time, elapsed_s, created_at)
           VALUES (?, 's1', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, `act-${id}`, owner, provider, publicOk, at, el, at);
    eff("e-pub", "ale", "upload", 1, 600, now - 100);
    eff("e-strava", "ale", "strava", 0, 500, now - 50);
    eff("e-slow", "ale", "upload", 1, 700, now - 200);
  });

  afterAll(() => {
    resetDbConnection();
    delete process.env.HMR_DB_PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("feed 'tutti': gite fatte con resoconto, highlight e PR; niente Strava né gite private altrui", () => {
    const page = buildFeed(db, { viewer: "ago", filter: "all" }, deps);
    const keys = page.items.map((i) => i.key);
    expect(keys).toContain("outing:o-pub");
    expect(keys).toContain("outing:o-me");
    expect(keys).toContain("highlight:h1");
    expect(keys).toContain("segment_effort:e-pub");
    expect(keys).not.toContain("outing:o-priv");
    expect(keys).not.toContain("outing:o-plan");
    expect(keys).not.toContain("outing:o-noreport");
    expect(keys).not.toContain("segment_effort:e-strava");
    expect(keys).not.toContain("segment_effort:e-slow");
    // ordinato dal più recente
    const ats = page.items.map((i) => i.at);
    expect([...ats].sort((a, b) => b - a)).toEqual(ats);
    // anteprima del tracciato per la gita senza foto (percorso pubblico)
    expect(page.items.find((i) => i.key === "outing:o-pub")?.preview?.length).toBeGreaterThan(1);
    expect(page.items.find((i) => i.key === "segment_effort:e-pub")?.kind_label).toBe("Corona sul segmento");
  });

  it("filtri Seguiti / Io / sport e paginazione", () => {
    const following = buildFeed(db, { viewer: "ago", filter: "following" }, deps);
    expect(following.items.every((i) => i.owner.username === "ale")).toBe(true);
    const me = buildFeed(db, { viewer: "ago", filter: "me" }, deps);
    expect(me.items.map((i) => i.key)).toEqual(["outing:o-me"]);
    // con filtro sport restano solo i contenuti di quello sport (gli highlight "per tutti" compaiono sempre)
    expect(buildFeed(db, { viewer: "ago", filter: "all", sport: "mtb" }, deps).items.map((i) => i.key)).toEqual(["highlight:h1"]);

    const p1 = buildFeed(db, { viewer: "ago", filter: "all", limit: 2 }, deps);
    expect(p1.items).toHaveLength(2);
    expect(p1.next_cursor).not.toBeNull();
    const p2 = buildFeed(db, { viewer: "ago", filter: "all", limit: 2, cursor: p1.next_cursor }, deps);
    const seen = [...p1.items, ...p2.items].map((i) => i.key);
    expect(new Set(seen).size).toBe(seen.length);
    const full = buildFeed(db, { viewer: "ago", filter: "all", limit: 40 }, deps).items.map((i) => i.key);
    expect(seen).toEqual(full.slice(0, seen.length));
  });

  it("gita non pubblica visibile solo a chi partecipa", () => {
    expect(buildFeed(db, { viewer: "marti", filter: "all" }, deps).items.map((i) => i.key)).toContain("outing:o-priv");
    expect(canViewItem(db, "outing", "o-priv", "marti")).toBe(true);
    expect(canViewItem(db, "outing", "o-priv", "ago")).toBe(false);
    expect(canViewItem(db, "outing", "o-plan", "ale")).toBe(false);
    expect(canViewItem(db, "outing", "o-pub", "ago")).toBe(true);
    expect(canViewItem(db, "segment_effort", "e-strava", "ago")).toBe(false);
    expect(canViewItem(db, "segment_effort", "e-strava", "ale")).toBe(true);
    expect(canViewItem(db, "highlight", "nope", "ago")).toBe(false);
  });

  it("complimenti: alterna, conta, notifica aggregata senza auto-notifiche", () => {
    const ref = { type: "outing" as const, id: "o-pub" };
    expect(setKudos(db, ref, "ago", now)).toBe(true);
    expect(setKudos(db, ref, "ago", now, true)).toBe(true); // idempotente
    expect(kudosFor(db, [ref], "ago").get("outing:o-pub")).toMatchObject({ count: 1, mine: true });
    syncKudosNotification(db, ref, "ago", now, (u) => u.toUpperCase());
    setKudos(db, ref, "babbo", now + 1);
    setKudos(db, ref, "marti", now + 2);
    setKudos(db, ref, "gala", now + 3);
    syncKudosNotification(db, ref, "gala", now + 3, (u) => u.toUpperCase());
    const n = db.prepare(`SELECT title, body, kind FROM user_notifications WHERE username = 'ale' AND dedup_key = 'kudos:outing:o-pub'`).all() as {
      title: string; body: string; kind: string;
    }[];
    expect(n).toHaveLength(1);
    expect(n[0].title).toBe("Complimenti da GALA e altri 3");
    expect(n[0].kind).toBe("kudos");
    // il proprietario che si fa i complimenti non genera notifiche
    setKudos(db, ref, "ale", now + 4);
    syncKudosNotification(db, ref, "ale", now + 4);
    expect(listKudos(db, ref)).toHaveLength(5);
    // togliendo tutti gli altri la notifica sparisce
    for (const u of ["ago", "babbo", "marti", "gala"]) setKudos(db, ref, u, now + 5, false);
    syncKudosNotification(db, ref, "ago", now + 5);
    expect(db.prepare(`SELECT COUNT(*) AS c FROM user_notifications WHERE dedup_key = 'kudos:outing:o-pub'`).get()).toEqual({ c: 0 });
  });

  it("commenti: validazione, ordine, cancellazione e notifiche", () => {
    const ref = { type: "highlight" as const, id: "h1" };
    expect(addComment(db, ref, "ago", "   ", now).ok).toBe(false);
    expect(addComment(db, ref, "ago", "x".repeat(1001), now).ok).toBe(false);
    const a = addComment(db, ref, "ago", "Bel posto https://example.com", now);
    const b = addComment(db, ref, "marti", "Concordo", now + 10);
    const own = addComment(db, ref, "ale", "Grazie!", now + 20);
    if (!a.ok || !b.ok || !own.ok) throw new Error("insert");
    expect(listComments(db, ref).map((c) => c.body)).toEqual(["Bel posto https://example.com", "Concordo", "Grazie!"]);

    notifyComment(db, ref, a.comment, now, (u) => u.toUpperCase());
    notifyComment(db, ref, own.comment, now + 20); // autore = proprietario: nessuna notifica
    const rows = db.prepare(`SELECT title, kind FROM user_notifications WHERE username = 'ale' AND kind = 'comment'`).all() as { title: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('AGO ha commentato "Belvedere"');

    // un terzo non può cancellare; autore e proprietario dell'elemento sì
    expect(deleteComment(db, a.comment.id, "babbo", now)).toBe("forbidden");
    expect(deleteComment(db, a.comment.id, "ago", now)).toBe("ok");
    expect(deleteComment(db, a.comment.id, "ago", now)).toBe("notfound");
    expect(deleteComment(db, b.comment.id, "ale", now)).toBe("ok");
    expect(listComments(db, ref).map((c) => c.body)).toEqual(["Grazie!"]);
    expect(db.prepare(`SELECT COUNT(*) AS c FROM user_notifications WHERE dedup_key = ?`).get(`comment:${a.comment.id}`)).toEqual({ c: 0 });
  });

  it("il feed riporta conteggi e ultimi commenti", () => {
    const ref = { type: "segment_effort" as const, id: "e-pub" };
    setKudos(db, ref, "ago", now);
    addComment(db, ref, "ago", "uno", now + 1);
    addComment(db, ref, "ale", "due", now + 2);
    const it = buildFeed(db, { viewer: "ago", filter: "all" }, deps).items.find((i) => i.key === "segment_effort:e-pub")!;
    expect(it.kudos).toMatchObject({ count: 1, mine: true });
    expect(it.comments_count).toBe(2);
    expect(it.comments_latest.map((c) => [c.body, c.can_delete])).toEqual([
      ["uno", true],
      ["due", false],
    ]);
  });
});
