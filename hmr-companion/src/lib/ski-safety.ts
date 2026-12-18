/**
 * "Controllo sicurezza" pre-gita per un itinerario di scialpinismo.
 *
 * Funzioni PURE (nessun I/O): il client raccoglie bollettino, terreno dal DEM,
 * segnalazioni, incidenti storici, stazioni neve, meteo e tempi e li passa qui.
 *
 * L'esito è volutamente PRUDENTE e non usa mai la parola "sicuro": nessun algoritmo
 * può garantire l'assenza di pericolo. Le regole sono ispirate a metodi riconosciuti
 * (riduzione di Munter, Stop or Go): grado del bollettino ↔ pendenza ↔ esposizione/quota
 * critica. È un aiuto alla pianificazione, non una valutazione.
 *
 * Esiti, dal più al meno favorevole:
 *  - "avoid"      Sconsigliato
 *  - "expert"     Serve valutazione esperta
 *  - "caution"    Attenzione
 *  - "favorable"  Condizioni favorevoli (mai verde con dati mancanti)
 *  - "incomplete" Dati incompleti (bollettino assente/non valido per la data, terreno non analizzato,
 *                 nessuna informazione sulla neve fresca)
 */

import { elevationBandLabel, type Aspect, type RegionBulletin } from "@/lib/avalanche-caaml";
import { VIS_FACTOR_LABEL, type VisibilitySummary } from "@/lib/visibility";
import {
  ASPECT_IT,
  dangerAt,
  effectiveSlope,
  inProblemZone,
  parseBandElevation,
  type BulletinInput,
  type TerrainPoint,
} from "@/lib/ski-terrain";

export const SKI_SAFETY_DISCLAIMER =
  "Strumento indicativo: non sostituisce la lettura del bollettino valanghe, la formazione, la valutazione sul posto, ARTVA-pala-sonda e le guide alpine.";

export type SafetyVerdict = "avoid" | "expert" | "caution" | "favorable" | "incomplete";

export const VERDICT_LABELS: Record<SafetyVerdict, string> = {
  avoid: "Sconsigliato",
  expert: "Serve valutazione esperta",
  caution: "Attenzione",
  favorable: "Condizioni favorevoli",
  incomplete: "Dati incompleti",
};

/** Frase d'accompagnamento (mai "sicuro"). */
export const VERDICT_HINTS: Record<SafetyVerdict, string> = {
  avoid: "Con questi dati l'itinerario è sconsigliato: scegli terreno meno ripido o rinuncia.",
  expert: "Servono competenze nivologiche e prudenza nella scelta dei pendii: in dubbio, rinuncia.",
  caution: "Alcuni elementi richiedono attenzione: valuta ogni pendio sul posto.",
  favorable: "Nessun elemento critico nei dati disponibili. Il rischio zero non esiste: valuta sempre sul posto.",
  incomplete: "Mancano dati essenziali: non è possibile dare un esito. Consulta il bollettino ufficiale.",
};

/** Gravità di un motivo = il livello minimo di esito che impone. */
export type ReasonSeverity = "info" | "caution" | "expert" | "avoid";

export type SafetyReason = {
  code: string;
  severity: ReasonSeverity;
  text: string;
};

const SEV_RANK: Record<ReasonSeverity, number> = { info: 0, caution: 1, expert: 2, avoid: 3 };

/* ------------------------------------------------------------------ */
/* Bollettino                                                          */
/* ------------------------------------------------------------------ */

export type BulletinState = "ok" | "no_bulletin" | "outside_coverage" | "error" | "loading" | "not_valid_for_date";

export type SafetyBulletinInput = {
  state: BulletinState;
  bulletin: RegionBulletin | null;
};

/** Converte un bollettino CAAML in quello usato dal calcolo di terreno. */
export function bulletinToInput(b: RegionBulletin): BulletinInput {
  return {
    maxDanger: b.maxDanger,
    ratings: b.ratings.map((r) => ({
      level: r.level,
      lower: parseBandElevation(r.elevation.lower),
      upper: parseBandElevation(r.elevation.upper),
      aspects: r.aspects,
    })),
    problems: b.problems.map((p) => ({
      aspects: p.aspects,
      lower: parseBandElevation(p.elevation.lower),
      upper: parseBandElevation(p.elevation.upper),
    })),
  };
}

/**
 * Sceglie, tra i bollettini candidati (in vigore + prossimo), quello valido alla mattina di `date`
 * (YYYY-MM-DD). I bollettini EAWS valgono tipicamente dalle 17:00 del giorno prima alle 17:00 del
 * giorno stesso: si usa 07:00 UTC (≈ 08-09 locali). Restituisce null se nessuno copre la data
 * (bollettino scaduto, non ancora emesso, data troppo lontana).
 */
export function pickBulletinForDate(candidates: readonly (RegionBulletin | null | undefined)[], date: string): RegionBulletin | null {
  const t = Date.parse(`${date}T07:00:00Z`);
  if (!Number.isFinite(t)) return null;
  let best: RegionBulletin | null = null;
  let bestPub = -Infinity;
  for (const b of candidates) {
    if (!b) continue;
    const from = b.validFrom ? Date.parse(b.validFrom) : null;
    const until = b.validUntil ? Date.parse(b.validUntil) : null;
    if (until == null || !Number.isFinite(until)) continue;
    if (from != null && Number.isFinite(from) && from > t) continue;
    if (t >= until) continue;
    const pub = b.publicationTime ? Date.parse(b.publicationTime) : 0;
    if (!best || pub > bestPub) {
      best = b;
      bestPub = pub;
    }
  }
  return best;
}

