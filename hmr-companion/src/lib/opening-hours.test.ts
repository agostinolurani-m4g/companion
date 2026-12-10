import { describe, expect, it } from "vitest";
import { evaluateOpening, isItalianHoliday } from "./opening-hours";

/** Data locale Europe/Rome -> Date (inverno UTC+1 / estate UTC+2 gestiti passando offset esplicito). */
function rome(iso: string): Date {
  // iso "YYYY-MM-DDTHH:MM" in ora di Roma; calcola offset con Intl per correttezza.
  const [d, t] = iso.split("T");
  const guess = new Date(`${d}T${t}:00Z`);
  for (const off of [1, 2]) {
    const cand = new Date(guess.getTime() - off * 3600_000);
    const s = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(cand);
    if (s.replace(" ", "T") === iso) return cand;
  }
  throw new Error("data non valida " + iso);
}

// 2026-12-07 = lunedì, 2026-12-12 = sabato, 2026-12-13 = domenica
const MON_10 = rome("2026-12-07T10:00");

describe("evaluateOpening: base", () => {
  it("vuoto -> orari sconosciuti", () => {
    expect(evaluateOpening(null, MON_10)).toEqual({ state: "unknown", label: "Orari sconosciuti" });
    expect(evaluateOpening("   ", MON_10).label).toBe("Orari sconosciuti");
    expect(evaluateOpening(undefined, MON_10).state).toBe("unknown");
  });

  it("24/7", () => {
    expect(evaluateOpening("24/7", MON_10)).toEqual({ state: "open", label: "Aperto 24 ore" });
  });

  it("Mo-Su 00:00-24:00 equivale a 24 ore", () => {
    expect(evaluateOpening("Mo-Su 00:00-24:00", MON_10)).toEqual({ state: "open", label: "Aperto 24 ore" });
  });

  it("off / closed", () => {
    expect(evaluateOpening("off", MON_10).state).toBe("closed");
    expect(evaluateOpening("closed", MON_10).state).toBe("closed");
  });
});

describe("evaluateOpening: giorni e intervalli", () => {
  const oh = "Mo-Fr 08:00-12:30,15:00-19:30; Sa 08:00-12:00; Su off";

  it("aperto in mattinata", () => {
    expect(evaluateOpening(oh, MON_10)).toEqual({ state: "open", label: "Aperto · chiude alle 12:30" });
  });

  it("pausa pranzo: chiuso, riapre alle 15:00", () => {
    expect(evaluateOpening(oh, rome("2026-12-07T13:00"))).toEqual({ state: "closed", label: "Chiuso · apre alle 15:00" });
  });

  it("pomeriggio aperto fino alle 19:30", () => {
    expect(evaluateOpening(oh, rome("2026-12-07T16:00")).label).toBe("Aperto · chiude alle 19:30");
  });

  it("prima dell'apertura", () => {
    expect(evaluateOpening(oh, rome("2026-12-07T06:30")).label).toBe("Chiuso · apre alle 8:00");
  });

  it("sera: apre domani", () => {
    expect(evaluateOpening(oh, rome("2026-12-07T21:00")).label).toBe("Chiuso · apre domani alle 8:00");
  });

  it("sabato mattina aperto, sabato pomeriggio chiuso e apre lunedì", () => {
    expect(evaluateOpening(oh, rome("2026-12-12T09:00")).label).toBe("Aperto · chiude alle 12:00");
    expect(evaluateOpening(oh, rome("2026-12-12T14:00")).label).toBe("Chiuso · apre lunedì alle 8:00");
  });

  it("domenica off: chiuso oggi, apre domani", () => {
    expect(evaluateOpening(oh, rome("2026-12-13T11:00"))).toEqual({
      state: "closed",
      label: "Chiuso oggi · apre domani alle 8:00",
    });
  });

  it("liste di giorni e intervalli con giro (Sa-Mo)", () => {
    expect(evaluateOpening("Mo,We,Fr 09:00-10:00", rome("2026-12-09T09:30")).state).toBe("open");
    expect(evaluateOpening("Mo,We,Fr 09:00-10:00", rome("2026-12-08T09:30")).state).toBe("closed");
    expect(evaluateOpening("Sa-Mo 09:00-10:00", rome("2026-12-13T09:30")).state).toBe("open");
    expect(evaluateOpening("Sa-Mo 09:00-10:00", rome("2026-12-09T09:30")).state).toBe("closed");
  });

  it("regola successiva sovrascrive la precedente", () => {
    const o = "Mo-Su 09:00-18:00; We 10:00-12:00";
    expect(evaluateOpening(o, rome("2026-12-09T15:00")).state).toBe("closed");
    expect(evaluateOpening(o, rome("2026-12-09T11:00")).label).toBe("Aperto · chiude alle 12:00");
    expect(evaluateOpening(o, rome("2026-12-08T15:00")).state).toBe("open");
  });

  it("orari senza giorni valgono tutti i giorni", () => {
    expect(evaluateOpening("08:00-20:00", rome("2026-12-13T12:00")).state).toBe("open");
  });

  it("giorni non elencati sono chiusi", () => {
    expect(evaluateOpening("Mo-Fr 08:00-12:00", rome("2026-12-12T09:00")).state).toBe("closed");
  });
});

