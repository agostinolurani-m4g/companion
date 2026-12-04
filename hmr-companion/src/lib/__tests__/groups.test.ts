import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addGroupMember, addOutingGroup, getDb, getGroupMember, insertGroup, insertGroupMessage, insertOuting, insertUserRoute, resetDbConnection } from "@/lib/db";
import {
  activeMentionQuery,
  applyMention,
  buildIcs,
  canGroup,
  canRemoveTarget,
  countUnread,
  extractMentions,
  icsEscape,
  icsFileName,
  icsFold,
  inviteExpiry,
  inviteLinkState,
  isPlausibleInviteToken,
  suggestMentions,
  unreadBadge,
} from "@/lib/groups-pure";
import {
  createInviteLink,
  deleteMessage,
  editMessage,
  hashInviteToken,
  isBlockedFromGroup,
  joinViaToken,
  listInviteLinks,
  listJoinRequests,
  listPublicGroups,
  markGroupRead,
  migrateGroups,
  notifyMentions,
  removeMember,
  requestJoin,
  resolveInviteToken,
  resolveJoinRequest,
  revokeInviteLink,
  setGroupSettings,
  setMeetingPoint,
  setMemberRole,
  setMuted,
  transferOwnership,
  unreadCounts,
  getMeetingPoints,
} from "@/lib/groups-server";
import { listNotifications } from "@/lib/notifications";
import { blockUser } from "@/lib/social-moderation";

describe("permessi dei ruoli", () => {
  it("canGroup: matrice owner/admin/member", () => {
    expect(canGroup(null, "view")).toBe(false);
    expect(canGroup("member", "post_message")).toBe(true);
    expect(canGroup("member", "invite")).toBe(false);
    expect(canGroup("admin", "invite")).toBe(true);
    expect(canGroup("admin", "promote_admin")).toBe(false);
    expect(canGroup("owner", "promote_admin")).toBe(true);
    expect(canGroup("admin", "delete_group")).toBe(false);
    expect(canGroup("owner", "delete_group")).toBe(true);
    expect(canGroup("owner", "leave")).toBe(false);
    expect(canGroup("admin", "leave")).toBe(true);
    expect(canGroup("admin", "delete_any_message")).toBe(true);
    expect(canGroup("member", "delete_any_message")).toBe(false);
    expect(canGroup("admin", "transfer_ownership")).toBe(false);
  });
  it("canRemoveTarget", () => {
    expect(canRemoveTarget("owner", "admin")).toBe(true);
    expect(canRemoveTarget("owner", "owner")).toBe(false);
    expect(canRemoveTarget("admin", "member")).toBe(true);
    expect(canRemoveTarget("admin", "admin")).toBe(false);
    expect(canRemoveTarget("member", "member")).toBe(false);
    expect(canRemoveTarget(null, "member")).toBe(false);
  });
});

describe("link d'invito (pure)", () => {
  it("scadenza e stato", () => {
    const now = 1_000_000;
    expect(inviteExpiry(now)).toBe(now + 7 * 86_400_000);
    expect(inviteExpiry(now, 1000)).toBe(now + 30 * 86_400_000);
    expect(inviteExpiry(now, 0)).toBe(now + 86_400_000);
    expect(inviteLinkState({ expires_at: now + 1, revoked_at: null }, now)).toBe("active");
    expect(inviteLinkState({ expires_at: now, revoked_at: null }, now)).toBe("expired");
    expect(inviteLinkState({ expires_at: now + 99, revoked_at: now }, now)).toBe("revoked");
  });
  it("token plausibile", () => {
    expect(isPlausibleInviteToken("a".repeat(32))).toBe(true);
    expect(isPlausibleInviteToken("corto")).toBe(false);
    expect(isPlausibleInviteToken("a".repeat(31) + "!")).toBe(false);
    expect(isPlausibleInviteToken(undefined)).toBe(false);
  });
});