export type BulletinAttribution = {
  text: string;
  license: string | null;
  licenseUrl: string | null;
  /** Pagina open data del distributore (es. AINEVA), da citare insieme alla fonte. */
  sourceUrl: string | null;
  note: string | null;
};

const CC_BY_4 = "https://creativecommons.org/licenses/by/4.0/";
export const AINEVA_OPEN_DATA_URL = "https://bollettini.aineva.it/more/open-data";

/**
 * Attribuzione e licenza del bollettino per regione. Euregio (Tirolo, Alto Adige, Trentino), Carinzia e SLF:
 * CC BY 4.0 (avalanche.report/more/open-data). AINEVA (Piemonte, Valle d'Aosta, Lombardia, Veneto, FVG, Marche):
 * CC BY 4.0, confermato da AINEVA via email il 2026-12-10. Va citato AINEVA (distributore) e l'amministrazione
 * regionale/provinciale (proprietaria del dato), o in alternativa la pagina open data; nessuna ulteriore autorizzazione.
 */
export function bulletinAttribution(regionId: string, providerName: string, website: string | null): BulletinAttribution {
  const by = (name: string): BulletinAttribution => ({ text: `${name}${website ? ` (${website})` : ""}`, license: "CC BY 4.0", licenseUrl: CC_BY_4, sourceUrl: null, note: null });
  if (/^(IT-32-BZ|IT-32-TN|AT-07)(-|$)/.test(regionId) || /^AT-02(-|$)/.test(regionId) || /^CH(-|$)/.test(regionId)) return by(providerName);
  if (/^IT-(21|23|25|34|36|57)(-|$)/.test(regionId)) {
    return {
      text: `${providerName}: dato dell'amministrazione regionale, distribuito da AINEVA`,
      license: "CC BY 4.0",
      licenseUrl: CC_BY_4,
      sourceUrl: AINEVA_OPEN_DATA_URL,
      note: "Il bollettino ha valenza sinottica regionale: AINEVA e gli enti regionali non rispondono dell'uso per scopi diversi, l'interpretazione resta dell'utente.",
    };
  }
  return { text: `${providerName}${website ? ` (${website})` : ""}`, license: null, licenseUrl: null, sourceUrl: null, note: "Licenza da verificare presso il servizio valanghe originale." };
}

/* ------------------------------------------------------------------ */
/* Terreno                                                             */
/* ------------------------------------------------------------------ */

/** Sotto questa lunghezza (km) una condizione è rumore del campionamento (2 campioni da 30 m). */
export const MIN_SIGNIFICANT_KM = 0.06;

export type TerrainInput = { ascent: TerrainPoint[]; descent: TerrainPoint[] };

export type SteepStretch = {
  leg: "ascent" | "descent";
  legLabel: string;
  /** km sulla singola tratta (salita o discesa). */
  kmStart: number;
  kmEnd: number;
  midKm: number;
  mid: { lng: number; lat: number };
  maxSlope: number;
  /** Classe massima raggiunta. */
  slopeClass: 30 | 35 | 40;
  aspects: string[];
  eleMin: number | null;
  eleMax: number | null;
  /** Grado di pericolo massimo del bollettino in questo tratto (null senza bollettino). */
  danger: number | null;
  /** Esposizione/quota ricadono in un problema valanghivo del bollettino. */
  critical: boolean;
  /** Pendio ≥ 35° a monte da cui una valanga può arrivare. */
  threatenedFromAbove: boolean;
  /** Tratto che pesa sull'esito (≥ 35° in zona critica con pericolo ≥ 2). */
  flagged: boolean;
};

export type TerrainMetrics = {
  lengthKm: number;
  maxSlope: number | null;
  km30: number;
  km35: number;
  km40: number;
  /** km con pendio ≥ 35° a monte da cui una valanga può arrivare. */
  kmThreatenedAbove: number;
  kmGully: number;
  eleMin: number | null;
  eleMax: number | null;
  /** Grado massimo lungo il percorso (per fascia di quota ed esposizione). */
  maxDangerAlong: number | null;
  /** Aspetti dei pendii ≥ 30°. */
  steepAspects: Aspect[];
  stretches: SteepStretch[];
};

type Classified = {
  p: TerrainPoint;
  seg: number;
  eff: number | null;
  danger: number | null;
  critical: boolean;
};

function classify(points: TerrainPoint[], b: BulletinInput | null): Classified[] {
  return points.map((p, i) => {
    const danger = b ? dangerAt(b, p.ele, p.aspect) : null;
    return {
      p,
      seg: i === 0 ? 0 : Math.max(0, p.km - points[i - 1].km),
      // Il pendio a monte pesa secondo il grado (regola dell'area da valutare).
      eff: effectiveSlope(p, danger),
      danger,
      critical: b ? inProblemZone(b, p.ele, p.aspect) : true,
    };
  });
}

const LEG_LABEL = { ascent: "Salita", descent: "Discesa" } as const;

