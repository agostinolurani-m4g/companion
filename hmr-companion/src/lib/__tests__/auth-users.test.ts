import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionForEmail, hashPassword, hashToken, isAdminUser, isKnownHmrUser, verifyPasswordLogin } from "@/lib/auth";
import { deleteAuthSessionsForUser, getAuthSessionByTokenHash, listAppUsers, resetDbConnection, upsertAppUser } from "@/lib/db";

describe("utenti dell'app", () => {
  let dir: string;
  const reopen = (env: Record<string, string>) => {
    resetDbConnection();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hmr-auth-"));
    reopen({ HMR_DB_PATH: path.join(dir, "t.db"), HMR_ADMIN_USER: "", HMR_ADMIN_PASSWORD: "" });
  });
  afterEach(() => {
    resetDbConnection();
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("senza configurazione un database nuovo non ha utenti né accessi predefiniti", () => {
    expect(listAppUsers()).toEqual([]);
    for (const u of ["ago", "admin", ""]) {
      expect(isKnownHmrUser(u)).toBe(false);
      expect(isAdminUser(u)).toBe(false);
      expect(verifyPasswordLogin(u, "")).toBe(false);
    }
  });

  it("prima installazione: crea l'admin dalle variabili d'ambiente", () => {
    reopen({ HMR_ADMIN_USER: "Capo", HMR_ADMIN_PASSWORD: "prima-password" });
    expect(verifyPasswordLogin("capo", "prima-password")).toBe(true);
    expect(isAdminUser("capo")).toBe(true);
  });

  it("gli utenti già registrati restano, le variabili vengono ignorate", () => {
    upsertAppUser({ username: "anna", password_hash: hashPassword("segreta"), role: "user", active: 1 });
    reopen({ HMR_ADMIN_PASSWORD: "altra" });
    expect(listAppUsers().map((u) => u.username)).toEqual(["anna"]);
    expect(verifyPasswordLogin("anna", "segreta")).toBe(true);
    expect(verifyPasswordLogin("anna", "sbagliata")).toBe(false);
    upsertAppUser({ username: "anna", password_hash: hashPassword("segreta"), role: "user", active: 0 });
    expect(verifyPasswordLogin("anna", "segreta")).toBe(false);
  });

  it("chiude le sessioni del solo utente indicato, tranne quella da tenere", () => {
    const now = Date.now();
    const open = (u: string) => hashToken(createSessionForEmail(u, now).token);
    const [a1, a2, b] = [open("anna"), open("anna"), open("bea")];
    deleteAuthSessionsForUser("anna", a2);
    expect([a1, a2, b].map((h) => Boolean(getAuthSessionByTokenHash(h)))).toEqual([false, true, true]);
    deleteAuthSessionsForUser("anna");
    expect([a2, b].map((h) => Boolean(getAuthSessionByTokenHash(h)))).toEqual([false, true]);
  });
});
