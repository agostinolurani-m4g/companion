import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTitleLabel,
  canReview,
  detectDocType,
  effectiveStatus,
  isBadgeVisible,
  isSafeDocName,
  shortBadgeLabel,
  validateCertificationInput,
  validateDocBytes,
  validateReviewNote,
  verifiedTooltip,
} from "@/lib/certifications";
import { getDb, resetDbConnection } from "@/lib/db";

const NOW = Date.parse("2026-06-15T10:00:00Z");
const base = { kind: "guida_alpina", issuer: "Collegio Guide Alpine Lombardia", region: "Lombardia", license_number: "1234" };

describe("certifications: validazione", () => {
  it("accetta una guida alpina valida", () => {
    const v = validateCertificationInput(base, NOW);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.value.title_label).toBe("Guida alpina (UIAGM/IFMGA)");
  });
  it("rifiuta tipo, campi e date non validi", () => {
    expect(validateCertificationInput({ ...base, kind: "boh" }, NOW).ok).toBe(false);
    expect(validateCertificationInput({ ...base, issuer: "" }, NOW).ok).toBe(false);
    expect(validateCertificationInput({ ...base, license_number: "x".repeat(41) }, NOW).ok).toBe(false);
    expect(validateCertificationInput({ ...base, valid_until: "2026-02-30" }, NOW).ok).toBe(false);
    expect(validateCertificationInput({ ...base, valid_until: "2026-01-01" }, NOW).ok).toBe(false);
    expect(validateCertificationInput({ ...base, valid_until: "2026-12-31" }, NOW).ok).toBe(true);
  });
  it("CAI richiede la sigla, maestro di sci la disciplina, altro la descrizione", () => {
    expect(validateCertificationInput({ ...base, kind: "istruttore_cai" }, NOW).ok).toBe(false);
    const cai = validateCertificationInput({ ...base, kind: "istruttore_cai", cai_title: "INSA" }, NOW);
    expect(cai.ok && cai.value.title_label).toBe("INSA CAI");
    expect(validateCertificationInput({ ...base, kind: "maestro_sci" }, NOW).ok).toBe(false);
    const sci = validateCertificationInput({ ...base, kind: "maestro_sci", discipline: "fondo" }, NOW);
    expect(sci.ok && sci.value.title_label).toBe("Maestro di sci fondo");
    expect(validateCertificationInput({ ...base, kind: "altro" }, NOW).ok).toBe(false);
    const alt = validateCertificationInput({ ...base, kind: "altro", title_label: "Istruttore canyoning" }, NOW);
    expect(alt.ok && alt.value.title_label).toBe("Istruttore canyoning");
  });
  it("etichette", () => {
    expect(buildTitleLabel("istruttore_cai", { cai_title: "altro" })).toBe("Titolato CAI");
    expect(shortBadgeLabel("istruttore_cai", "INSA")).toBe("INSA CAI");
    expect(shortBadgeLabel("guida_alpina", null)).toBe("Guida alpina");
  });
});

describe("certifications: stato e scadenza", () => {
  it("il titolo scaduto nasconde il badge", () => {
    expect(isBadgeVisible({ status: "approved", valid_until: null }, NOW)).toBe(true);
    expect(isBadgeVisible({ status: "approved", valid_until: "2026-06-15" }, NOW)).toBe(true);
    expect(isBadgeVisible({ status: "approved", valid_until: "2026-06-14" }, NOW)).toBe(false);
    expect(effectiveStatus({ status: "approved", valid_until: "2026-06-14" }, NOW)).toBe("expired");
    expect(isBadgeVisible({ status: "pending", valid_until: null }, NOW)).toBe(false);
    expect(isBadgeVisible({ status: "revoked", valid_until: null }, NOW)).toBe(false);
  });
  it("transizioni di revisione", () => {
    expect(canReview("pending", "approve")).toBe(true);
    expect(canReview("approved", "approve")).toBe(false);
    expect(canReview("approved", "revoke")).toBe(true);
    expect(canReview("pending", "revoke")).toBe(false);
    expect(validateReviewNote("reject", "").ok).toBe(false);
    expect(validateReviewNote("approve", "").ok).toBe(true);
  });
  it("tooltip dice cosa e quando", () => {
    expect(verifiedTooltip("INSA CAI", NOW, null)).toContain("Titolo verificato da Amaro Explore il 15 giugno 2026");
  });
});

