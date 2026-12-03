import { describe, expect, it } from "vitest";
import { applyBolzanoElevations, parseBolzanoStations, parseSiagAltitudes } from "@/lib/snow-stations/providers/bolzano";
import { parseSwissSeries, parseSwissStations, parseSwissTime } from "@/lib/snow-stations/providers/meteoswiss";
import {
  parseTrentinoAutoSeries,
  parseTrentinoAutoStations,
  parseTrentinoCampiNeve,
  parseTrentinoRilievi,
  parseTrentinoTime,
} from "@/lib/snow-stations/providers/meteotrentino";
import { romeLocalToUtc, xmlBlocks, xmlText } from "@/lib/snow-stations/providers/shared";

describe("helper XML e fuso orario", () => {
  it("xmlBlocks/xmlText senza DOM", () => {
    const x = `<a><b UM="cm"><v>1</v></b><b><v> 2 </v></b><bb><v>9</v></bb><e/></a>`;
    const bl = xmlBlocks(x, "b");
    expect(bl).toHaveLength(2);
    expect(xmlText(bl[1], "v")).toBe("2");
    expect(xmlText("<fine />", "fine")).toBeNull();
  });
  it("ora italiana con e senza DST", () => {
    expect(romeLocalToUtc(2026, 12, 3, 10, 0)).toBe(Date.parse("2026-12-03T09:00:00Z"));
    expect(romeLocalToUtc(2026, 7, 1, 10, 0)).toBe(Date.parse("2026-07-01T08:00:00Z"));
  });
});

describe("parser Meteotrentino", () => {
  const list = `<ArrayOfPointOfMeasureInfo xmlns="http://www.meteotrentino.it/">
    <pointOfMeasureInfo><code>T0027</code><name>Val Noana (Diga)</name><elevation>1030</elevation><latitude>46.138717</latitude><longitude>11.839286</longitude><startdate>1981-01-01</startdate><enddate /></pointOfMeasureInfo>
    <pointOfMeasureInfo><code>T0154</code><name>Ala (Convento)</name><elevation>165</elevation><latitude>45.757</latitude><longitude>10.999</longitude><startdate>1921-01-01</startdate><enddate>2005-06-22</enddate></pointOfMeasureInfo>
    <pointOfMeasureInfo><code>T0009</code><name>Senza neve</name><elevation>500</elevation><latitude>46</latitude><longitude>11</longitude><enddate /></pointOfMeasureInfo>
  </ArrayOfPointOfMeasureInfo>`;
  const sensors = { dotazioneSensori: [{ staz: "T0027", neve: "true" }, { staz: "T0154", neve: "true" }, { staz: "T0009", neve: "false" }] };
  it("stazioni automatiche: attive e con sensore neve", () => {
    const st = parseTrentinoAutoStations(list, sensors);
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ provider: "meteotrentino", code: "T0027", elevationM: 1030, license: "CC BY 4.0" });
  });
  it("campi neve: anagrafica", () => {
    const st = parseTrentinoCampiNeve({ listacampineve: [{ codice: "11AN", nome: "ANDALO", quota: 1047, lat: 46.17, lon: 11.0 }, { codice: "X" }] });
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ code: "11AN", elevationM: 1047 });
  });
  it("serie automatica: HS e temperatura con offset +01", () => {
    expect(parseTrentinoTime("2026-12-03T14:15:00+01")).toBe(Date.parse("2026-12-03T13:15:00Z"));
    const xml = `<lastData><temperature_list><air_temperature UM="°C"><date>2026-12-03T14:15:00+01</date><value>-0.6</value></air_temperature></temperature_list>
      <snow_depth_list><snow_depth UM="cm"><date>2026-12-03T14:15:00+01</date><value>24</value></snow_depth><snow_depth UM="cm"><date>2026-12-03T14:00:00+01</date><value>23</value></snow_depth></snow_depth_list></lastData>`;
    const s = parseTrentinoAutoSeries(xml);
    expect(s).toHaveLength(2);
    expect(s[1]).toMatchObject({ t: Date.parse("2026-12-03T13:15:00Z"), hs: 24, ta: -0.6 });
  });
  it("rilievi manuali: HS/HN/T, campi mancanti '///', ora locale", () => {
    const xml = `<ArrayOfRilievo_neve>
      <rilievo_neve><dataMis>03/12/2026 00:00:00</dataMis><codStaz>16PT</codStaz><oraDB>1000</oraDB><ta>3  </ta><hs>012</hs><hn>000</hn></rilievo_neve>
      <rilievo_neve><dataMis>03/12/2026 00:00:00</dataMis><codStaz>41GR</codStaz><oraDB>900</oraDB><ta>-3 </ta><hs>045</hs><hn>///</hn></rilievo_neve>
      <rilievo_neve><dataMis>03/12/2026 00:00:00</dataMis><codStaz>99XX</codStaz><oraDB>900</oraDB><ta>1</ta><hs>///</hs><hn>///</hn></rilievo_neve>
      <rilievo_neve><dataMis>02/12/2026 00:00:00</dataMis><codStaz>16PT</codStaz><oraDB>1000</oraDB><ta>1</ta><hs>050</hs><hn>010</hn></rilievo_neve>
    </ArrayOfRilievo_neve>`;
    const o = parseTrentinoRilievi(xml);
    expect(o).toHaveLength(2);
    const a = o.find((x) => x.code === "16PT")!;
    expect(a).toMatchObject({ hsCm: 12, hn24Cm: 0, taC: 3, observedAt: Date.parse("2026-12-03T09:00:00Z") });
    expect(o.find((x) => x.code === "41GR")).toMatchObject({ hsCm: 45, hn24Cm: null, taC: -3 });
  });
});

