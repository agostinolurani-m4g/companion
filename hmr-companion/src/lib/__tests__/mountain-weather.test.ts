import { describe, expect, it } from "vitest";
import { bulletinProvidersFor } from "@/lib/mountain-weather/live";
import { parseBolzanoWeather, romeLocalToEpoch } from "@/lib/mountain-weather/providers/bolzano";
import {
  MA_COUNTRIES,
  maCountriesForPoint,
  parseMeteoAlarmCountry,
  pointInCapPolygon,
  warningsForPoint,
  type MaCountry,
} from "@/lib/mountain-weather/providers/meteoalarm";

const NOW = Date.parse("2026-11-28T10:00:00Z");
const country = (id: string) => MA_COUNTRIES.find((c) => c.id === id) as MaCountry;

// frammento ridotto della risposta reale di https://tourism.opendatahub.com/v1/Weather?language=it
const BZ = {
  Date: "2026-12-03T11:00:00",
  EvolutionTitle: "Soleggiato con clima invernale",
  Evolution: "Anche sabato proseguirà il tempo soleggiato.\r\nDomenica ancora molto soleggiato e freddo.",
  Language: "it",
  Conditions: [
    {
      Date: "2026-12-03T11:00:00",
      Title: "Molto soleggiato",
      WeatherDesc: "Tempo soleggiato con qualche nube alta in transito.",
      WeatherCondition: "L'alta pressione determinerà ancora le condizioni meteorologiche.",
      Temperatures: "Temperature massime tra 1° in Alta Val d'Isarco e 7° in Val d'Adige.",
    },
  ],
  Mountain: [
    {
      Date: "2026-12-03T00:00:00",
      Title: "Sole e nubi alte",
      WeatherDesc: "Ancora buone condizioni in montagna.",
      Conditions: "L'alta pressione determinerà ancora le condizioni meteorologiche garantendo tempo stabile.",
      NorthDesc: "Poco nuvoloso",
      SouthDesc: "Sereno",
      WindDesc: "debole da nordest",
      Zerolimit: "3000",
      Temp2000: 4,
      Temp3000: 0,
      Temp4000: -6,
    },
  ],
  LicenseInfo: { License: "CC0", LicenseHolder: "https://weather.services.siag.it/", ClosedData: false },
};

function atWarning(id: string, emma: string, area: string, extra: Record<string, unknown> = {}) {
  return {
    alert: {
      identifier: id,
      msgType: "Alert",
      status: "Actual",
      sent: "2026-11-28T09:39:33+01:00",
      info: [
        {
          language: "en-GB",
          area: [{ areaDesc: area, geocode: [{ valueName: "EMMA_ID", value: emma }] }],
          headline: "Coldwarning",
          description: "Enhanced cold stress must be expected.",
          onset: "2026-11-28T00:00:00+01:00",
          expires: "2026-11-28T23:59:59+01:00",
          senderName: "GeoSphere Austria",
          parameter: [
            { valueName: "awareness_level", value: "2; yellow; Moderate" },
            { valueName: "awareness_type", value: "6; low-temperature" },
          ],
        },
        {
          language: "de-DE",
          area: [{ areaDesc: area, geocode: [{ valueName: "EMMA_ID", value: emma }] }],
          headline: "Kältewarnung",
          description: "Es ist mit erhöhter Kältebelastung zu rechnen.",
          onset: "2026-11-28T00:00:00+01:00",
          expires: "2026-11-28T23:59:59+01:00",
          senderName: "GeoSphere Austria",
          parameter: [
            { valueName: "awareness_level", value: "2; yellow; Moderate" },
            { valueName: "awareness_type", value: "6; low-temperature" },
          ],
        },
      ],
      ...extra,
    },
  };
}

describe("parseBolzanoWeather", () => {
  const b = parseBolzanoWeather(BZ)!;
  it("estrae sezioni, lingua e licenza", () => {
    expect(b.provider.id).toBe("bolzano");
    expect(b.language).toBe("it");
    expect(b.license).toBe("CC0 1.0");
    expect(b.sections.map((s) => s.title.split(" ")[0])).toEqual(["Montagna", "Evoluzione", "Valli"]);
    expect(b.sections[0].text).toContain("Zero termico: 3000 m");
    expect(b.sections[0].text).toContain("2000 m 4°");
    expect(b.sections[1].text).toContain("Domenica");
  });
  it("converte l'emissione dall'ora di Bolzano (CET = UTC+1)", () => {
    expect(b.issued_at).toBe(Date.parse("2026-12-03T10:00:00Z"));
    expect(romeLocalToEpoch("2026-07-01T12:00:00")).toBe(Date.parse("2026-07-01T10:00:00Z"));
    expect(b.valid_for.to).toBeGreaterThan(b.issued_at!);
  });
  it("restituisce null su JSON vuoto", () => {
    expect(parseBolzanoWeather({})).toBeNull();
    expect(parseBolzanoWeather(null)).toBeNull();
  });
});

