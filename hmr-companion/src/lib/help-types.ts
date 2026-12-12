/**
 * Contratto dati di "Aiuto qui": cosa c'è di utile vicino a un punto quando serve
 * (emergenza, riparo, acqua, cibo, bici, come abbandonare).
 * Condiviso tra API (`GET /api/v2/help/nearby`) e UI (`/v2/aiuto`). Solo tipi, nessuna logica.
 */

export type HelpGroupId = "emergency" | "shelter" | "water" | "food" | "bike" | "bailout";

/** Stato di apertura calcolato dagli orari OSM. "unknown" = orari assenti o non interpretabili (mostrare in grigio). */
export type OpenState = "open" | "closed" | "unknown";

export type OpenInfo = {
  state: OpenState;
  /** Testo breve in italiano, es. "Aperto · chiude alle 19:30", "Chiuso · apre alle 8:00", "Orari sconosciuti". */
  label: string;
};

export type HelpItem = {
  /** Id stabile (es. id della feature outdoor o "osm:node/123"). */
  id: string;
  /** Tipo outdoor (es. "hospital", "pharmacy", "defibrillator", "alpine_hut", "train_station"). */
  kind: string;
  /** Etichetta italiana del tipo (es. "Farmacia"). */
  kindLabel: string;
  name: string | null;
  lat: number;
  lng: number;
  /** Distanza in linea d'aria dal punto richiesto, in metri. */
  distanceM: number;
  /** Direzione dal punto richiesto, gradi da nord in senso orario (0-360). */
  bearingDeg: number;
  ele: number | null;
  phone: string | null;
  website: string | null;
  /** Orari OSM grezzi, se presenti. */
  openingHours: string | null;
  open: OpenInfo;
  /** Note brevi utili (es. "Pronto soccorso", "Accesso 24 ore", "Custodito"). */
  notes: string[];
};

export type HelpGroup = {
  id: HelpGroupId;
  /** Titolo italiano del gruppo, es. "Emergenza", "Riparo", "Acqua", "Cibo", "Bici", "Come abbandonare". */
  label: string;
  /** Raggio massimo cercato per il gruppo, in metri. */
  radiusM: number;
  /** I più vicini, ordinati per distanza (al massimo qualche voce per tipo). */
  items: HelpItem[];
};

/** Regola per portare la bici sul treno (dati statici, datati e con fonte ufficiale). */
export type BikeOnTrainRule = {
  /** Es. "Trenitalia Regionale", "Intercity", "Frecce". */
  service: string;
  /** Es. "Bici intera ammessa con supplemento (circa 3,50 €, varia per regione)". */
  rule: string;
  /** Data dell'informazione (ISO, es. "2023-07-01"). */
  asOf: string;
  /** Link alla pagina ufficiale da verificare prima di partire. */
  sourceUrl: string;
};

export type HelpNearbyResponse = {
  at: { lat: number; lng: number };
  /** Istante del calcolo (ISO): serve anche per mostrare l'età dei dati in cache offline. */
  generatedAt: string;
  /** "local" = solo DB locale; "local+overpass" = completato con Overpass per i tipi mancanti. */
  source: "local" | "local+overpass";
  groups: HelpGroup[];
  /** Regole bici sul treno, mostrate nel gruppo "Come abbandonare". Vuoto fuori dall'Italia. */
  bikeOnTrain: BikeOnTrainRule[];
};