describe("certifications: file", () => {
  const pad = (b: number[]) => new Uint8Array([...b, ...new Array(20).fill(0)]);
  it("riconosce i magic bytes", () => {
    expect(detectDocType(pad([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(detectDocType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.ext).toBe("png");
    expect(detectDocType(pad([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP")]))?.ext).toBe("webp");
    expect(detectDocType(pad([...Buffer.from("%PDF-1.7")]))?.ext).toBe("pdf");
    expect(detectDocType(pad([...Buffer.from("<script>alert(1)")]))).toBeNull();
    expect(validateDocBytes(new Uint8Array(9 * 1024 * 1024)).ok).toBe(false);
  });
  it("nome file sicuro solo uuid.ext", () => {
    expect(isSafeDocName("3f2b8c1e-5a4d-4e7b-9c10-1a2b3c4d5e6f.pdf")).toBe(true);
    expect(isSafeDocName("../x.pdf")).toBe(false);
    expect(isSafeDocName("a.pdf")).toBe(false);
  });
});

describe("certifications: server", () => {
  let dir: string;
  const prev = process.env.HMR_DB_PATH;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hmr-cert-"));
    process.env.HMR_DB_PATH = path.join(dir, "t.db");
    resetDbConnection();
    getDb();
  });
  afterAll(() => {
    resetDbConnection();
    if (prev === undefined) delete process.env.HMR_DB_PATH;
    else process.env.HMR_DB_PATH = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("ciclo richiesta, approvazione, documento cancellato, badge, revoca, limite pending", async () => {
    const s = await import("@/lib/certifications-server");
    const pdf = new Uint8Array([...Buffer.from("%PDF-1.7 test file")]);
    const saved = s.saveCertDocument(pdf);
    if ("error" in saved) throw new Error(saved.error);
    const abs = path.join(s.certDocsDir(), saved.name);
    expect(abs.startsWith(path.join(dir, "private"))).toBe(true);
    expect(fs.existsSync(abs)).toBe(true);

    const c = s.createCertification("Mario@x.it", base, saved.name);
    if ("error" in c) throw new Error(c.error);
    expect(s.listOwnCertifications("mario@x.it")[0]).not.toHaveProperty("license_number");
    expect(s.badgesForUsernames(["mario@x.it"])).toEqual({});

    expect(s.reviewCertification(c.id, "revoke", "admin@x.it", "").ok).toBe(false);
    const r = s.reviewCertification(c.id, "approve", "admin@x.it", "ok");
    expect(r.ok).toBe(true);
    expect(fs.existsSync(abs)).toBe(false);
    expect(s.getCertification(c.id)?.document_path).toBeNull();
    expect(s.badgesForUsernames(["mario@x.it"])["mario@x.it"][0].short).toBe("Guida alpina");
    expect(s.directoryProfessionals({ region: "lombardia" })).toHaveLength(1);
    expect(s.directoryProfessionals({ kind: "gae" })).toHaveLength(0);
    expect(s.publicCertificationsFor("mario@x.it")[0]).not.toHaveProperty("license_number");

    expect(s.reviewCertification(c.id, "revoke", "admin@x.it", "").ok).toBe(true);
    expect(s.badgesForUsernames(["mario@x.it"])).toEqual({});

    for (let i = 0; i < 3; i++) expect("error" in s.createCertification("luca@x.it", base, null)).toBe(false);
    expect("error" in s.createCertification("luca@x.it", base, null)).toBe(true);
    const rej = s.reviewCertification(s.listPendingCertifications()[0].id, "reject", "admin@x.it", "");
    expect(rej.ok).toBe(false);
  });
});