describe("parser MeteoSvizzera SwissMetNet", () => {
  const meta = `station_abbr;station_name;station_height_masl;station_coordinates_wgs84_lat;station_coordinates_wgs84_lon
DAV;Davos;1594.0;46.812967;9.843;
ABO;Adelboden;1321.0;46.491703;7.560703
BAS;Basel;316.0;47.54;7.58`;
  const inv = `station_abbr;parameter_shortname;meas_cat_nr;data_since;data_till;owner
DAV;htoauts0;1;02.11.2009 16:10;;MeteoSchweiz
ABO;htoauts0;1;02.11.2009 16:10;01.01.2020 00:00;MeteoSchweiz
BAS;tre200s0;1;01.01.1990 00:00;;MeteoSchweiz`;
  it("stazioni: solo con sensore neve attivo", () => {
    const st = parseSwissStations(meta, inv);
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ provider: "meteoswiss", code: "DAV", elevationM: 1594, license: "CC BY 4.0 (OGD-CH)" });
  });
  it("serie: UTC, righe parziali del Range scartate, HS e T", () => {
    expect(parseSwissTime("03.12.2026 00:10")).toBe(Date.parse("2026-12-03T00:10:00Z"));
    const header = "station_abbr;reference_timestamp;tre200s0;htoauts0";
    const now = `${header}\nDAV;03.12.2026 00:00;-4.4;16\nDAV;03.12.2026 00:10;-4.5;17`;
    const tail = `0;-4.8;15\nDAV;02.12.2026 23:50;-4.8;\nDAV;02.12.2026 23:40;-4.8;14`;
    const s = parseSwissSeries(header, now, tail);
    expect(s.map((p) => p.hs)).toEqual([14, null, 16, 17]);
    expect(s[3]).toMatchObject({ t: Date.parse("2026-12-03T00:10:00Z"), ta: -4.5 });
  });
});

describe("quota Bolzano da SIAG", () => {
  it("applica la quota per codice senza toccare le altre", () => {
    const alt = parseSiagAltitudes({ rows: [{ code: "45200SF", altitude: 2152 }, { code: "X", altitude: null }, { altitude: 5 }] });
    expect(alt.size).toBe(1);
    const st = parseBolzanoStations({
      data: [
        { scode: "45200SF", sname: "Casies", mvalidtime: "2026-12-03 11:00:00.000+0000", scoordinate: { x: 12.2, y: 46.8 } },
        { scode: "77777SF", sname: "Altra", mvalidtime: "2026-12-03 11:00:00.000+0000", scoordinate: { x: 11, y: 46 } },
      ],
    });
    const out = applyBolzanoElevations(st, alt);
    expect(out.map((s) => s.elevationM)).toEqual([2152, null]);
  });
});