describe("menzioni", () => {
  it("estrae e ignora email", () => {
    expect(extractMentions("ciao @Ale e @gala, scrivi a x@y.it")).toEqual(["ale", "gala"]);
  });
  it("query attiva sotto il cursore", () => {
    expect(activeMentionQuery("ciao @al", 8)).toEqual({ query: "al", start: 5 });
    expect(activeMentionQuery("ciao @", 6)).toEqual({ query: "", start: 5 });
    expect(activeMentionQuery("mail a@b", 8)).toBeNull();
    expect(activeMentionQuery("ciao @al e basta", 16)).toBeNull();
  });
  it("applica la menzione e sposta il cursore", () => {
    const r = applyMention("ciao @al!", 8, 5, "ale");
    expect(r.text).toBe("ciao @ale !");
    expect(r.caret).toBe(10);
  });
  it("suggerimenti: prima chi inizia, escluso chi non serve", () => {
    expect(suggestMentions(["gala", "ale", "marti", "alex"], "al", ["alex"])).toEqual(["ale", "gala"]);
    expect(suggestMentions(["ale", "gala"], "", ["ale"])).toEqual(["gala"]);
  });
});

describe(".ics", () => {
  const ev = { uid: "o1", title: "Gita; al lago, bella", date: "2026-12-05", time: "07:30", location: "Parcheggio, Via Roma", description: "riga1\nriga2" };
  it("escape e CRLF", () => {
    expect(icsEscape("a;b,c\\d\ne")).toBe("a\\;b\\,c\\\\d\\ne");
    const ics = buildIcs([ev], Date.UTC(2026, 11, 1, 10, 0, 0));
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "").includes("\n")).toBe(false);
    expect(ics).toContain("SUMMARY:Gita\\; al lago\\, bella");
    expect(ics).toContain("LOCATION:Parcheggio\\, Via Roma");
    expect(ics).toContain("DESCRIPTION:riga1\\nriga2");
    expect(ics).toContain("DTSTAMP:20261201T100000Z");
  });
  it("fuso Europe/Rome e durata", () => {
    const ics = buildIcs([ev], 0);
    expect(ics).toContain("BEGIN:VTIMEZONE");
    expect(ics).toContain("DTSTART;TZID=Europe/Rome:20261205T073000");
    expect(ics).toContain("DTEND;TZID=Europe/Rome:20261205T113000");
    const late = buildIcs([{ ...ev, time: "22:00", durationMin: 180 }], 0);
    expect(late).toContain("DTEND;TZID=Europe/Rome:20261206T010000");
  });
  it("giornata intera senza orario e data invalida saltata", () => {
    const ics = buildIcs([{ uid: "a", title: "Uscita", date: "2026-12-31" }, { uid: "b", title: "x", date: "boh" }], 0);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101");
    expect(ics).not.toContain("VTIMEZONE");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });
  it("piega le righe lunghe a 75 ottetti", () => {
    const folded = icsFold("SUMMARY:" + "è".repeat(80));
    for (const l of folded.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe("SUMMARY:" + "è".repeat(80));
  });
  it("nome file", () => {
    expect(icsFileName("Gita al Monte Bianco!")).toBe("Gita-al-Monte-Bianco.ics");
    expect(icsFileName("!!!")).toBe("uscita.ics");
  });
});

describe("non letti (pure)", () => {
  it("conta solo altrui, recenti e non nascosti", () => {
    const msgs = [
      { from_user: "ale", created_at: 10 },
      { from_user: "ale", created_at: 20 },
      { from_user: "me", created_at: 30 },
      { from_user: "bad", created_at: 40 },
    ];
    expect(countUnread(msgs, 10, "me", new Set(["bad"]))).toBe(1);
    expect(countUnread(msgs, 0, "me")).toBe(3);
  });
  it("badge", () => {
    expect(unreadBadge(0)).toBe("");
    expect(unreadBadge(4)).toBe("4");
    expect(unreadBadge(12)).toBe("9+");
  });
});