/** Tratti ripidi: sequenze di punti con pendenza del versante ≥ 30° (salto di un campione tollerato). */
function stretchesOf(leg: "ascent" | "descent", cls: Classified[]): SteepStretch[] {
  const out: SteepStretch[] = [];
  let run: Classified[] = [];
  let gap = 0;
  const flush = () => {
    if (run.length === 0) return;
    const kmStart = run[0].p.km - run[0].seg;
    const kmEnd = run[run.length - 1].p.km;
    // Un solo campione isolato ≈ 30 m: ancora un tratto ripido, ma si tiene solo se ≥ 30 m.
    if (kmEnd - kmStart >= 0.025) {
      const maxSlope = Math.max(...run.map((c) => c.p.slope ?? 0));
      const eles = run.map((c) => c.p.ele).filter((e): e is number => e != null);
      const aspects = [...new Set(run.filter((c) => (c.p.slope ?? 0) >= 30 && c.p.aspect).map((c) => ASPECT_IT[c.p.aspect as Aspect]))];
      const dangers = run.map((c) => c.danger).filter((d): d is number => d != null);
      const mid = run[Math.floor(run.length / 2)].p;
      const critical = run.some((c) => c.critical && (c.p.slope ?? 0) >= 30);
      const danger = dangers.length ? Math.max(...dangers) : null;
      out.push({
        leg,
        legLabel: LEG_LABEL[leg],
        kmStart,
        kmEnd,
        midKm: (kmStart + kmEnd) / 2,
        mid: { lng: mid.lng, lat: mid.lat },
        maxSlope: Math.round(maxSlope),
        slopeClass: maxSlope >= 40 ? 40 : maxSlope >= 35 ? 35 : 30,
        aspects,
        eleMin: eles.length ? Math.round(Math.min(...eles)) : null,
        eleMax: eles.length ? Math.round(Math.max(...eles)) : null,
        danger,
        critical,
        threatenedFromAbove: run.some((c) => c.p.above != null && c.p.above.slope >= 35),
        flagged: run.some((c) => c.eff != null && c.eff >= 35 && c.critical && c.danger != null && c.danger >= 2),
      });
    }
    run = [];
    gap = 0;
  };
  for (const c of cls) {
    const steep = c.p.slope != null && c.p.slope >= 30;
    if (steep) {
      run.push(c);
      gap = 0;
    } else if (run.length && gap < 1) {
      gap++; // tollera un campione in piano dentro un pendio
    } else {
      flush();
    }
  }
  flush();
  return out;
}

/** Misure del terreno lungo la traccia, incrociate col bollettino (se presente). */
export function measureTerrain(terrain: TerrainInput, bulletin: BulletinInput | null): TerrainMetrics {
  const legs: ["ascent" | "descent", Classified[]][] = [
    ["ascent", classify(terrain.ascent, bulletin)],
    ["descent", classify(terrain.descent, bulletin)],
  ];
  let km30 = 0;
  let km35 = 0;
  let km40 = 0;
  let kmAbove = 0;
  let kmGully = 0;
  let length = 0;
  let maxSlope: number | null = null;
  let eleMin: number | null = null;
  let eleMax: number | null = null;
  let maxDanger: number | null = null;
  const aspects = new Set<Aspect>();
  const stretches: SteepStretch[] = [];
  for (const [leg, cls] of legs) {
    if (cls.length) length += cls[cls.length - 1].p.km;
    for (const c of cls) {
      const { p, seg } = c;
      if (p.ele != null) {
        eleMin = eleMin == null ? p.ele : Math.min(eleMin, p.ele);
        eleMax = eleMax == null ? p.ele : Math.max(eleMax, p.ele);
      }
      if (c.danger != null) maxDanger = maxDanger == null ? c.danger : Math.max(maxDanger, c.danger);
      if (p.shape === "gully") kmGully += seg;
      if (p.above && p.above.slope >= 35) kmAbove += seg;
      if (p.slope == null) continue;
      maxSlope = maxSlope == null ? p.slope : Math.max(maxSlope, p.slope);
      if (p.slope >= 30) {
        km30 += seg;
        if (p.aspect) aspects.add(p.aspect);
      }
      if (p.slope >= 35) km35 += seg;
      if (p.slope >= 40) km40 += seg;
    }
    stretches.push(...stretchesOf(leg, cls));
  }
  return {
    lengthKm: length,
    maxSlope: maxSlope == null ? null : Math.round(maxSlope),
    km30,
    km35,
    km40,
    kmThreatenedAbove: kmAbove,
    kmGully,
    eleMin: eleMin == null ? null : Math.round(eleMin),
    eleMax: eleMax == null ? null : Math.round(eleMax),
    maxDangerAlong: maxDanger,
    steepAspects: [...aspects],
    stretches,
  };
}

/* ------------------------------------------------------------------ */
/* Altri dati                                                          */
/* ------------------------------------------------------------------ */

export type SafetyReport = {
  kind: string;
  /** "active" | "resolved" | … */
  status: string;
  /** Ore dalla segnalazione. */
  ageHours: number;
  /** Distanza minima dalla traccia (m). */
  distanceM: number;
  description?: string | null;
};

export type SafetyIncident = {
  distanceKm: number;
  date: string;
  aspect: string | null;
  elevationM: number | null;
  killed: number | null;
  caught: number | null;
  activity: string | null;
  dangerLevel: number | null;
};

export type SafetyStation = {
  name: string;
  distanceKm: number;
  hn24Cm: number | null;
  hn72Cm: number | null;
  hsCm: number | null;
  /** ms epoch della lettura. */
  observedAt: number | null;
};