describe("MeteoAlarm extra-Italia", () => {
  it("AT: preferisce il tedesco, tiene solo il Land del punto", () => {
    const json = { warnings: [atWarning("a1", "AT702", "Imst"), atWarning("a2", "AT706", "Landeck"), atWarning("a3", "AT101", "Eisenstadt")] };
    const raw = parseMeteoAlarmCountry(json, country("AT"), NOW);
    expect(raw).toHaveLength(2); // Burgenland scartato
    const w = warningsForPoint(raw, country("AT"), 47.26, 11.39, NOW);
    expect(w).toHaveLength(1);
    expect(w[0].language).toBe("de-DE");
    expect(w[0].text).toContain("Kältewarnung");
    expect(w[0].title).toBe("Allerta gialla · Temperature basse");
    expect(w[0].area_name).toBe("Imst · Landeck");
    expect(warningsForPoint(raw, country("AT"), 47.1, 9.9, NOW)).toHaveLength(0); // Vorarlberg
  });
  it("scarta scadute, annullate e sostituite", () => {
    const json = {
      warnings: [
        atWarning("old", "AT702", "Imst"),
        atWarning("new", "AT702", "Imst", { references: "cap@zamg.ac.at,old,2026-11-27T10:00:00+01:00" }),
        atWarning("cancel", "AT702", "Imst", { msgType: "Cancel" }),
      ],
    };
    const raw = parseMeteoAlarmCountry(json, country("AT"), NOW);
    expect(raw.map((r) => r.id)).toEqual(["new"]);
    expect(parseMeteoAlarmCountry(json, country("AT"), Date.parse("2026-11-29T10:00:00Z"))).toHaveLength(0);
  });
  it("SI: usa i poligoni CAP", () => {
    const json = {
      warnings: [
        {
          alert: {
            identifier: "si1",
            msgType: "Alert",
            status: "Actual",
            info: [
              {
                language: "sl",
                area: [{ areaDesc: "Gorenjska", polygon: ["46.0,14.0 46.0,14.5 46.5,14.5 46.5,14.0 46.0,14.0"] }],
                headline: "Močan veter",
                expires: "2026-11-29T10:00:00+01:00",
                parameter: [
                  { valueName: "awareness_level", value: "3; orange; Severe" },
                  { valueName: "awareness_type", value: "1; Wind" },
                ],
              },
            ],
          },
        },
      ],
    };
    const raw = parseMeteoAlarmCountry(json, country("SI"), NOW);
    expect(warningsForPoint(raw, country("SI"), 46.2, 14.2, NOW)[0].color).toBe("orange");
    expect(warningsForPoint(raw, country("SI"), 46.8, 14.2, NOW)).toHaveLength(0);
  });
  it("pointInCapPolygon", () => {
    expect(pointInCapPolygon(1, 1, "0,0 0,2 2,2 2,0 0,0")).toBe(true);
    expect(pointInCapPolygon(3, 1, "0,0 0,2 2,2 2,0 0,0")).toBe(false);
  });
});

describe("selezione fornitori per punto", () => {
  it("Alto Adige: bollettino BZ", () => {
    expect(bulletinProvidersFor("IT-32-BZ-04-01")).toEqual(["bolzano"]);
    expect(bulletinProvidersFor("IT-32-TN-01")).toEqual([]);
    expect(bulletinProvidersFor(null)).toEqual([]);
  });
  it("paesi MeteoAlarm per coordinate", () => {
    expect(maCountriesForPoint(47.26, 11.39).map((c) => c.id)).toEqual(["AT"]); // Innsbruck
    expect(maCountriesForPoint(45.92, 6.87).map((c) => c.id)).toContain("FR"); // Chamonix
    expect(maCountriesForPoint(47.49, 11.1).map((c) => c.id)).toContain("DE"); // Garmisch
    expect(maCountriesForPoint(46.37, 14.1).map((c) => c.id)).toContain("SI");
    expect(maCountriesForPoint(45.5, 9.2)).toEqual([]); // Milano: Italia, fuori copertura
    expect(maCountriesForPoint(40, -3)).toEqual([]);
  });
});
