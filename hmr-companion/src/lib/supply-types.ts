/**
 * Rifornimenti lungo il percorso: contratto tra server (candidati vicino alla traccia)
 * e pianificatore puro (orari di arrivo, aperto/chiuso, buchi, vie d'uscita per tappa).
 */
import type { OpenInfo } from "./help-types";

export type SupplyCategory = "water" | "food" | "sleep" | "bike" | "bailout";

/** Punto utile vicino alla traccia, già proiettato sul percorso. */
export type SupplyCandidate = {
  /** id `outdoor_features` oppure `osm:node/123` per i punti presi da Overpass. */
  id: string;
  /** Kind `outdoor_features` o sintetico per Overpass: `shop_convenience`, `shop_bakery`, `bar`, `fast_food`. */
  kind: string;
  kindLabel: string;
  category: SupplyCategory;
  name: string | null;
  lat: number;
  lng: number;
  /** km dalla partenza del punto del percorso più vicino. */
  alongKm: number;
  /** Distanza dal percorso in metri (deviazione in linea d'aria). */
  offRouteM: number;
  ele: number | null;
  openingHours: string | null;
  /** Ultima verifica sul posto (`check_date:opening_hours`, `check_date`, `survey:date`), `YYYY-MM[-DD]`. */
  checkDate: string | null;
  /** `seasonal=yes` o chiuso d'inverno dichiarato. */
  seasonal: boolean;
  phone: string | null;
  website: string | null;
  /** Avvertenza sull'acqua (es. "Sorgente: portata e potabilità da verificare"). */
  waterCaveat: string | null;
  /** Distributore con negozio (`shop=*` sul distributore). */
  hasShop: boolean;
  source: "local" | "overpass";
};

export type SupplyCandidatesResponse = {
  routeKm: number;
  generatedAt: string;
  source: "local" | "local+overpass";
  /** Completamento OSM ancora in corso sul server: richiedere di nuovo tra poco. */
  pending?: boolean;
  candidates: SupplyCandidate[];
};

/** Affidabilità dell'informazione sull'orario. */
export type Reliability = "high" | "medium" | "low";

/** Candidato con orario di arrivo stimato e stato a quell'ora. */
export type PlannedStop = {
  candidate: SupplyCandidate;
  /** ISO dell'arrivo stimato. */
  eta: string;
  /** Es. "sab 14 dic, 14:20". */
  etaLabel: string;
  /** Giorno della gita (1 = primo). */
  day: number;
  open: OpenInfo;
  reliability: Reliability;
  /** Es. "Orari verificati (2025-06)", "Orari da OSM", "Orari sconosciuti". */
  reliabilityLabel: string;
  /** Acqua garantita all'arrivo (fontana sul percorso o locale aperto). */
  waterSure: boolean;
  /** Cibo garantito all'arrivo (locale/negozio aperto). */
  foodSure: boolean;
  /** Raggiungibile senza deviazione significativa. */
  onRoute: boolean;
};

export type SupplyGap = {
  category: "water" | "food";
  fromKm: number;
  toKm: number;
  /** Ore in movimento stimate nel tratto. */
  hours: number;
  fromEta: string;
  toEta: string;
  /** Il tratto passa di notte (21-6). */
  night: boolean;
  /** Il tratto cade di domenica o in un festivo. */
  holiday: boolean;
  severity: "warn" | "danger";
  /** Alternative incerte o con deviazione nel tratto (orari sconosciuti, chiusi, fuori percorso). */
  planB: PlannedStop[];
};

export type StageBailout = {
  day: number;
  fromKm: number;
  toKm: number;
  train: PlannedStop | null;
  bus: PlannedStop | null;
  lift: PlannedStop | null;
};

export type SupplyPlan = {
  start: { iso: string; assumed: boolean };
  finish: { iso: string };
  thresholds: { waterHours: number; foodHours: number };
  stops: PlannedStop[];
  gaps: SupplyGap[];
  bailouts: StageBailout[];
  /** Dove dormire vicino alla fine di ogni tappa (tranne l'ultima). */
  sleepNearStageEnd: { day: number; km: number; options: PlannedStop[] }[];
};