export type SafetyWeather = {
  /** Neve prevista nelle ore diurne del giorno (cm). */
  snowfallCm: number | null;
  gustMaxKmh: number | null;
  windMaxKmh: number | null;
  /** Zero termico massimo nelle ore diurne (m). */
  freezingLevelMaxM: number | null;
  /** Visibilità lungo la traccia all'ora di passaggio (null = non calcolata). */
  visibility?: VisibilitySummary | null;
};

export type SafetyTiming = {
  /** Durata in movimento stimata (min), senza soste. */
  durationMin: number | null;
  /** Ora di partenza locale HH:MM, se scelta. */
  startTime: string | null;
  /** ms epoch UTC. */
  sunriseMs: number | null;
  sunsetMs: number | null;
};

export type SkiSafetyInput = {
  /** Data della gita, YYYY-MM-DD. */
  date: string;
  /** ms epoch di "adesso" (per l'età delle misure). */
  now: number;
  bulletin: SafetyBulletinInput;
  /** null = analisi del terreno non disponibile. */
  terrain: TerrainInput | null;
  /** null = non scaricate (errore): si segnala ma non blocca. */
  reports: SafetyReport[] | null;
  incidents: SafetyIncident[] | null;
  stations: SafetyStation[] | null;
  weather: SafetyWeather | null;
  timing: SafetyTiming | null;
};

export type SkiSafetyResult = {
  verdict: SafetyVerdict;
  label: string;
  hint: string;
  reasons: SafetyReason[];
  /** Dati che mancano (mostrati come avviso). */
  missing: string[];
  /** Esito parziale con i soli dati disponibili quando `verdict` è "incomplete". */
  partialFloor: Exclude<SafetyVerdict, "incomplete"> | null;
  metrics: TerrainMetrics | null;
  /** Grado massimo effettivamente usato (lungo il percorso, o max del bollettino). */
  dangerUsed: number | null;
  bulletin: RegionBulletin | null;
  /** Ora limite di partenza (ms) per rientrare con luce, se calcolabile. */
  latestStartMs: number | null;
  expectedEndMs: number | null;
};

/* ------------------------------------------------------------------ */
/* Helper di tempo                                                     */
/* ------------------------------------------------------------------ */

/** Le soste allungano il tempo in movimento di circa un quarto. */
export const PAUSE_FACTOR = 1.25;
/** Margine di luce da tenere prima del tramonto (min). */
export const SUNSET_BUFFER_MIN = 30;

/** Istante UTC (ms) di una data/ora locali Europe/Rome. */
export function romeLocalToMs(date: string, hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m || !d) return null;
  const asUtc = Date.UTC(+d[1], +d[2] - 1, +d[3], +m[1], +m[2]);
  if (!Number.isFinite(asUtc)) return null;
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Rome",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const offsetAt = (t: number) => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
    const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    return local - Math.floor(t / 60_000) * 60_000;
  };
  // Due passaggi: l'offset può cambiare attorno al cambio d'ora.
  let t = asUtc - offsetAt(asUtc);
  t = asUtc - offsetAt(t);
  return t;
}

/** Data YYYY-MM-DD nel fuso delle Alpi (Europe/Rome). */
export function romeDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

