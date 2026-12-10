/**
 * Regole per portare la bici sul treno in Italia. Dati statici letti sulle pagine ufficiali Trenitalia
 * il 2026-12-10 (le pagine non riportano una data di aggiornamento). Non esaustivi: le regole cambiano
 * e alcune regioni hanno condizioni proprie, quindi la UI invita sempre a verificare prima di partire.
 * `asOf` = data della lettura della fonte ufficiale.
 */
import type { BikeOnTrainRule } from "./help-types";

const AS_OF = "2026-12-10";

export const BIKE_ON_TRAIN_IT: BikeOnTrainRule[] = [
  {
    service: "Trenitalia Regionale",
    rule:
      "Bici intera ammessa solo sui treni con il simbolo della bici e se c'è posto, con supplemento di 3,50 € valido tutto il giorno. Bici pieghevole chiusa gratis. Alcune regioni hanno condizioni proprie.",
    asOf: AS_OF,
    sourceUrl: "https://www.trenitalia.com/it/regionale/bici-e-mezzi-elettrici.html",
  },
  {
    service: "Intercity",
    rule:
      "Bici intera solo sui treni Intercity che offrono il servizio: una per viaggiatore, supplemento di 3,50 €, prenotazione obbligatoria, pochi posti.",
    asOf: AS_OF,
    sourceUrl: "https://www.trenitalia.com/it/intercity/comfort-a-bordo/trasporto-bici.html",
  },
  {
    service: "Frecce",
    rule: "Bici intera non ammessa: solo smontata e chiusa in una sacca, oppure pieghevole (gratis, misure massime limitate).",
    asOf: AS_OF,
    sourceUrl: "https://www.trenitalia.com/it/servizi/bici-al-seguito.html",
  },
];
