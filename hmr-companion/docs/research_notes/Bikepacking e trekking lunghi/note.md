# Bikepacking / ultra-cycling e trekking lunghi: panorama competitivo e lacune (dic 2026)

Metodo: ~12 ricerche web (WebSearch/WebFetch). Limiti: nessun thread Reddit/forum e' emerso dalle ricerche, quindi le "lamentele" sono in gran parte INFERENZE dalla struttura dei prodotti, non citazioni. Molte fonti sono pagine di vendor. Dati numerici non trovati sono dichiarati tali.

## Takeaway

1. La lacuna "risorse lungo la rotta con apertura all'orario di arrivo" **non e' piu' vuota**: Route Companion (iOS, set 2026) e UltraPace (early access, dichiara copertura Italia/Alpi) la coprono. Il nostro "prossima acqua/letto/cibo entro X km" non e' piu' un differenziatore da solo.
2. Dove nessuno sembra coprire (da verificare): un **piano integrato** per tappa che unisca risorse + vie di fuga (stazione con regole bici del treno) + emergenza (DAE, pronto soccorso, farmacia di turno) + check-in di rientro, **offline e in italiano**.
3. Per il trekking in rifugio il collo di bottiglia e' la **disponibilita' posti/prenotazione**, frammentata (sistemi per club/valle); gli aggregatori esistenti (HutScanner, The Hiking Club, TMB Planner) coprono soprattutto TMB/Alpi tedesche, non l'Italia (inferenza: non emersi risultati su Alte Vie italiane).
4. Dati Italia: OSM e' la base realistica, con copertura `opening_hours` irregolare; DAE e GTFS esistono ma frammentati per regione.

## Findings (con link)

