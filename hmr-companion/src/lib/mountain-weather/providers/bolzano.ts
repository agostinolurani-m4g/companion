import type { MountainWeatherBulletin, MountainWeatherSection } from "@/lib/mountain-weather/types";

/**
 * Bollettino meteo della Provincia autonoma di Bolzano (Servizio meteorologico provinciale),
 * pubblicato da Open Data Hub: https://tourism.opendatahub.com/v1/Weather?language=it
 * Licenza: CC0 (campo LicenseInfo del JSON).
 */
export const BZ_URL = "https://tourism.opendatahub.com/v1/Weather";
export const BZ_PAGE = "https://meteo.provincia.bz.it/";

type Mountain = {
  Date?: string;
  Title?: string;
  WeatherDesc?: string;
  Conditions?: string;
  NorthDesc?: string;
  SouthDesc?: string;
  WindDesc?: string;
  Zerolimit?: string;
  Temp2000?: number | null;
  Temp3000?: number | null;
  Temp4000?: number | null;
};
type Condition = { Date?: string; Title?: string; WeatherDesc?: string; WeatherCondition?: string; Temperatures?: string };
type BzWeather = {
  Date?: string;
  EvolutionTitle?: string;
  Evolution?: string;
  Language?: string;
  Conditions?: Condition[];
  Mountain?: Mountain[];
  LicenseInfo?: { License?: string };
};

/** "2026-12-03T11:00:00" (ora locale di Bolzano, senza fuso) → epoch ms. */
export function romeLocalToEpoch(local: string | undefined | null): number | null {
  const m = local?.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? "0", m[5] ?? "0", m[6] ?? "0"].map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  // scarto di Europe/Rome in quell'istante
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Rome",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(asUtc));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const local2 = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return asUtc - (local2 - asUtc);
}

function clean(s: string | undefined | null): string {
  return (s ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
}

function dayLabel(date: string | undefined, lang: string): string {
  const m = date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  return new Intl.DateTimeFormat(lang === "de" ? "de-IT" : "it-IT", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(d);
}

/** Estrae il bollettino (montagna + valli + evoluzione) dal JSON Open Data Hub. */
export function parseBolzanoWeather(json: unknown): MountainWeatherBulletin | null {
  const j = json as BzWeather | null;
  if (!j || typeof j !== "object") return null;
  const lang = (j.Language ?? "it").toLowerCase().startsWith("de") ? "de" : "it";
  const L = lang === "de"
    ? { mountain: "Berge", valleys: "Täler", evolution: "Entwicklung", north: "Nordseite", south: "Südseite", wind: "Wind", zero: "Nullgradgrenze" }
    : { mountain: "Montagna", valleys: "Valli", evolution: "Evoluzione", north: "Nord", south: "Sud", wind: "Vento", zero: "Zero termico" };
  const sections: MountainWeatherSection[] = [];

  for (const m of j.Mountain ?? []) {
    const lines: string[] = [];
    const head = clean(m.Title);
    const desc = clean(m.WeatherDesc);
    const cond = clean(m.Conditions);
    if (desc) lines.push(desc);
    if (cond) lines.push(cond);
    const facts: string[] = [];
    if (m.NorthDesc) facts.push(`${L.north}: ${clean(m.NorthDesc)}`);
    if (m.SouthDesc) facts.push(`${L.south}: ${clean(m.SouthDesc)}`);
    if (m.WindDesc) facts.push(`${L.wind}: ${clean(m.WindDesc)}`);
    if (m.Zerolimit) facts.push(`${L.zero}: ${m.Zerolimit} m`);
    const temps = ([[2000, m.Temp2000], [3000, m.Temp3000], [4000, m.Temp4000]] as const)
      .filter(([, t]) => typeof t === "number")
      .map(([q, t]) => `${q} m ${t}°`);
    if (temps.length) facts.push(`T: ${temps.join(", ")}`);
    if (facts.length) lines.push(facts.join(" · "));
    if (!lines.length) continue;
    const day = dayLabel(m.Date, lang);
    sections.push({ title: `${L.mountain}${day ? ` · ${day}` : ""}${head ? ` — ${head}` : ""}`, text: lines.join("\n") });
  }

  const evo = clean(j.Evolution);
  if (evo) sections.push({ title: `${L.evolution}${j.EvolutionTitle ? ` — ${clean(j.EvolutionTitle)}` : ""}`, text: evo });

  for (const c of j.Conditions ?? []) {
    const lines = [clean(c.WeatherDesc), clean(c.WeatherCondition), clean(c.Temperatures)].filter(Boolean);
    if (!lines.length) continue;
    const day = dayLabel(c.Date, lang);
    sections.push({ title: `${L.valleys}${day ? ` · ${day}` : ""}${c.Title ? ` — ${clean(c.Title)}` : ""}`, text: lines.join("\n") });
  }
  if (!sections.length) return null;

  const dates = [...(j.Mountain ?? []), ...(j.Conditions ?? [])].map((x) => romeLocalToEpoch(x.Date)).filter((x): x is number => x != null);
  const last = dates.length ? Math.max(...dates) : null;
  const license = j.LicenseInfo?.License || "CC0";
  return {
    provider: { id: "bolzano", label: "Alto Adige" },
    area_name: "Alto Adige / Südtirol",
    issued_at: romeLocalToEpoch(j.Date),
    valid_for: { from: romeLocalToEpoch(j.Date), to: last != null ? last + 24 * 3600 * 1000 : null },
    sections,
    language: lang,
    attribution: "Provincia autonoma di Bolzano – Servizio meteorologico provinciale (via Open Data Hub)",
    license: license === "CC0" ? "CC0 1.0" : license,
    url: BZ_PAGE,
  };
}