describe("evaluateOpening: oltre mezzanotte", () => {
  const oh = "Fr,Sa 18:00-02:00";
  it("venerdì sera aperto, chiude alle 2:00", () => {
    expect(evaluateOpening(oh, rome("2026-12-11T23:00"))).toEqual({ state: "open", label: "Aperto · chiude alle 2:00" });
  });
  it("sabato all'1:00 ancora aperto (dal venerdì)", () => {
    expect(evaluateOpening(oh, rome("2026-12-12T01:00")).label).toBe("Aperto · chiude alle 2:00");
  });
  it("domenica all'1:00 ancora aperto (dal sabato)", () => {
    expect(evaluateOpening(oh, rome("2026-12-13T01:00")).state).toBe("open");
  });
  it("lunedì all'1:00 chiuso", () => {
    expect(evaluateOpening(oh, rome("2026-12-14T01:00")).state).toBe("closed");
  });
  it("venerdì pomeriggio: apre alle 18:00", () => {
    expect(evaluateOpening(oh, rome("2026-12-11T15:00")).label).toBe("Chiuso · apre alle 18:00");
  });
  it("18:00-02:00 tutti i giorni", () => {
    expect(evaluateOpening("18:00-02:00", rome("2026-12-09T00:30")).state).toBe("open");
  });
});

describe("evaluateOpening: festivi", () => {
  it("PH off: Natale chiuso anche se feriale", () => {
    // 25/12/2026 = venerdì
    const o = "Mo-Su 08:00-20:00; PH off";
    expect(evaluateOpening(o, rome("2026-12-25T10:00")).state).toBe("closed");
    expect(evaluateOpening(o, rome("2026-12-24T10:00")).state).toBe("open");
  });
  it("PH con orari propri", () => {
    const o = "Mo-Fr 08:00-18:00; PH 09:00-12:00";
    expect(evaluateOpening(o, rome("2026-12-08T10:00")).state).toBe("open"); // 8/12 martedì, festivo
    expect(evaluateOpening(o, rome("2026-12-08T15:00")).state).toBe("closed");
    expect(evaluateOpening(o, rome("2026-12-09T15:00")).state).toBe("open");
  });
  it("Lunedì dell'Angelo 2026 = 6 aprile", () => {
    expect(isItalianHoliday(2026, 4, 6)).toBe(true);
    expect(isItalianHoliday(2026, 4, 7)).toBe(false);
    expect(evaluateOpening("Mo-Su 08:00-20:00; PH off", rome("2026-04-06T10:00")).state).toBe("closed");
  });
  it("Pasquetta 2027 = 29 marzo, 2025 = 21 aprile", () => {
    expect(isItalianHoliday(2027, 3, 29)).toBe(true);
    expect(isItalianHoliday(2025, 4, 21)).toBe(true);
  });
  it("festività fisse", () => {
    for (const [m, d] of [[1, 1], [1, 6], [4, 25], [5, 1], [6, 2], [8, 15], [11, 1], [12, 8], [12, 25], [12, 26]]) {
      expect(isItalianHoliday(2026, m!, d!)).toBe(true);
    }
    expect(isItalianHoliday(2026, 3, 3)).toBe(false);
  });
  it("selettore Mo-Fr,PH", () => {
    // domenica 1/11/2026 festivo
    expect(evaluateOpening("Mo-Fr,PH 09:00-13:00", rome("2026-11-01T10:00")).state).toBe("open");
    expect(evaluateOpening("Mo-Fr,PH 09:00-13:00", rome("2026-11-08T10:00")).state).toBe("closed");
  });
});

describe("evaluateOpening: fuso orario", () => {
  it("usa Europe/Rome di default", () => {
    // 07:30 UTC = 08:30 a Roma in inverno
    expect(evaluateOpening("08:00-09:00", new Date("2026-12-07T07:30:00Z")).state).toBe("open");
    expect(evaluateOpening("08:00-09:00", new Date("2026-12-07T07:30:00Z"), { timeZone: "UTC" }).state).toBe("closed");
  });
  it("ora legale", () => {
    // 07:30 UTC = 09:30 a Roma in estate
    expect(evaluateOpening("08:00-09:00", new Date("2026-07-07T07:30:00Z")).state).toBe("closed");
  });
});

describe("evaluateOpening: sintassi non supportata -> unknown", () => {
  const cases = [
    "Mo-Fr sunrise-sunset",
    "Jun-Aug Mo-Fr 08:00-12:00",
    'Mo-Fr 08:00-12:00 "su prenotazione"',
    "Mo-Fr 08:00-12:00 || \"telefonare\"",
    "Mo-Su 08:00+",
    "SH off",
    "Mo-Fr 08:00-12:00, Sa 09:00-10:00",
    "week 1-53 Mo 08:00-12:00",
    "Mo[1] 08:00-12:00",
    "2026 Dec 24 off",
    "pippo",
    "Mo-Fr",
    "25:00-26:00",
    "08:00-08:00",
  ];
  for (const c of cases) {
    it(`"${c}"`, () => {
      expect(evaluateOpening(c, MON_10)).toEqual({ state: "unknown", label: "Orari da verificare" });
    });
  }
});
