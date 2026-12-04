import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetDbConnection } from "@/lib/db";
import {
  addEmergencyContact,
  deleteEmergencyContact,
  listEmergencyContacts,
  listOwnersWithAppContact,
  MAX_EMERGENCY_CONTACTS,
  normalizePhone,
  validateEmergencyContact,
} from "@/lib/safety/contacts";

describe("validazione contatti di emergenza", () => {
  it("normalizza i telefoni", () => {
    expect(normalizePhone("+39 333 123 4567")).toBe("+393331234567");
    expect(normalizePhone("0041 79 123 45 67")).toBe("+41791234567");
    expect(normalizePhone("(02) 1234-567")).toBe("021234567");
    expect(normalizePhone("123")).toBeNull();
    expect(normalizePhone("abc12345678")).toBeNull();
  });
  it("richiede nome e almeno un canale", () => {
    expect(validateEmergencyContact({ name: "" }).ok).toBe(false);
    expect(validateEmergencyContact({ name: "Anna" }).ok).toBe(false);
    expect(validateEmergencyContact({ name: "Anna", email: "non-valida" }).ok).toBe(false);
    const v = validateEmergencyContact({ name: " Anna ", email: "Anna@Example.it", app_username: " Ale " });
    expect(v).toEqual({ ok: true, value: { name: "Anna", phone: null, email: "anna@example.it", app_username: "ale" } });
  });
});

describe("contatti di emergenza su SQLite", () => {
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hmr-contacts-"));
    process.env.HMR_DB_PATH = path.join(dir, "contacts.db");
    resetDbConnection();
  });
  afterAll(() => {
    resetDbConnection();
    delete process.env.HMR_DB_PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("aggiunge, elenca, limita ed elimina solo i propri", () => {
    const a = addEmergencyContact("Ago", { name: "Mamma", phone: "+39 333 0000000" }, 1);
    expect("id" in a).toBe(true);
    expect(addEmergencyContact("ago", { name: "Io", app_username: "AGO" })).toEqual({ error: "Non puoi aggiungere te stesso" });
    addEmergencyContact("ago", { name: "Ale", app_username: "ale" }, 2);
    expect(listEmergencyContacts("AGO").map((c) => c.name)).toEqual(["Mamma", "Ale"]);
    expect(listOwnersWithAppContact("ale")).toEqual(["ago"]);
    for (let i = 0; i < MAX_EMERGENCY_CONTACTS - 2; i++) addEmergencyContact("ago", { name: `C${i}`, email: `c${i}@x.it` }, 10 + i);
    expect(addEmergencyContact("ago", { name: "Troppi", email: "t@x.it" })).toEqual({ error: `Massimo ${MAX_EMERGENCY_CONTACTS} contatti` });
    const id = (a as { id: string }).id;
    expect(deleteEmergencyContact("altro", id)).toBe(false);
    expect(deleteEmergencyContact("ago", id)).toBe(true);
    expect(listEmergencyContacts("ago")).toHaveLength(MAX_EMERGENCY_CONTACTS - 1);
  });
});