### Strumenti bikepacking/ultra
- **Route Companion** (OSM, ~15,5 M luoghi; iOS 16+, Android beta; ciclismo/corsa/escursionismo; EN/DE/FR, niente italiano): trova acqua, bar, panetterie, negozi bici lungo la rotta in ordine di percorrenza con deviazione, stima l'arrivo da passo/dislivello e dice se il posto sara' aperto; avviso se chiude entro 30 min; se fallisce propone alternativa entro 10 km; import Strava/RWGPS/GPX/FIT; export Garmin/Wahoo/Hammerhead; meteo lungo la rotta. Free + Pro (1,99 $/mese, 14,99 $/anno, 19,99 $ una tantum). Copertura hours: in Svizzera ~2/3 negozi, meta' caffe', 4/10 ristoranti; "nel mondo e' inferiore". Ammette di non sapere chiusure del giorno. Fonte: https://the5krunner.com/2026/09/26/route-companion-stops-along-route/
- **UltraPace** (early access): GPX -> roadbook offline con rifornimenti e orari, dichiara regole di domenica per catena, copertura NL/BE/FR/DE/IT/Alpi, OSM + dati acqua pubblici. Dichiarazioni di marketing, non verificate. https://ultrapace-site.pages.dev/
- **BikepackPro** (solo iPhone): 30+ categorie POI lungo rotta con orari quando disponibili. https://apps.apple.com/app/id6737000269
- **Backpacking Light TRIPS**: GPX + ritmo/energia + punti di rifornimento (solo cibo). https://support.backpackinglight.com/article/224-use-resupply-points
- **Wahoo/Komoot/RWGPS**: i POI della mappa base NON vengono trasferiti sul dispositivo se non aggiunti alla rotta; i tipi acqua differiscono per servizio ("Public Water Fountains" Komoot, "Water" RWGPS, "Water Source" Strava). Nessuna menzione di orari/open-at-arrival. https://support.wahoofitness.com/hc/en-us/articles/30255756674194
- **Bikepacking.com** guida alla pianificazione: il metodo consigliato resta manuale (mappare ogni punto, tratta piu' lunga senza rifornimento, backup, contattare negozi locali, waypoint su GPS e carta). https://bikepacking.com/bikepacking-101/route-planning/ ; roadbook ultra fatto a mano: https://rovingcyclist.substack.com/p/how-i-make-a-route-card-for-ultra
- Non verificato (nessun risultato): feature specifiche di Komoot/RWGPS/cycle.travel/Gaia/Outdooractive su orari, vento/caldo per tappa, rideability gravel. Da controllare direttamente.

### Eventi italiani / scena
- **Italy Divide**: 10a edizione 2026 (partenza 30 aprile, Bari), 3 percorsi da 700 a 1.650 km (XL ~29.000 m D+); >2.200 partecipanti cumulati in 10 edizioni, 12 regioni; iscrizione bikepacking 270 -> 350 EUR; 11a edizione 2027 con tre nuovi percorsi gravel verso il Garda. https://bikepacking.com/event/italy-divide-2026/ ; https://www.italydivide.it/registrations ; https://www.tour-magazin.de/en/tours/italy/italy-divide-2027-trois-nouveaux-itineraires-de-gravel-vers-le-lac-de-garde/
- TCR 2026: partenza Trondheim 19 luglio, verso Tatra/Balcani/Grecia; numero partecipanti non trovato. https://dotwatcher.substack.com/p/tcr-start-list-2026
- Tuscany Trail, Hellenic Mountain Race, Badlands, Race Across Italy: numeri NON trovati. Stima sul mercato: nicchia (centinaia per evento, non migliaia) -> INFERENZA, da verificare.
- Tracking (Dotwatcher, Trackleaders, MapProgress, Follow My Challenge): non ricercati in dettaglio; ruolo e' il live tracking per spettatori, non la pianificazione di rifornimenti (inferenza).

### Trekking multi-giorno e rifugi
- **Hut Reservation** (DAV, OeAV, SAC, AVS; ~1,5 M prenotazioni/anno; sostituisce alpsonline da inverno 2024-25; adesione dei rifugi volontaria, quelli fuori non compaiono). https://www.alpenverein.de/artikel/onlinereservierungssystem-der-alpenvereinshutten_c060cfdc-a751-43ae-adc2-0d3e3e640bda ; https://www.alpenverein.de/artikel/frequently-asked-questions-online-hut-reservation-system_66c4c0e2-f60d-48d8-befa-0f19a2a49be7
- **CAI**: ha sezione "Rifugi e bivacchi" con piattaforma di prenotazione propria; non risulta su Hut Reservation (fonte secondaria UIAA, da verificare). https://www.theuiaa.org/planning-an-alpine-summer-huts-routes-and-booking-support/
- **Aggregatori disponibilita'**: HutScanner (iPhone, beta, dati da siti dei rifugi, "best effort"); The Hiking Club (100+ rifugi, ~120 strutture 2026, integra TMB Planner; non copre rifugi che prenotano solo per telefono/email). https://apps.apple.com/app/id6782718276 ; https://parakeet-sawfish-9h3k.squarespace.com/blog/accommodation-availability
- **TMB**: sistema Association des Gardiens (solo membri); esaurimento posti a luglio-agosto; prenotazioni 2027 aperte il 15 ott 2026; Gouter e Tete Rousse chiusi dall'11 ago 2026 per rischio crolli (stato incerto); proposta francese di obbligo di prenotazione per il TMB (da verificare). https://montourdumontblanc.com/en/faq ; https://www.alltrails.com/blog/planning-to-hike-the-tour-du-mont-blanc-in-2027-heres-what-might-change-and-why ; https://fr.euronews.com/voyages/2026/08/15/affluence-au-mont-blanc-bientot-des-randonnees-uniquement-sur-reservation
- **FarOut**: TMB venduto come mappa in-app (~15-18 EUR); recensioni miste (offline, sblocco acquisti, GPX gratuiti altrove). Alta Via e GR20: non confermati. https://shop.faroutguides.com/products/tour-du-mont-blanc-map
- Italia: app regionali (es. "Rifugi di Lombardia", CAI Vipiteno) e siti terzi; non emerso un database nazionale con stato aperto/chiuso in tempo reale. https://apps.apple.com/it/app/rifugi-di-lombardia/id670962280
- refuges.info / bivacchi: non verificati in questa sessione.

### Emergenza e "durante il viaggio"
- OSM Italia: progetto del mese dic 2025 su DAE e idranti; ~6.316 DAE mappati (Lombardia 991, Piemonte 872 al momento della pagina). Registri regionali (E-R RespondER, Piemonte, Trento, Lombardia AREU, Sicilia SEUS, Bolzano) con licenze diverse (CC-BY 4.0; Bolzano CC0); non copiabili in OSM senza licenza compatibile; proposta bot `dae-bot-italia`. Nessun registro nazionale unico. Visualizzatori: OpenAEDMap, MapComplete, OsmAnd. https://community.openstreetmap.org/t/progetto-del-mese-dicembre-2025-defibrillatori-e-idranti/138745 ; https://wiki.openstreetmap.org/wiki/IT:Tag:emergency%3Ddefibrillator ; https://community.openstreetmap.org/t/proposta-bot-dae-bot-italia/144956
- Non emersa alcuna app che combini DAE + pronto soccorso + farmacia + vie di fuga per una rotta off-grid (assenza di evidenza, non prova).
- Nota: i DAE urbani sono poco utili in quota; il valore e' nei fondovalle/paesi lungo il percorso (inferenza).

### Trasporti / vie di fuga
- Trenitalia regionale: supplemento bici tipico 3,50 EUR (varia per regione: Campania 2 EUR, gratis in alcune regioni e nei festivi), informativa aggiornata luglio 2023; Intercity: servizio bici 12 EUR con prenotazione e posti limitati; Frecce/Italo: solo bici smontata/piegata in sacca (fonti secondarie, dimensioni discordanti). https://www.trenitalia.com/it/servizi/a-bordo/bici-al-seguito.html ; https://www.trenitalia.com/en/html/trenitalia/Informativa-bici-al-seguito_ENG.html
- GTFS: statico diffuso ma frammentato; NAP nazionale in NeTEx (nap-1926.it, non tutte le API aperte); GTFS-RT aperto solo in poche citta'. https://wiki.openstreetmap.org/wiki/IT:General_Transit_Feed_Specification ; Transitous: https://www.github.com/public-transport/transitous

## Gaps nobody covers (inferenze, in ordine di rilevanza)

1. **Piano di fuga per tappa con regole bici**: "dal km 140 la stazione piu' vicina e' X, ultimo treno alle HH:MM, sul regionale la bici e' ammessa/costa 3,50, sull'Intercity serve prenotazione, sulle Frecce no". Nessuno trovato che unisca posizione lungo la rotta + orari + regole bici. Alto valore per bikepacking e per sicurezza.
2. **Roadbook di sopravvivenza in italiano, offline e stampabile** (PDF/GPX con waypoint + tabella km/ora di arrivo/aperto-chiuso). Route Companion e UltraPace lo fanno in parte ma senza italiano (RC) o in early access (UP); il vantaggio e' localizzazione + domeniche/pausa pranzo/festivi italiani + integrazione con SOS.
3. **Incertezza esplicita sugli orari**: tutti dichiarano che i dati OSM sono stimati. Nessuno mostra "affidabilita'" (hours presenti? check_date? tipo di negozio?) ne' il "buco notturno": dopo le 21 tra X e Y non c'e' niente di certo aperto -> piano B (distributori h24, fontane, bivacchi).
4. **Disponibilita' rifugi italiani per tappa** con alternative (bivacco/B&B/fondovalle) e stato aperto/chiuso stagionale: frammentato fra CAI, AVS, regioni; gli aggregatori coprono TMB/Alpi di lingua tedesca. Difficile da automatizzare (non c'e' API unica): serve dato manuale/curato o link di prenotazione per rifugio.
5. **Emergenza unificata lungo la rotta**: PS/guardia medica, farmacia (turni), DAE, rifugi/bivacchi come riparo, copertura telefonica. Nessuna app trovata che la mostri per una rotta offline; DAE a macchia di leopardo.
6. **Condizioni gravel/rideability e meteo per tappa** (vento di faccia, caldo, temporali pomeridiani): non verificato quanto lo coprano i concorrenti; in Alpi/Appennino l'info su sterrati chiusi/fango/frane e' tipicamente tramite gruppi social (inferenza).
7. **Acqua affidabile**: OSM `drinking_water` e' disomogeneo, stagionale (fontane chiuse d'inverno, secche in estate); manca un indicatore di affidabilita' per stagione.
8. **Chiusure sentieri/strade** (frane, ordinanze, neve): nessuna fonte unica in Italia (inferenza).

