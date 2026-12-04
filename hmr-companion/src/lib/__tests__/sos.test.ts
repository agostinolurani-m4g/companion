import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addGroupMember, getDb, insertGroup, resetDbConnection, upsertAppUser } from "@/lib/db";
import { addEmergencyContact } from "@/lib/safety/contacts";
import {
  ackSosAlert,
  createSosAlert,
  getSosAlertFor,
  listActiveSosFor,
  resolveSosAlert,
  SOS_MAX_PER_HOUR,
  SOS_MIN_POSITION_INTERVAL_MS,
  updateSosPosition,
  validatePosition,
  validateSosMessage,
} from "@/lib/safety/sos";

describe("validazione SOS", () => {
  it("posizione", () => {
    expect(validatePosition({ lat: 46, lng: 11 }).ok).toBe(true);
    expect(validatePosition({ lat: 91, lng: 11 }).ok).toBe(false);
    expect(validatePosition({ lat: "x", lng: 11 }).ok).toBe(false);
    expect(validatePosition({ lat: null, lng: 11 }).ok).toBe(false);
    expect(validatePosition({ lat: 46, lng: 11, acc: -1 }).ok).toBe(false);
    expect(validatePosition({ lat: 46, lng: 11, alt: 99999 }).ok).toBe(false);
  });
  it("messaggio", () => {
    expect(validateSosMessage(undefined)).toEqual({ ok: true, value: "" });
    expect(validateSosMessage("  ciao ")).toEqual({ ok: true, value: "ciao" });
    expect(validateSosMessage("x".repeat(281)).ok).toBe(false);
    expect(validateSosMessage(5).ok).toBe(false);
  });
});

describe("allerta SOS su SQLite", () => {
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hmr-sos-"));
    process.env.HMR_DB_PATH = path.join(dir, "sos.db");
    resetDbConnection();
    getDb();
    for (const u of ["anna", "bruno", "carla", "estraneo"]) upsertAppUser({ username: u, password_hash: "x", role: "user", active: 1 });
    addEmergencyContact("anna", { name: "Bruno", app_username: "bruno" });
    addEmergencyContact("anna", { name: "Mamma", phone: "+393330000000" });
    insertGroup({ id: "g1", name: "Club", type: "club", created_by: "anna", created_at: 1, updated_at: 1 });
    addGroupMember({ group_id: "g1", username: "anna", role: "owner", joined_at: 1 });
    addGroupMember({ group_id: "g1", username: "carla", role: "member", joined_at: 1 });
    insertGroup({ id: "g2", name: "Altro", type: "club", created_by: "estraneo", created_at: 1, updated_at: 1 });
    addGroupMember({ group_id: "g2", username: "estraneo", role: "owner", joined_at: 1 });
  });
  afterAll(() => {
    resetDbConnection();
    delete process.env.HMR_DB_PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const T0 = 1_000_000_000_000;

  it("crea l'allerta e notifica solo contatti-app e gruppo scelto", () => {
    const r = createSosAlert("Anna", { lat: 46.5, lng: 11.3, alt: 2000, acc: 10, message: "aiuto", groupId: "g1" }, T0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.recipients.sort()).toEqual(["bruno", "carla"]);
    const n = getDb().prepare(`SELECT username, kind, href FROM user_notifications WHERE kind = 'sos' ORDER BY username`).all() as {
      username: string;
      kind: string;
      href: string;
    }[];
    expect(n.map((x) => x.username)).toEqual(["bruno", "carla"]);
    expect(n[0].href).toBe(`/v2/sos/alert/${r.alert.id}`);
  });

  it("un'allerta attiva alla volta; gruppo altrui rifiutato", () => {
    expect(createSosAlert("anna", { lat: 46, lng: 11 }, T0 + 1000)).toMatchObject({ ok: false, status: 409 });
    const bad = createSosAlert("bruno", { lat: 46, lng: 11, groupId: "g1" }, T0);
    expect(bad).toMatchObject({ ok: false, status: 400 });
  });

  it("lettura riservata ad autore e destinatari", () => {
    const { mine } = listActiveSosFor("anna", T0 + 5000);
    expect(mine).not.toBeNull();
    const id = mine!.id;
    expect(getSosAlertFor("estraneo", id)).toBeNull();
    expect(getSosAlertFor("bruno", id)?.role).toBe("recipient");
    expect(getSosAlertFor("anna", id)?.recipients).toHaveLength(2);
    expect(listActiveSosFor("carla", T0 + 5000).incoming).toHaveLength(1);
    expect(listActiveSosFor("estraneo", T0 + 5000).incoming).toHaveLength(0);
  });

  it("posizione con throttling, solo autore", () => {
    const id = listActiveSosFor("anna").mine!.id;
    expect(updateSosPosition("bruno", id, { lat: 1, lng: 1 }, T0 + 100_000)).toMatchObject({ ok: false, status: 404 });
    const early = updateSosPosition("anna", id, { lat: 46.6, lng: 11.4 }, T0 + 1000);
    expect(early).toMatchObject({ ok: true, throttled: true });
    const ok = updateSosPosition("anna", id, { lat: 46.6, lng: 11.4 }, T0 + SOS_MIN_POSITION_INTERVAL_MS + 1);
    expect(ok).toMatchObject({ ok: true });
    expect((ok as { throttled?: boolean }).throttled).toBeUndefined();
    expect(getSosAlertFor("anna", id)?.lat).toBe(46.6);
  });

  it("ack del destinatario notifica l'autore (una volta)", () => {
    const id = listActiveSosFor("anna").mine!.id;
    expect(ackSosAlert("estraneo", id)).toMatchObject({ ok: false, status: 404 });
    expect(ackSosAlert("bruno", id, T0 + 60_000)).toMatchObject({ ok: true });
    ackSosAlert("bruno", id, T0 + 70_000);
    const n = getDb().prepare(`SELECT COUNT(*) AS n FROM user_notifications WHERE kind = 'sos_ack' AND username = 'anna'`).get() as { n: number };
    expect(n.n).toBe(1);
    expect(getSosAlertFor("bruno", id)?.acked_at).toBe(T0 + 60_000);
  });

  it("solo l'autore chiude; poi nuova allerta, con limite di 3 all'ora", () => {
    const id = listActiveSosFor("anna").mine!.id;
    expect(resolveSosAlert("bruno", id)).toMatchObject({ ok: false, status: 404 });
    expect(resolveSosAlert("anna", id, T0 + 80_000)).toMatchObject({ ok: true });
    expect(getSosAlertFor("anna", id)?.status).toBe("resolved");
    expect(ackSosAlert("carla", id)).toMatchObject({ ok: false, status: 409 });
    // 2a e 3a allerta nell'ora, la 4a e' rifiutata
    for (let i = 0; i < SOS_MAX_PER_HOUR - 1; i++) {
      const c = createSosAlert("anna", { lat: 46, lng: 11 }, T0 + 90_000 + i * 1000);
      expect(c.ok).toBe(true);
      if (c.ok) resolveSosAlert("anna", c.alert.id, T0 + 91_000 + i * 1000);
    }
    expect(createSosAlert("anna", { lat: 46, lng: 11 }, T0 + 200_000)).toMatchObject({ ok: false, status: 429 });
    // dopo un'ora si puo' di nuovo
    expect(createSosAlert("anna", { lat: 46, lng: 11 }, T0 + 3_700_000).ok).toBe(true);
  });
});
