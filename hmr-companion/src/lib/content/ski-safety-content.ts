/**
 * Contenuti di sicurezza per lo scialpinismo: checklist pre-partenza e ricerca in valanga.
 * Indicazioni generali di buona pratica (CAI, SLF, AINEVA): non sostituiscono formazione e corsi.
 */

export type PredepartureItem = { id: string; text: string; hint?: string };
export type PredepartureGroup = { id: string; title: string; items: PredepartureItem[] };

export const SKI_PREDEPARTURE: PredepartureGroup[] = [
  {
    id: "info",
    title: "Informazione e decisione",
    items: [
      {
        id: "bulletin",
        text: "Letto il bollettino valanghe ufficiale di oggi (grado, quote, esposizioni, problemi)",
        hint: "Il grado vale per l'intera regione, non per il singolo pendio.",
      },
      { id: "weather", text: "Controllato meteo, vento, zero termico e neve fresca delle ultime 72 h" },
      { id: "plan", text: "Itinerario scelto in base a grado e capacità del gruppo, con alternativa più facile", hint: "In caso di dubbio si rinuncia o si cambia meta." },
      { id: "told", text: "Qualcuno sa dove vai, con chi e a che ora conti di rientrare" },
      { id: "time", text: "Orario di inversione di marcia stabilito (rientro con luce)" },
    ],
  },
  {
    id: "artva",
    title: "ARTVA, pala e sonda",
    items: [
      { id: "kit", text: "Ognuno ha ARTVA, pala e sonda, indossati/nello zaino (non nello zaino chiuso sugli sci)" },
      { id: "batt", text: "Batterie degli ARTVA cariche (sopra il 50 %)" },
      {
        id: "test",
        text: "Controllo ARTVA di gruppo al parcheggio: tutti in invio, uno alla volta in ricerca passa da ognuno",
        hint: "Verifica che ogni apparecchio trasmetta e che il ricevente li veda tutti.",
      },
      { id: "switch", text: "Tutti sanno passare da invio a ricerca e usare sonda e pala" },
    ],
  },
  {
    id: "partner",
    title: "Compagni (partner check)",
    items: [
      { id: "partner", text: "Parlato con i compagni di rischio, capacità e limiti: ognuno può dire «stop»" },
      { id: "spacing", text: "Concordato di scendere e attraversare i pendii ripidi uno alla volta" },
      { id: "leader", text: "Concordato chi guida e chi decide in caso di dubbi" },
    ],
  },
  {
    id: "gear",
    title: "Attrezzatura",
    items: [
      { id: "phone", text: "Telefono carico, traccia scaricata offline, batteria di riserva" },
      { id: "firstaid", text: "Kit di primo soccorso e coperta termica" },
      { id: "layers", text: "Strati caldi di riserva, guanti di scorta, frontale" },
      { id: "skins", text: "Pelli, coltelli e (se serve) ramponi e piccozza controllati" },
    ],
  },
];

export const SKI_AVALANCHE_RESCUE_INTRO =
  "In caso di travolgimento ogni minuto conta: la probabilità di sopravvivenza cala rapidamente dopo i primi 15 minuti. La ricerca la fanno i compagni, non i soccorsi.";

export const SKI_AVALANCHE_RESCUE: { title: string; detail: string }[] = [
  { title: "Fermati e osserva", detail: "Controlla che non ci siano altre valanghe in arrivo; memorizza il punto in cui hai visto la persona per l'ultima volta." },
  { title: "Chiama il 112", detail: "Appena possibile e senza ritardare la ricerca: se siete in più, uno chiama mentre gli altri cercano." },
  { title: "ARTVA in ricerca", detail: "Tutti i superstiti passano in ricerca; prima ricerca a vista e a segnale, poi ricerca fine." },
  { title: "Sondaggio", detail: "Sonda di precisione nel punto di minima distanza per localizzare la persona." },
  { title: "Scavo", detail: "Scava a V dal lato di valle, in più persone a turno; libera prima il viso e le vie aeree." },
  { title: "Dopo il ritrovamento", detail: "Proteggi dal freddo, gestisci le funzioni vitali, resta al telefono con il 112." },
];