export function formatRomeTime(ms: number): string {
  return new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

/* ------------------------------------------------------------------ */
/* Valutazione                                                         */
/* ------------------------------------------------------------------ */

const DANGER_NAME: Record<number, string> = { 1: "debole", 2: "moderato", 3: "marcato", 4: "forte", 5: "molto forte" };

function dangerText(level: number): string {
  return `${level} (${DANGER_NAME[level] ?? "?"})`;
}

const RELEVANT_REPORT_KINDS: Record<string, { label: string; severityNear: ReasonSeverity }> = {
  avalanche: { label: "valanga", severityNear: "expert" },
  cornice: { label: "cornice", severityNear: "caution" },
  ice: { label: "ghiaccio", severityNear: "caution" },
  steep: { label: "tratto ripido", severityNear: "caution" },
  snow_conditions: { label: "condizioni della neve", severityNear: "info" },
};

const SKI_INCIDENT_ACTIVITIES = new Set(["ski_touring", "off_piste", "snowshoe"]);

function addReason(list: SafetyReason[], code: string, severity: ReasonSeverity, text: string) {
  list.push({ code, severity, text });
}

function fmtKm(km: number): string {
  return km >= 0.995 ? `${km.toFixed(1)} km` : `${Math.round(km * 10) * 100} m`;
}

function ageText(h: number): string {
  if (h < 1) return "meno di un'ora fa";
  if (h < 48) return `${Math.round(h)} h fa`;
  return `${Math.round(h / 24)} giorni fa`;
}

function visibilityReasons(reasons: SafetyReason[], v: VisibilitySummary | null) {
  if (!v) return;
  const start = v.assumedStart ? ` (partenza ipotizzata alle ${v.assumedStart})` : "";
  if (v.poorKm >= 0.2 && v.firstPoorMs != null && v.lastPoorMs != null) {
    const from = formatRomeTime(v.firstPoorMs);
    const to = formatRomeTime(v.lastPoorMs);
    const when = from === to ? `verso le ${from}` : `tra le ${from} e le ${to}`;
    const why = v.poorFactors.map((f) => VIS_FACTOR_LABEL[f]).join(", ");
    const crit =
      v.poorCriticalKm >= 0.1
        ? `, di cui ${fmtKm(v.poorCriticalKm)} su terreno dove con poca visibilità ci si perde o si cade (${v.criticalLabels.slice(0, 3).join(", ")})`
        : "";
    addReason(
      reasons,
      "whiteout",
      "caution",
      `Visibilità: whiteout probabile ${when}${v.poorEleMin != null ? ` sopra circa ${v.poorEleMin} m` : ""} per ${fmtKm(v.poorKm)} di traccia${crit}${why ? ` (${why})` : ""}${start}. Orientamento solo con GPS e traccia scaricata: valuta di anticipare, accorciare o cambiare meta.`,
    );
  } else if (v.reducedKm >= 0.2) {
    addReason(
      reasons,
      "visibility",
      "info",
      v.flatLightOnly
        ? `Visibilità: cielo coperto, luce piatta su ${fmtKm(v.reducedKm)} di traccia${start}: rilievi e cornici si leggono male in discesa.`
        : `Visibilità ridotta su ${fmtKm(v.reducedKm)} di traccia${start}: nubi vicine alla quota del percorso o nevicate.`,
    );
  } else {
    addReason(reasons, "visibility", "info", `Visibilità prevista buona lungo la traccia${start}.`);
  }
}

export function assessSkiSafety(input: SkiSafetyInput): SkiSafetyResult {
  const reasons: SafetyReason[] = [];
  const missing: string[] = [];
  let blocking = false;

  const bulletin = input.bulletin.bulletin;
  const bInput = bulletin ? bulletinToInput(bulletin) : null;
  const metrics = input.terrain && (input.terrain.ascent.length || input.terrain.descent.length) ? measureTerrain(input.terrain, bInput) : null;

  /* --- bollettino ---------------------------------------------------- */
  let dangerUsed: number | null = null;
  if (input.bulletin.state === "loading") {
    blocking = true;
    missing.push("Bollettino valanghe in caricamento");
  } else if (!bulletin) {
    blocking = true;
    const msg: Record<Exclude<BulletinState, "ok" | "loading">, string> = {
      no_bulletin: "Nessun bollettino valanghe in vigore per questa zona (fuori stagione o non ancora emesso).",
      outside_coverage: "Zona fuori dalla copertura dei bollettini valanghe collegati.",
      error: "Bollettino valanghe non raggiungibile.",
      not_valid_for_date: "Il bollettino disponibile non è valido per la data scelta (scaduto o non ancora emesso).",
    };
    const state = input.bulletin.state === "ok" ? "no_bulletin" : input.bulletin.state;
    const text = msg[state as keyof typeof msg] ?? msg.no_bulletin;
    missing.push(text);
    addReason(reasons, "bulletin_missing", "info", `${text} Nessun grado di pericolo noto: leggi il bollettino ufficiale. Zona senza grado non significa zona senza pericolo.`);
  } else if (bulletin.maxDanger == null) {
    blocking = true;
    const noSnow = bulletin.ratingNote === "no_snow";
    missing.push(noSnow ? "Il bollettino segnala assenza di neve" : "Il bollettino non assegna un grado di pericolo");
    addReason(
      reasons,
      "bulletin_no_rating",
      "info",
      noSnow
        ? "Il bollettino segnala assenza di neve: non è un itinerario di scialpinismo praticabile."
        : "Il bollettino non assegna un grado di pericolo: valuta con il testo ufficiale.",
    );
  }

  if (bulletin && bulletin.maxDanger != null) {
    const maxAlong = metrics?.maxDangerAlong ?? null;
    // Senza terreno si usa il massimo del bollettino (prudente); con terreno, il massimo lungo il percorso.
    dangerUsed = maxAlong ?? bulletin.maxDanger;
    const where = metrics && metrics.eleMin != null && metrics.eleMax != null ? ` (quota percorso ${metrics.eleMin}–${metrics.eleMax} m)` : "";
    addReason(
      reasons,
      "danger_level",
      "info",
      `Pericolo valanghe lungo il percorso: ${dangerText(dangerUsed)}${where}; massimo del bollettino ${dangerText(bulletin.maxDanger)}.`,
    );

    // Regola 1: pericolo ≥ 4 → sconsigliato, a prescindere dal terreno.
    if (dangerUsed >= 4) {
      addReason(
        reasons,
        "danger_high",
        "avoid",
        `Pericolo valanghe ${dangerText(dangerUsed)}: lo scialpinismo è sconsigliato, anche su terreno poco ripido (possibili distacchi spontanei e valanghe grandi).`,
      );
    }

    // Problemi valanghivi
    const critProblems = bulletin.problems.filter((p) => p.type !== "favourable_situation" && p.type !== "no_distinct_avalanche_problem");
    if (critProblems.length) {
      const list = critProblems
        .map((p) => {
          const asp = p.aspects.length ? ` ${p.aspects.map((a) => ASPECT_IT[a]).join("-")}` : "";
          const band = elevationBandLabel(p.elevation);
          return `${p.label}${asp}${band ? ` ${band}` : ""}`;
        })
        .join("; ");
      addReason(reasons, "problems", "info", `Problemi valanghivi del bollettino: ${list}.`);
    }
    const pwl = critProblems.find((p) => p.type === "persistent_weak_layers");
    if (pwl && dangerUsed >= 2) {
      addReason(
        reasons,
        "pwl",
        "expert",
        "Strati deboli persistenti nel manto nevoso: i distacchi possono avvenire anche a distanza, su pendii poco ripidi e dopo molte tracce. Serve valutazione esperta.",
      );
    }
  }

  /* --- terreno ------------------------------------------------------- */
  if (!metrics) {
    blocking = true;
    missing.push("Analisi del terreno (pendenze ed esposizioni) non disponibile");
    addReason(reasons, "terrain_missing", "info", "Pendenza ed esposizione dei pendii non analizzabili (DEM non raggiunto o traccia mancante).");
    if (dangerUsed === 3) {
      addReason(reasons, "d3_no_terrain", "expert", "Pericolo 3 (marcato) e pendii non analizzati: serve valutazione esperta del terreno.");
    }
  } else {
    const flaggedStretches = metrics.stretches.filter((s) => s.flagged);
    if (metrics.maxSlope != null) {
      addReason(
        reasons,
        "terrain_slope",
        "info",
        `Pendenza massima dei versanti: ${metrics.maxSlope}°. Su pendii > 30°: ${fmtKm(metrics.km30)}, > 35°: ${fmtKm(metrics.km35)}, > 40°: ${fmtKm(metrics.km40)} (su ${metrics.lengthKm.toFixed(1)} km).`,
      );
    }
    if (metrics.kmThreatenedAbove >= MIN_SIGNIFICANT_KM) {
      addReason(
        reasons,
        "terrain_above",
        "info",
        `${fmtKm(metrics.kmThreatenedAbove)} di percorso sotto pendii > 35° da cui una valanga può arrivare, anche se la traccia è poco ripida.`,
      );
    }
    if (metrics.kmGully >= MIN_SIGNIFICANT_KM && dangerUsed != null && dangerUsed >= 2) {
      addReason(reasons, "terrain_gully", "info", `${fmtKm(metrics.kmGully)} in canali o conche: la neve si accumula e il seppellimento è più profondo.`);
    }

    if (bInput && bulletin && bulletin.maxDanger != null) {
      // Regola 2/3/4: grado nel punto × pendenza efficace × zona critica.
      let km3Steep = 0; // grado 3 nel punto, ≥ 35°, quota/esposizione critica
      let km2Steep = 0; // grado 2 nel punto, ≥ 35°, quota/esposizione critica
      for (const leg of [input.terrain!.ascent, input.terrain!.descent]) {
        for (let i = 1; i < leg.length; i++) {
          const p = leg[i];
          const d = dangerAt(bInput, p.ele, p.aspect);
          const eff = effectiveSlope(p, d);
          if (eff == null || eff < 35) continue;
          if (d == null || !inProblemZone(bInput, p.ele, p.aspect)) continue;
          const seg = Math.max(0, p.km - leg[i - 1].km);
          if (d >= 3) km3Steep += seg;
          else if (d === 2) km2Steep += seg;
        }
      }
      if (dangerUsed != null && dangerUsed <= 3 && km3Steep >= MIN_SIGNIFICANT_KM) {
        addReason(
          reasons,
          "d3_steep_critical",
          "avoid",
          `Pericolo 3 (marcato) con ${fmtKm(km3Steep)} di pendii > 35° (o sotto pendii > 35°) in esposizione e quota critiche del bollettino: combinazione sconsigliata (Stop or Go: no-go).`,
        );
      }
      if (dangerUsed === 3) {
        const steepish = (metrics.maxSlope ?? 0) >= 30 || metrics.kmThreatenedAbove >= MIN_SIGNIFICANT_KM;
        if (steepish) {
          addReason(
            reasons,
            "d3",
            "expert",
            "Pericolo 3 (marcato): i distacchi sono possibili con un sovraccarico debole anche su pendii non estremi. Serve valutazione esperta: scegli pendii < 30° o evita le esposizioni critiche.",
          );
        } else {
          addReason(reasons, "d3_flat", "caution", "Pericolo 3 (marcato) ma terreno con versanti < 30° e senza pendii ripidi a monte: attenzione ai cambi di pendenza.");
        }
      }
      if (dangerUsed != null && dangerUsed <= 2 && km2Steep >= MIN_SIGNIFICANT_KM) {
        addReason(
          reasons,
          "d2_steep_critical",
          "caution",
          `Pericolo 2 (moderato) con ${fmtKm(km2Steep)} di pendii > 35° in esposizione e quota critiche: i distacchi sono possibili con sovraccarico forte. Evita i punti più ripidi, distanziati.`,
        );
      }
      if (flaggedStretches.length) {
        const pts = flaggedStretches.slice(0, 3).map((s) => `${s.legLabel} km ${s.kmStart.toFixed(2)}–${s.kmEnd.toFixed(2)} (${s.maxSlope}°${s.aspects.length ? ` ${s.aspects.join("-")}` : ""})`);
        addReason(reasons, "flagged_stretches", "info", `Tratti ripidi in zona critica: ${pts.join("; ")}${flaggedStretches.length > 3 ? `; altri ${flaggedStretches.length - 3}` : ""}.`);
      }
    }
    if (metrics.km40 >= MIN_SIGNIFICANT_KM && (dangerUsed ?? 0) >= 2) {
      addReason(reasons, "terrain_40", "info", `${fmtKm(metrics.km40)} su pendii > 40°: terreno molto ripido, in caso di caduta o distacco le conseguenze sono gravi.`);
    }
  }

  /* --- neve fresca / stazioni ---------------------------------------- */
  let freshSnowInfo = false;
  const fresh = (input.stations ?? []).filter((s) => s.observedAt != null && input.now - s.observedAt <= 48 * 3600_000);
  const recentDay = Math.abs(Date.parse(`${input.date}T12:00:00Z`) - input.now) <= 2.5 * 86_400_000;
  if (input.stations == null) {
    // non scaricate: nessuna info
  } else if (fresh.length === 0) {
    addReason(reasons, "stations_none", "info", "Nessuna stazione neve con misure recenti (< 48 h) nei dintorni.");
  } else {
    if (recentDay) freshSnowInfo = true;
    const hn24 = Math.max(0, ...fresh.map((s) => s.hn24Cm ?? 0));
    const hn72 = Math.max(0, ...fresh.map((s) => s.hn72Cm ?? 0));
    const best = fresh.slice().sort((a, b) => (b.hn72Cm ?? 0) - (a.hn72Cm ?? 0))[0];
    const txt = `Neve fresca misurata nelle stazioni vicine (max): ${Math.round(hn24)} cm in 24 h, ${Math.round(hn72)} cm in 72 h${best ? ` (${best.name}, ${best.distanceKm.toFixed(0)} km)` : ""}.`;
    if (recentDay && (hn24 >= 30 || hn72 >= 50)) {
      addReason(reasons, "fresh_snow", "expert", `${txt} Accumuli di questo ordine aumentano molto il pericolo: serve valutazione esperta.`);
    } else if (recentDay && (hn24 >= 20 || hn72 >= 30)) {
      addReason(reasons, "fresh_snow", "caution", `${txt} Neve fresca da valutare con attenzione, soprattutto con vento.`);
    } else {
      addReason(reasons, "fresh_snow", "info", txt);
    }
  }

  /* --- meteo --------------------------------------------------------- */
  const w = input.weather;
  if (!w) {
    missing.push("Previsioni meteo non disponibili per la data (neve fresca, vento, zero termico)");
  } else {
    if (w.snowfallCm != null) freshSnowInfo = true;
    const snow = w.snowfallCm ?? 0;
    if (w.snowfallCm != null && snow >= 20) {
      addReason(reasons, "forecast_snow", "expert", `Neve prevista in giornata: ${Math.round(snow)} cm. Con questi accumuli il pericolo sale rapidamente: serve valutazione esperta.`);
    } else if (w.snowfallCm != null && snow >= 10) {
      addReason(reasons, "forecast_snow", "caution", `Neve prevista in giornata: ${Math.round(snow)} cm: visibilità e pericolo possono peggiorare.`);
    }
    const gust = w.gustMaxKmh;
    if (gust != null) {
      const freshAny = snow >= 5 || fresh.some((s) => (s.hn24Cm ?? 0) >= 10);
      if (gust >= 70) {
        addReason(reasons, "wind", "expert", `Raffiche previste fino a ${Math.round(gust)} km/h: forte trasporto di neve, lastroni da vento e condizioni difficili in cresta.`);
      } else if (gust >= 50 && freshAny) {
        addReason(reasons, "wind", "expert", `Raffiche fino a ${Math.round(gust)} km/h con neve fresca disponibile: formazione di lastroni da vento.`);
      } else if (gust >= 50) {
        addReason(reasons, "wind", "caution", `Raffiche previste fino a ${Math.round(gust)} km/h: possibile trasporto di neve e accumuli sottovento.`);
      }
    }
    const fl = w.freezingLevelMaxM;
    if (fl != null && metrics?.eleMax != null && fl >= metrics.eleMax + 100) {
      addReason(
        reasons,
        "warm",
        "caution",
        `Zero termico previsto fino a ${Math.round(fl)} m, sopra la quota massima del percorso (${metrics.eleMax} m): rischio di valanghe di neve bagnata nel corso della giornata. Rientra presto.`,
      );
    } else if (fl != null) {
      addReason(reasons, "freezing", "info", `Zero termico previsto fino a ${Math.round(fl)} m.`);
    }
    visibilityReasons(reasons, w.visibility ?? null);
  }
  /* --- segnalazioni -------------------------------------------------- */
  if (input.reports == null) {
    missing.push("Segnalazioni recenti non scaricate");
  } else {
    for (const r of input.reports) {
      const def = RELEVANT_REPORT_KINDS[r.kind];
      if (!def || r.status !== "active") continue;
      const near = r.distanceM <= (r.kind === "avalanche" ? 1000 : 300);
      const recent = r.ageHours <= (r.kind === "avalanche" ? 72 : 24 * 7);
      let sev: ReasonSeverity = near && recent ? def.severityNear : "info";
      if (r.kind === "avalanche" && near && !recent) sev = "caution";
      const dist = r.distanceM < 1000 ? `${Math.round(r.distanceM / 10) * 10} m` : `${(r.distanceM / 1000).toFixed(1)} km`;
      addReason(
        reasons,
        `report_${r.kind}`,
        sev,
        `Segnalazione di ${def.label} a ${dist} dalla traccia, ${ageText(r.ageHours)}${r.description ? `: «${r.description.slice(0, 120)}»` : ""}.`,
      );
    }
  }

  /* --- incidenti storici -------------------------------------------- */
  if (input.incidents != null) {
    const near = input.incidents.filter((i) => (i.activity == null || SKI_INCIDENT_ACTIVITIES.has(i.activity)) && i.distanceKm <= 3);
    if (near.length) {
      const killed = near.reduce((s, i) => s + (i.killed ?? 0), 0);
      const steepAsp = new Set((metrics?.steepAspects ?? []).map((a) => a as string));
      const similar = near.filter(
        (i) =>
          i.distanceKm <= 1.5 &&
          i.aspect != null &&
          steepAsp.has(i.aspect) &&
          (i.elevationM == null || metrics?.eleMin == null || metrics?.eleMax == null || (i.elevationM >= metrics.eleMin - 300 && i.elevationM <= metrics.eleMax + 300)),
      );
      const fatalSimilar = similar.some((i) => (i.killed ?? 0) > 0);
      const sev: ReasonSeverity = fatalSimilar && (dangerUsed ?? 0) >= 2 ? "caution" : "info";
      addReason(
        reasons,
        "incidents",
        sev,
        `${near.length} incident${near.length === 1 ? "e" : "i"} da valanga storic${near.length === 1 ? "o" : "i"} entro 3 km (${killed} vittime)` +
          (similar.length ? `, ${similar.length} con esposizione e quota simili al percorso` : "") +
          ". Dato storico di consapevolezza, non predittivo.",
      );
    }
  } else {
    missing.push("Incidenti storici non scaricati");
  }

  /* --- tempi --------------------------------------------------------- */
  let latestStartMs: number | null = null;
  let expectedEndMs: number | null = null;
  const t = input.timing;
  if (t && t.durationMin != null && t.durationMin > 0) {
    const totalMin = Math.round(t.durationMin * PAUSE_FACTOR);
    const hh = `${Math.floor(totalMin / 60)} h ${String(totalMin % 60).padStart(2, "0")}`;
    if (t.sunsetMs != null) {
      latestStartMs = t.sunsetMs - (totalMin + SUNSET_BUFFER_MIN) * 60_000;
      const base = `Durata stimata ${hh} con soste; tramonto alle ${formatRomeTime(t.sunsetMs)}.`;
      const startMs = t.startTime ? romeLocalToMs(input.date, t.startTime) : null;
      if (startMs != null) {
        expectedEndMs = startMs + totalMin * 60_000;
        if (expectedEndMs > t.sunsetMs) {
          addReason(reasons, "after_sunset", "caution", `${base} Con partenza alle ${t.startTime} il rientro è previsto alle ${formatRomeTime(expectedEndMs)}, dopo il tramonto: anticipa la partenza o accorcia.`);
        } else if (expectedEndMs > t.sunsetMs - SUNSET_BUFFER_MIN * 60_000) {
          addReason(reasons, "near_sunset", "caution", `${base} Rientro previsto alle ${formatRomeTime(expectedEndMs)}: margine di luce scarso (< ${SUNSET_BUFFER_MIN} min).`);
        } else {
          addReason(reasons, "timing", "info", `${base} Rientro previsto alle ${formatRomeTime(expectedEndMs)}.`);
        }
      } else if (t.sunriseMs != null && latestStartMs < t.sunriseMs) {
        addReason(reasons, "daylight_short", "caution", `${base} La durata supera la luce utile del giorno: servono una partenza molto anticipata (frontale) o un itinerario più breve.`);
      } else {
        addReason(reasons, "timing", "info", `${base} Per rientrare con luce parti entro le ${formatRomeTime(latestStartMs)}.`);
      }
    }
  }

  /* --- esito --------------------------------------------------------- */
  let top: ReasonSeverity = "info";
  for (const r of reasons) if (SEV_RANK[r.severity] > SEV_RANK[top]) top = r.severity;

  const floor: Exclude<SafetyVerdict, "incomplete"> = top === "avoid" ? "avoid" : top === "expert" ? "expert" : top === "caution" ? "caution" : "favorable";

  let verdict: SafetyVerdict;
  if (floor === "avoid") {
    // Un criterio di esclusione vale anche con dati mancanti.
    verdict = "avoid";
  } else if (blocking) {
    verdict = "incomplete";
  } else if (floor === "favorable" && !freshSnowInfo) {
    // Mai verde senza alcuna informazione sulla neve fresca.
    verdict = "incomplete";
    missing.push("Nessuna informazione sulla neve fresca (previsioni o stazioni neve)");
  } else {
    verdict = floor;
  }

  // Ordina: motivi più gravi per primi, le info per ultime.
  const ordered = reasons.slice().sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity]);

  return {
    verdict,
    label: VERDICT_LABELS[verdict],
    hint: VERDICT_HINTS[verdict],
    reasons: ordered,
    missing,
    partialFloor: verdict === "incomplete" ? floor : null,
    metrics,
    dangerUsed,
    bulletin,
    latestStartMs,
    expectedEndMs,
  };
}

/* ------------------------------------------------------------------ */
/* Geometria                                                           */
/* ------------------------------------------------------------------ */

const M_PER_DEG = 111_320;

/** Distanza minima (m) di un punto dalla spezzata (approssimazione equirettangolare). */
export function minDistanceToTrackM(lng: number, lat: number, coords: readonly (readonly number[])[]): number {
  if (coords.length === 0) return Infinity;
  const k = Math.cos((lat * Math.PI) / 180);
  const px = lng * k * M_PER_DEG;
  const py = lat * M_PER_DEG;
  let best = Infinity;
  const proj = (c: readonly number[]): [number, number] => [c[0] * k * M_PER_DEG, c[1] * M_PER_DEG];
  let [ax, ay] = proj(coords[0]);
  best = Math.hypot(px - ax, py - ay);
  for (let i = 1; i < coords.length; i++) {
    const [bx, by] = proj(coords[i]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < best) best = d;
    ax = bx;
    ay = by;
  }
  return best;
}