## Product implications per l'app (ordinate per valore/sforzo)

| # | Feature | Valore | Sforzo | Note |
|---|---|---|---|---|
| 1 | **"Aperto all'arrivo"** sulle risorse lungo la rotta (ETA da passo reale + opening_hours OSM) con semaforo di affidabilita' (hours assenti = grigio, non verde; avviso se chiude <30 min; festivi italiani) | Alto | Basso-medio (ETA e race mode gia' esistono) | Livello minimo per non restare dietro a Route Companion/UltraPace |
| 2 | **Buchi di rifornimento**: segmenti >X km senza acqua/cibo certi, soprattutto di notte/domenica, con piano B | Alto | Basso | Differenziatore reale vs "nearby search" |
| 3 | **Via di fuga per tappa**: stazioni/fermate raggiungibili, distanza, ultimo treno (GTFS regionali ove disponibili), tabella regole bici per vettore/regione (dati statici curati, con data e link ufficiale) | Alto | Medio | Regole bici cambiano: mostrare "verificato il ..." |
| 4 | **Roadbook PDF/GPX offline in italiano** con tabella risorse, ETA e qualita' dato; waypoint esportabili su Garmin/Wahoo/Hammerhead | Alto | Medio | Sostituisce fogli di calcolo/My Maps |
| 5 | **Pannello emergenza lungo la rotta**: PS, farmacie, DAE (OSM + registri open dove la licenza lo consente), rifugi/bivacchi come riparo; integrato con SOS e check-in | Medio-alto | Medio | Verificare licenze (CC-BY richiede attribuzione) |
| 6 | **Tappe trekking con alternative**: per ogni tappa rifugio + bivacco/fondovalle + link prenotazione ufficiale (CAI/Hut Reservation/AVS), stato stagionale curato manualmente per un set di itinerari (Alte Vie, Sentiero Italia, Via Alpina) | Medio-alto | Alto (dati) | Partire da 5-10 itinerari iconici, non da copertura totale |
| 7 | Segnalazioni utenti ("chiuso/fontana secca") con scadenza, come fa Route Companion | Medio | Medio | Richiede massa critica; iniziare con sync tra gruppi/eventi |
| 8 | Meteo per tappa (vento, caldo, temporali) sovrapposto a ETA | Medio | Medio | Fonte meteo gia' integrata (verificare) |
| 9 | Pagine evento (Italy Divide, Tuscany Trail ecc.) con GPX ufficiale + roadbook generato | Medio | Basso | Canale di acquisizione, partnership organizzatori |

## Open questions

- Quanto coprono davvero Komoot, RWGPS, cycle.travel e Gaia su orari/acqua? (non verificato; fare prova pratica con 1 GPX Italy Divide.)
- UltraPace e Route Companion: reale qualita' in Italia? Testare con una rotta italiana (domenica, Appennino) prima di fissare il posizionamento.
- Copertura `opening_hours` e `amenity=drinking_water` lungo rotte italiane tipiche: misurare con Overpass/taginfo su 2-3 GPX, non assunta.
- Quali regioni pubblicano GTFS statico usabile (e licenza)? Verificare NAP nazionale e Transitous.
- CAI: esiste un dato aperto/API su rifugi e prenotazioni? Termini d'uso per link/scraping?
- Numeri partecipanti reali per Tuscany Trail, Hellenic Mountain Race, Badlands, Race Across Italy; dimensione del mercato indirizzabile.
- Lamentele reali su Reddit/Dotwatcher/forum: da raccogliere con ricerca diretta (non riuscita via web search).
- Regole bici Trenitalia/Trenord/FS regionali: rilevare dai siti ufficiali e datare.
