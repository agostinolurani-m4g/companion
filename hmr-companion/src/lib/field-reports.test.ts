import { describe, expect, it } from "vitest";
import {
  formatReportDetails,
  reportStatusInfo,
  sortKindsForSport,
  validateReportCoords,
  validateReportDescription,
  validateReportDetails,
  FIELD_REPORT_KINDS,
  distanceMeters,
} from "./field-reports";

describe("sortKindsForSport", () => {
  it("contiene tutti i tipi una volta, other ultimo", () => {
    const l = sortKindsForSport("ski");
    expect([...l].sort()).toEqual([...FIELD_REPORT_KINDS].sort());
    expect(l[l.length - 1]).toBe("other");
  });
  it("sci: valanga e neve prima di strada chiusa", () => {
    const l = sortKindsForSport("ski");
    expect(l.indexOf("avalanche")).toBeLessThan(l.indexOf("road_closed"));
    expect(l.indexOf("cornice")).toBeLessThan(l.indexOf("ferrata_damage"));
    expect(l[0]).toBe("avalanche");
  });
  it("bici da strada: strada prima di valanga", () => {
    const l = sortKindsForSport("road");
    expect(l.indexOf("road_closed")).toBeLessThan(l.indexOf("avalanche"));
  });
  it("senza sport: ordine canonico", () => {
    expect(sortKindsForSport()[0]).toBe("avalanche");
  });
});

describe("validateReportDetails", () => {
  it("accetta dettagli validi e normalizza i numeri", () => {
    const r = validateReportDetails("avalanche", { size: "2", aspect: "NE", elevation_m: "2350.4", trigger: "human" });
    expect(r).toEqual({ ok: true, details: { size: "2", aspect: "NE", elevation_m: 2350, trigger: "human" } });
  });
  it("null/vuoto = nessun dettaglio", () => {
    expect(validateReportDetails("ice", null)).toEqual({ ok: true, details: null });
    expect(validateReportDetails("ice", { where: "" })).toEqual({ ok: true, details: null });
  });
  it("rifiuta chiavi, valori e range non ammessi", () => {
    expect(validateReportDetails("ice", { foo: "x" }).ok).toBe(false);
    expect(validateReportDetails("avalanche", { aspect: "XX" }).ok).toBe(false);
    expect(validateReportDetails("avalanche", { elevation_m: 9000 }).ok).toBe(false);
    expect(validateReportDetails("other", { a: 1 }).ok).toBe(false);
    expect(validateReportDetails("ice", [1]).ok).toBe(false);
  });
});

describe("formatReportDetails", () => {
  it("etichette leggibili", () => {
    expect(formatReportDetails("avalanche", { size: "3", trigger: "natural", elevation_m: 2100 })).toEqual([
      { label: "Dimensione", value: "D3" },
      { label: "Quota", value: "2100 m" },
      { label: "Distacco", value: "Spontaneo" },
    ]);
  });
});

describe("validazione base", () => {
  it("coordinate", () => {
    expect(validateReportCoords(11, 46)).toBeNull();
    expect(validateReportCoords(200, 46)).not.toBeNull();
    expect(validateReportCoords(11, NaN)).not.toBeNull();
    expect(validateReportCoords("11", 46)).not.toBeNull();
  });
  it("descrizione", () => {
    expect(validateReportDescription("  ciao ")).toEqual({ ok: true, value: "ciao" });
    expect(validateReportDescription("x".repeat(501)).ok).toBe(false);
    expect(validateReportDescription(5).ok).toBe(false);
  });
});

describe("reportStatusInfo", () => {
  const now = 1_000_000_000;
  it("attiva con scadenza", () => {
    const s = reportStatusInfo({ status: "active", verified: false, expires_at: now + 5 * 3600_000, confirmation_count: 0 }, now);
    expect(s.key).toBe("active");
    expect(s.expiresLabel).toBe("scade tra 5 h");
  });
  it("verificata con ultima conferma", () => {
    const s = reportStatusInfo(
      { status: "active", verified: true, expires_at: null, confirmation_count: 2, last_confirmed_at: now - 30 * 60_000 },
      now,
    );
    expect(s.key).toBe("verified");
    expect(s.lastConfirmLabel).toBe("ultima conferma 30 min fa");
  });
  it("risolta e scaduta", () => {
    expect(reportStatusInfo({ status: "resolved", verified: false, expires_at: null, confirmation_count: 0 }, now).key).toBe("resolved");
    expect(reportStatusInfo({ status: "active", verified: false, expires_at: now - 1, confirmation_count: 0 }, now).key).toBe("expired");
  });
});

describe("distanceMeters", () => {
  it("~111 km per un grado di latitudine", () => {
    expect(Math.round(distanceMeters({ lng: 0, lat: 0 }, { lng: 0, lat: 1 }) / 1000)).toBe(111);
  });
});