describe("gruppi su SQLite", () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hmr-groups-"));
    process.env.HMR_DB_PATH = path.join(dir, "groups.db");
    resetDbConnection();
    migrateGroups(getDb());
  });
  afterAll(() => {
    resetDbConnection();
    delete process.env.HMR_DB_PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const T0 = 1_800_000_000_000;
  const mk = (id: string, owner = "own", members: string[] = []) => {
    insertGroup({ id, name: `Gruppo ${id}`, type: "club", created_by: owner, created_at: T0, updated_at: T0 });
    addGroupMember({ group_id: id, username: owner, role: "owner", joined_at: T0 });
    for (const m of members) addGroupMember({ group_id: id, username: m, role: "member", joined_at: T0 });
  };

  it("migrazione idempotente", () => {
    migrateGroups(getDb());
    const cols = (getDb().prepare(`PRAGMA table_info(groups)`).all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain("visibility");
    expect(cols).toContain("join_mode");
  });

  it("ruoli: promozione, declassamento, trasferimento, notifica group_role", () => {
    const db = getDb();
    mk("g-roles", "own", ["ale", "gala"]);
    expect(setMemberRole(db, "g-roles", "ale", "gala", "admin", T0)).toMatchObject({ ok: false, status: 403 });
    expect(setMemberRole(db, "g-roles", "own", "ale", "admin", T0)).toEqual({ ok: true });
    expect(getGroupMember("g-roles", "ale")?.role).toBe("admin");
    expect(listNotifications(db, "ale").some((n) => n.kind === "group_role")).toBe(true);
    // admin non rimuove admin, ma rimuove member
    expect(removeMember(db, "g-roles", "ale", "own")).toMatchObject({ ok: false });
    expect(removeMember(db, "g-roles", "ale", "gala")).toEqual({ ok: true });
    // il proprietario non esce
    expect(removeMember(db, "g-roles", "own", "own")).toMatchObject({ ok: false, status: 400 });
    // trasferimento
    expect(transferOwnership(db, "g-roles", "ale", "own", T0)).toMatchObject({ ok: false, status: 403 });
    expect(transferOwnership(db, "g-roles", "own", "ghost", T0)).toMatchObject({ ok: false, status: 404 });
    expect(transferOwnership(db, "g-roles", "own", "ale", T0)).toEqual({ ok: true });
    expect(getGroupMember("g-roles", "ale")?.role).toBe("owner");
    expect(getGroupMember("g-roles", "own")?.role).toBe("admin");
    expect(listNotifications(db, "ale").filter((n) => n.kind === "group_role").length).toBe(2);
    // ora "own" (admin) può uscire
    expect(removeMember(db, "g-roles", "own", "own")).toEqual({ ok: true });
    expect(getGroupMember("g-roles", "own")).toBeUndefined();
  });

  it("link d'invito: hash, scadenza, revoca, blocchi", () => {
    const db = getDb();
    mk("g-link", "own", ["ale"]);
    expect(createInviteLink(db, "g-link", "ale", T0)).toMatchObject({ ok: false, status: 403 });
    const c = createInviteLink(db, "g-link", "own", T0);
    if (!c.ok) throw new Error("atteso ok");
    expect(c.expires_at).toBe(T0 + 7 * 86_400_000);
    // nel db solo l'hash
    const rows = db.prepare(`SELECT token_hash FROM group_invite_links WHERE group_id = 'g-link'`).all() as { token_hash: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toBe(hashInviteToken(c.token));
    expect(rows[0].token_hash).not.toContain(c.token);
    expect(listInviteLinks(db, "g-link", T0)).toHaveLength(1);

    expect(resolveInviteToken(db, c.token, T0 + 1000)).toMatchObject({ group_id: "g-link", member_count: 2 });
    expect(resolveInviteToken(db, c.token + "x", T0)).toBeNull();
    expect(resolveInviteToken(db, c.token, T0 + 8 * 86_400_000)).toBeNull(); // scaduto

    // bloccato da un admin: non entra
    blockUser(db, "own", "troll", T0);
    expect(isBlockedFromGroup(db, "g-link", "troll")).toBe(true);
    expect(joinViaToken(db, c.token, "troll", T0 + 10)).toMatchObject({ ok: false, status: 404 });
    expect(getGroupMember("g-link", "troll")).toBeUndefined();
    // chi ha bloccato l'admin: pure
    blockUser(db, "bob", "own", T0);
    expect(joinViaToken(db, c.token, "bob", T0 + 10)).toMatchObject({ ok: false });

    expect(joinViaToken(db, c.token, "nuovo", T0 + 10)).toEqual({ ok: true, group_id: "g-link" });
    expect(getGroupMember("g-link", "nuovo")?.role).toBe("member");

    // revoca
    expect(revokeInviteLink(db, "g-link", "ale", c.id, T0 + 20)).toMatchObject({ ok: false, status: 403 });
    expect(revokeInviteLink(db, "g-link", "own", c.id, T0 + 20)).toEqual({ ok: true });
    expect(resolveInviteToken(db, c.token, T0 + 30)).toBeNull();
    expect(joinViaToken(db, c.token, "altro", T0 + 30)).toMatchObject({ ok: false, status: 404 });
    expect(listInviteLinks(db, "g-link", T0 + 30)).toHaveLength(0);
  });

  it("scoperta e richieste di ingresso", () => {
    const db = getDb();
    mk("g-pub", "own", []);
    mk("g-priv", "own", []);
    expect(requestJoin(db, "g-pub", "zoe", "", T0)).toMatchObject({ ok: false, status: 404 }); // privato
    setGroupSettings(db, "g-pub", { visibility: "public", join_mode: "request" });
    setGroupSettings(db, "g-priv", { visibility: "private", join_mode: "open" });
    expect(db.prepare(`SELECT join_mode FROM groups WHERE id = 'g-priv'`).get()).toEqual({ join_mode: "invite" });

    const found = listPublicGroups(db, "zoe", { q: "g-pub" });
    expect(found.map((g) => g.id)).toEqual(["g-pub"]);
    expect(listPublicGroups(db, "zoe", { q: "g-priv" })).toHaveLength(0);
    expect(listPublicGroups(db, "zoe", { type: "trip" })).toHaveLength(0);
    expect(listPublicGroups(db, "zoe", { q: "100%" })).toHaveLength(0);

    expect(requestJoin(db, "g-pub", "zoe", "ciao!", T0)).toMatchObject({ ok: true, requested: true });
    expect(listPublicGroups(db, "zoe", { q: "g-pub" })[0].my_status).toBe("requested");
    expect(listJoinRequests(db, "g-pub")).toMatchObject([{ username: "zoe", message: "ciao!" }]);
    expect(listNotifications(db, "own").some((n) => n.kind === "group_join_request")).toBe(true);

    expect(resolveJoinRequest(db, "g-pub", "zoe", "zoe", true)).toMatchObject({ ok: false, status: 403 });
    expect(resolveJoinRequest(db, "g-pub", "own", "zoe", true, T0 + 5)).toEqual({ ok: true });
    expect(getGroupMember("g-pub", "zoe")?.role).toBe("member");
    expect(listNotifications(db, "zoe").some((n) => n.kind === "group_join_approved")).toBe(true);
    expect(listJoinRequests(db, "g-pub")).toHaveLength(0);

    // rifiuto
    requestJoin(db, "g-pub", "yan", "", T0);
    expect(resolveJoinRequest(db, "g-pub", "own", "yan", false, T0 + 6)).toEqual({ ok: true });
    expect(getGroupMember("g-pub", "yan")).toBeUndefined();

    // ingresso libero e solo su invito
    setGroupSettings(db, "g-pub", { join_mode: "open" });
    expect(requestJoin(db, "g-pub", "xia", "", T0)).toMatchObject({ ok: true, joined: true });
    setGroupSettings(db, "g-pub", { join_mode: "invite" });
    expect(requestJoin(db, "g-pub", "wu", "", T0)).toMatchObject({ ok: false, status: 403 });

    // bloccato: non vede il gruppo né entra
    setGroupSettings(db, "g-pub", { join_mode: "open" });
    blockUser(db, "own", "vil", T0);
    expect(listPublicGroups(db, "vil", { q: "g-pub" })).toHaveLength(0);
    expect(requestJoin(db, "g-pub", "vil", "", T0)).toMatchObject({ ok: false, status: 404 });
  });

  it("non letti per gruppo, menzioni, silenzia", () => {
    const db = getDb();
    mk("g-chat", "own", ["ale", "gala"]);
    const msg = (id: string, from: string, body: string, t: number) => insertGroupMessage({ id, group_id: "g-chat", from_user: from, body, created_at: t });
    msg("m0", "ale", "vecchio", T0 - 5); // prima dell'ingresso: non conta
    msg("m1", "ale", "ciao", T0 + 10);
    msg("m2", "gala", "hey", T0 + 20);
    msg("m3", "own", "mio", T0 + 30);
    expect(unreadCounts(db, "own")["g-chat"]).toBe(2);
    expect(unreadCounts(db, "ale")["g-chat"]).toBe(2); // gala + own
    markGroupRead(db, "g-chat", "own", T0 + 25);
    expect(unreadCounts(db, "own")["g-chat"]).toBeUndefined();
    markGroupRead(db, "g-chat", "own", T0 + 5); // non torna indietro
    msg("m4", "gala", "ancora", T0 + 40);
    expect(unreadCounts(db, "own")["g-chat"]).toBe(1);
    blockUser(db, "own", "gala", T0);
    expect(unreadCounts(db, "own")["g-chat"]).toBeUndefined();

    // menzioni
    const g = { id: "g-chat", name: "Gruppo chat" };
    setMuted(db, "g-chat", "gala", true);
    const n = notifyMentions(db, g, "own", "ciao @ale @gala @own @ghost", "m9", T0 + 50);
    expect(n).toEqual(["ale"]); // gala silenziata, own se stesso, ghost non membro
    expect(listNotifications(db, "ale").some((x) => x.kind === "group_mention")).toBe(true);
    setMuted(db, "g-chat", "gala", false);
    expect(notifyMentions(db, g, "ale", "@gala", "m10", T0 + 60)).toEqual(["gala"]);
    // bloccati: nessuna notifica (own ha bloccato gala)
    blockUser(db, "own", "gala", T0);
    expect(notifyMentions(db, g, "own", "@gala", "m11", T0 + 70)).toEqual([]);
  });

  it("modifica ed eliminazione messaggi", () => {
    const db = getDb();
    mk("g-edit", "own", ["ale", "gala"]);
    insertGroupMessage({ id: "e1", group_id: "g-edit", from_user: "ale", body: "uno", created_at: T0 });
    expect(editMessage(db, "g-edit", "e1", "gala", "x")).toMatchObject({ ok: false, status: 403 });
    expect(editMessage(db, "g-edit", "e1", "ale", "modificato", T0 + 5)).toMatchObject({ ok: true });
    expect(db.prepare(`SELECT body, edited_at FROM group_messages WHERE id = 'e1'`).get()).toEqual({ body: "modificato", edited_at: T0 + 5 });
    expect(deleteMessage(db, "g-edit", "e1", "gala")).toMatchObject({ ok: false, status: 403 });
    expect(deleteMessage(db, "g-edit", "e1", "own")).toEqual({ ok: true }); // owner elimina tutti
    insertGroupMessage({ id: "e2", group_id: "g-edit", from_user: "gala", body: "due", created_at: T0 });
    expect(deleteMessage(db, "g-edit", "e2", "gala")).toEqual({ ok: true });
    expect(deleteMessage(db, "g-edit", "e2", "gala")).toMatchObject({ ok: false, status: 404 });
  });

  it("ritrovo delle uscite", () => {
    const db = getDb();
    mk("g-out", "own", ["ale", "gala"]);
    insertUserRoute({ id: "r-out", owner: "ale", name: "R", activity: "hike", geojson: "{}", waypoints_json: "[]", length_km: 1, elev_gain_m: 1, elev_loss_m: 1, visibility: "private", created_at: T0, updated_at: T0 });
    insertOuting({ id: "o-out", route_id: "r-out", owner: "ale", title: "Gita", outing_date: "2026-12-05", status: "planned", created_at: T0, updated_at: T0 });
    addOutingGroup("o-out", "g-out");
    expect(setMeetingPoint(db, "g-out", "o-out", "gala", "Piazza")).toMatchObject({ ok: false, status: 403 });
    expect(setMeetingPoint(db, "g-out", "o-out", "ale", "  Parcheggio funivia  ", T0)).toEqual({ ok: true });
    expect(getMeetingPoints(db, "g-out")).toEqual({ "o-out": "Parcheggio funivia" });
    expect(setMeetingPoint(db, "g-out", "o-out", "own", "Bar centrale", T0 + 1)).toEqual({ ok: true }); // admin del gruppo
    expect(getMeetingPoints(db, "g-out")["o-out"]).toBe("Bar centrale");
    expect(setMeetingPoint(db, "g-out", "nope", "own", "x")).toMatchObject({ ok: false, status: 404 });
  });
});
