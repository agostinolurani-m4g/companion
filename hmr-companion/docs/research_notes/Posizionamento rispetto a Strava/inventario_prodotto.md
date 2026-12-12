# Inventario prodotto HMR Companion (studio del codice locale, dicembre 2026)

Nota metodologica: studio solo del codice in `C:\dev\poc\hmr-companion` (letti README, `docs/ricerca-mercato.md`, `git log`, route `src/app/v2`, lib in `src/lib`, alcuni componenti). Le "fonti" sono percorsi di file (relativi a `C:\dev\poc\hmr-companion\` salvo diversa indicazione). Non ho eseguito l'app, non ho aperto il DB: le affermazioni sono su cio' che il codice implementa, non su cio' che e' popolato o usato in produzione. Nessuna fonte web consultata.

## 1. Elenco funzioni utente per job-to-be-done

### Takeaway
Il prodotto e' una web app (PWA) italiana multi-sport (14 attivita') che copre l'intero ciclo pianifica -> decidi -> naviga -> sicurezza -> registra/condividi, con un nucleo forte nella montagna invernale (scialpinismo) e nella sicurezza, piu' una modalita' gara nata per la Hellenic Mountain Race 2026. Strati "Strava/Komoot" (segmenti, feed, allenamento, navigazione) sono stati aggiunti in 3 giri successivi di gap analysis.

### Cited Findings
Perimetro sport: 14 attivita' (road, gravel, mtb, hike, trail_run, ski, snowshoe, nordic, ferrata, walk, run, ebike, bikepacking, alpinism) — `src/lib/sports.ts`.

Navigazione app (v2): Mappa/Pianifica, Esplora, Gruppi, Novita' (feed), Sicurezza, Live (marcato `demo: true`), Segmenti, Panorama, Foto — `src/lib/v2-nav.ts`. Route v2: esplora, feed, foto, gite, groups, live, me, panorama, plan, professionisti, scialpinismo (esplora/nuova), segmenti, sicurezza, sos, u/[username], admin — `src/app/v2/**/page.tsx`.

**Pianificare**
- Planner multi-sport con routing (OpenRouteService/HeiGIT, fallback OSRM solo auto; segnala routing degradato), tappe, pernotti, pianificazione multi-giorno senza traccia salvata, potatura delle "spur" andata-e-ritorno, dislivello da DEM campionato ogni 25 m — `.env.example`, `src/lib/openrouteservice-route.ts`, `src/lib/multiday.ts`, git `9cbaa51`, `c101ea5`.
- Giro ad anello: partenza + distanza o durata -> fino a 3 proposte (lunghezza, D+, tempo, popolarita') — `docs/ricerca-mercato.md` (terzo giro), `src/lib/roundtrip*.ts`.
- Highlights comunitari (punti consigliati con voti, copertina da foto vicine) e "Tappa" per passarci; foto lungo il percorso entro 300 m — `src/lib/highlights/*`, `src/app/api/v2/highlights/along`, `src/app/api/v2/photos/along`.
- Estrazione metadati gita da racconto testuale/vocale (nome, zona, D+, difficolta', esposizione) — `src/lib/outing-extract.ts`, `src/app/api/v2/outings/extract`.
- Pressione lunga sulla mappa: quota, pendenza, esposizione, alba/tramonto, coordinate DMS/UTM/LV95, link `#map=` — `docs/ricerca-mercato.md`, `src/lib/coords-format.ts`, `src/lib/place-info.ts`.
- Esplora: percorsi per area visibile (bbox indicizzate), filtri sport; catalogo importato OSM + camptocamp (vedi sez. 2) — README sez. v2.

**Decidere go/no-go**
- Pannello condizioni per sport: meteo orario 3 giorni (temperatura, precipitazione, raffiche, CAPE, indice fulmini, zero termico, neve fresca, vento a 700 hPa) — `src/lib/conditions.ts`.
- Meteo di precisione per punti dell'itinerario (partenza, quota massima, pernotti), alla quota reale, con confronto tra 6 modelli (ICON-CH1 1 km, AROME HD 1,5 km, ICON-D2, ICON-2I, ICON-EU, ECMWF IFS), fino a 12 punti e 10 giorni, comfort del sacco a pelo, stress termico (wind chill, bulbo umido, rigelo) — `src/lib/precision-weather.ts`, `src/lib/thermal.ts`.
- Scialpinismo: "Controllo sicurezza" pre-gita con 5 esiti (avoid/expert/caution/favorable/incomplete); mai verde con dati mancanti; combina bollettino, terreno DEM, segnalazioni, incidenti storici, stazioni neve, meteo e tempi; regole ispirate a riduzione di Munter e Stop or Go — `src/lib/ski-safety.ts`, `src/components/v2/V2SkiSafetyCheck.tsx`, `V2SkiPredeparture.tsx`.
- Terreno valanghivo dal DEM: pendenza/esposizione del versante per punto, rosa delle esposizioni, dimensione/forma del pendio, pendii a monte entro 500 m (angolo >= 22), rischio per tratto a 3 colori incrociato col bollettino — `src/lib/ski-terrain.ts`, `docs/ricerca-mercato.md`.
- Bollettini montagna (testo) e allerte MeteoAlarm lungo il percorso; webcam; stazioni neve misurate — `src/lib/mountain-weather/*`, `src/lib/webcams/*`, `src/lib/snow-stations/*`.
- Panorama vette dal DEM (fino a 80 km, curvatura e rifrazione, nomi vette, bussola, AR con fotocamera, linea del sole con alba/tramonto reali dietro le creste) — `src/lib/panorama-engine.ts`, `src/lib/panorama.worker.ts`, `src/lib/sun.ts`.

**Navigare**
- Naviga: indicazioni vocali in italiano, salite in arrivo, fuori rotta + ricalcolo, camera 3D che segue, schermo sempre acceso, modalita' Simula — `src/lib/nav/*` (geo, maneuvers, offroute, progress, snap, voice).
- Mappe offline: scarica area visibile (vettoriale fino a z14, DEM, font) via service worker; pagine/API v2 gia' viste restano disponibili — `src/lib/offline/area.ts`, `public/sw.js` (README), git `5bd9d44`. Limite dichiarato: rilievo precalcolato e overlay raster pendenza NON ancora offline (`docs/ricerca-mercato.md`, "Prossimi passi").
- Mappe: Topo in stile svizzero su OpenFreeMap, swisstopo (carta + SWISSIMAGE in CH), Esri imagery fuori CH, DEM Mapterhorn, rilievo precalcolato PMTiles, palette "Swiss night" — README, `src/lib/map/*`, git `f879a6e`, `ed8e5f4`, `8a98748`.
- 3D realistico: neve sul terreno (quota neve da Open-Meteo o media stagionale, vento, esposizione), roccia scura, alberi procedurali per specie/quota, massi, edifici — `docs/ricerca-mercato.md` (terzo giro), `src/lib/map/snow-cover.ts`.
- Sorvolo 3D con "Salva video" WebM — `src/lib/map/flyover-path.ts`.

**Sicurezza** (dettaglio in sez. 3)
- Pagina SOS pubblica (senza login), checklist per sport, scala pericolo valanghe, soccorso valanga, check-in di rientro, contatti di emergenza — `src/app/v2/sos/page.tsx`, `src/components/v2/V2Safety.tsx`, `src/lib/safety/*`.

**Registrare / condividere**
- Import attivita' da file (GPX/FIT) e Strava (OAuth, ultimi 12 mesi, sync al login ogni >= 1 h) — `src/lib/activities/parse-files.ts`, `src/lib/integrations/strava.ts`, `sync.ts`.
- Foto con geotag (acquisizione in-app, galleria lightbox, miniature raggruppate sulla mappa) — `src/components/v2/V2PhotoCapture.tsx`, `V2PhotoLightbox.tsx`, `src/lib/photo-geo.ts`.
- Gite: piano + resoconto (outings), split dal concetto di traccia per ogni sport — git `2636671`, `src/lib/outings*.ts`.
- Heatmap personale/community — `src/lib/activities/heatmap.ts`, `src/app/api/v2/heatmap`.
- Segnalazioni sul campo (vedi sez. 3).

**Competere / motivazione**
- Segmenti stile Strava: creazione da attivita' o percorso, auto-match su tutte le attivita' importate anche passate (partenza/arrivo entro 35 m, aderenza 90% dei campioni entro 45 m), classifica sempre/12 mesi/30 giorni, Local Legend 90 giorni, PR, notifiche (PR, corona presa/persa), discese per MTB/sci, classifiche per genere facoltativo — `src/lib/segments/match.ts`, `store.ts`, `docs/ricerca-mercato.md`.
- Allenamento: Fitness/Fatica/Forma (modello Banister, CTL 42 gg / ATL 7 gg, TRIMP con FC o stima da durata/ritmo/dislivello), calendario 52 settimane, record personali (1/5/10 km, mezza, bici, D+ in 1 h) — `src/lib/activities/fitness.ts`, `best-efforts.ts`.

**Scoprire**
- Esplora con catalogo percorsi, Panorama, Highlights, foto, linee di sci per grado Toponeige, altezza neve modellata — `src/app/v2/esplora`, `docs/ricerca-mercato.md`.
- Professionisti verificati (directory) — sez. 3.

**Comunita'**
- Profili `/v2/u/[username]`, follow, feed "Attivita'/Novita'" con complimenti (kudos) e commenti, notifiche, moderazione (segnala/blocca/coda) — `src/lib/feed/*`, `src/app/api/v2/{follow,kudos,comments,moderation}`, `src/lib/social-moderation.ts`.
- Gruppi: ruoli owner/admin/member con 14 azioni permesse, link d'invito, richieste di ingresso, messaggi con menzioni, RSVP, punto d'incontro, export .ics, non letti — `src/lib/groups-pure.ts`, `src/components/v2/V2Group*.tsx`.

**Modalita' gara (HMR)** — sez. 5.

### Inferences
- Copertura funzionale ampia ma poco profonda in alcune aree "Strava-like" (feed, kudos, allenamento): sono presenti come checklist, non come differenziatori.
- Il "centro di gravita'" reale per densita' di logica originale e' scialpinismo/sicurezza/dati aperti alpini, non il tracking sportivo.

### Gaps
- Non verificato quante gite/utenti/segmenti esistano realmente nel DB (`data/hmr.db` = ~671 MB al 3/12/2026, ma non ispezionato).
- Nessuna app nativa, nessun GPS in background: la registrazione di una attivita' in tempo reale non risulta implementata (esiste import da file/Strava e "Naviga"; non ho trovato un "record activity"). Da verificare con ricerca mirata se rilevante.

---

## 2. Fonti dati aperte integrate e valore combinato

### Takeaway
L'asset distintivo e' l'aggregazione, in un solo stack e gratis, di bollettini valanghe EAWS di 24 servizi (Alpi, Appennino, Pirenei), 7 reti di stazioni neve, incidenti valanghosi storici SLF dal 1970, allerte MeteoAlarm, webcam open-license, 6 modelli meteo ad alta risoluzione e un DEM, tutto incrociato lungo la traccia dell'utente e con il terreno calcolato.

### Cited Findings
- **Bollettini valanghe EAWS (CAAML v6)** da `static.avalanche.report/eaws_bulletins`, 24 provider: Piemonte, Valle d'Aosta, Lombardia, Alto Adige, Trentino, Veneto, FVG, Marche, Appennino (Meteomont), Svizzera (SLF), Francia, 6 laender austriaci, Baviera, Slovenia, Catalogna, Val d'Aran, Andorra, Spagna AEMET; cache SQLite; poligoni regioni EAWS impacchettati in `src/lib/data/eaws-regions-*.json` — `src/lib/avalanche-bulletin.ts` (righe 44-70), `src/lib/avalanche-caaml.ts`, `scripts/bundle-eaws-regions*.ts`. README: "IT, CH, FR, AT, DE-BY, SI, Pirenei", aggiornati da soli a runtime.
- **Stazioni neve misurate**: 7 provider: SLF (CH), GeoSphere (AT), ARPA Lombardia, Provincia Bolzano, Meteotrentino, MeteoSwiss SwissMetNet, shared — `src/lib/snow-stations/providers/*`; import anagrafica `scripts/import-snow-stations.ts --obs`; commit `7c111f1`.
- **Incidenti valanghe storici**: SLF (EnviDat, CC BY 4.0, DOI 10.16904/envidat.411, Svizzera dal 1970/71); sorgente opzionale camptocamp X-reports "non commerciale" da lasciare spenta se l'app e' a pagamento (`C2C_XREPORTS=1`) — `src/lib/avalanche-incidents/sources/slf.ts`, `c2c-xreports.ts`, README.
- **MeteoAlarm** (feed EUMETNET, CC BY 4.0) + bollettino montagna Provincia di Bolzano — `src/lib/mountain-weather/providers/meteoalarm.ts`, `bolzano.ts`, commit `9ab6888`.
- **Webcam**: Open Data Hub Alto Adige (solo CC0/CC BY con immagine diretta) e Windy Webcams (chiave API opzionale) — `src/lib/webcams/providers/odh.ts`, `windy.ts`, `.env.example`.
- **Camptocamp** (CC-BY-SA): import completo percorsi Alpi/Pirenei/Appennini per escursionismo, MTB, ferrate, ciaspole, alpinismo, scialpinismo; uscite recenti per percorso (`c2c-outings`); waypoint (rifugi, accessi, vette) ~1 h di import — `scripts/import-camptocamp*.ts`, `import-c2c-outings.ts`, `import-c2c-waypoints.ts`, `src/lib/camptocamp*.ts`, `src/lib/c2c-outings/*`, commit `847da27`, `e2dc595`.
- **OSM**: itinerari segnati/ciclovie/MTB (ODbL), POI (acqua, rifugi, hotel, negozi, ristoranti, farmacie, ATM, bus) via Overpass a celle con cache, estratto `italy-latest.osm.pbf` (2,2 GB) per import locale di features outdoor (`import-outdoor-pbf`), fonti aggiuntive `refuges.info` (CC BY-SA 2.0), chiusure sentieri/zone di quiete `geo.admin.ch`, foto Wikimedia Commons, stazioni meteo — `src/lib/outdoor/sources/*`, `src/lib/overpass.ts`, `scripts/import-outdoor-pbf.ts`, `data/osm/`.
- **DEM**: Terrarium (AWS) per dislivelli/pendenza/esposizione; Mapterhorn per terreno 3D e rilievo precalcolato (`npm run relief`, GDAL hillshade -> PMTiles) — README, `src/lib/dem-sample.ts`, `src/lib/elevation.ts`.
- **Meteo**: Open-Meteo (orario, neve, modelli multipli, profondita' neve modellata a griglia ~2 km, cache 3 h), RainViewer (radar), Windy embed per la mappa meteo di gara — `src/lib/conditions.ts`, `src/lib/precision-weather*.ts`, `src/lib/snow-depth*.ts`, `src/lib/map/rainviewer.ts`, `src/components/WindyOverlay.tsx`.
- **Immagini di strada**: Mapillary lungo la traccia (cache) e Street View — `src/lib/mapillary-along.ts`, `src/lib/street-view-along.ts`.
- **Strava API** (OAuth, scope `read,activity:read_all`): dati mostrati solo al proprietario e cancellati alla revoca — `src/lib/integrations/strava.ts` (commento in testa).
- **Routing**: OpenRouteService via HeiGIT (chiave API), OSRM demo come fallback — `.env.example`, `src/lib/env.ts`.
- **Valore combinato unico**: per un percorso scialpinistico il sistema produce un verdetto prudente che incrocia in un colpo solo bollettino ufficiale del giorno (grado per quota/esposizione, problemi tipici), pendenza/forma/dimensione/pendii a monte dal DEM, segnalazioni della community, incidenti storici nell'area, stazioni neve vicine, meteo — `src/lib/ski-safety.ts` (docstring: "il client raccoglie bollettino, terreno dal DEM, segnalazioni, incidenti storici, stazioni neve, meteo e tempi").

### Inferences
- Questo e' il confronto piu' diretto con Skitourenguru (rischio per tratto) e FATMAP/onX (copertura valanghe solo USA, da `docs/ricerca-mercato.md`): HMR ha copertura EAWS europea, ma non risulta un catalogo di itinerari valutati da esperti ne' un algoritmo validato (il metodo e' "semplificato" e dichiarato indicativo: `SKI_SAFETY_DISCLAIMER`).
- Cache in SQLite e fonti statiche rendono la copertura leggera da gestire ma dipendente dalla disponibilita' dei file di avalanche.report.

### Gaps
- Licenze: camptocamp CC-BY-SA (share-alike) e refuges.info CC-BY-SA hanno implicazioni di riuso commerciale; X-reports c2c e' non commerciale. Nessuna analisi legale nel repo oltre ai commenti.
- Copertura incidenti: solo Svizzera da SLF nel codice trovato; non ho trovato incidenti IT/FR/AT oltre all'opzione c2c.

---

## 3. Sicurezza, SOS, professionisti, certificazioni, segnalazioni, Live, gruppi, Amaro SSO, integrazioni

### Takeaway
Cluster di funzioni di sicurezza e comunita' insolitamente ricco per un prodotto outdoor: SOS pubblico senza login, check-in di rientro con avviso ai contatti, segnalazioni sul campo con conferme, directory di professionisti verificati a mano. Nessuno di questi pero' contatta i soccorsi o usa posizione in tempo reale continua; "Live" e' una simulazione.

### Cited Findings
- **Sicurezza** (`/v2/sicurezza`, login beta): carta emergenza con GPS (coordinate decimali, DMS, UTM, link OSM, precisione, quota), checklist per sport, scala pericolo valanghe EAWS, istruzioni di soccorso valanga (ARTVA/pala/sonda), script di chiamata, numeri di emergenza, segnalazioni sul campo, contatti di emergenza, piano di uscita — `src/components/v2/V2Safety.tsx`, `src/lib/content/safety.ts`, `ski-safety-content.ts`, `src/lib/emergency.ts`.
- **SOS** (`/v2/sos`): pagina PUBBLICA ("un'emergenza non va mai dietro il login"); il 112 e' l'azione principale, l'app "non chiama i soccorsi al posto tuo"; con sessione valida abilita contatti e allerta in app — `src/app/v2/sos/page.tsx`. Allerta SOS in app: notifica solo contatti di emergenza che sono utenti dell'app e, a scelta, i membri di un proprio gruppo; max 3/ora, posizione aggiornabile ogni >= 30 s, messaggio <= 280 caratteri, destinatari con ack; "NON avvisa i soccorsi" — `src/lib/safety/sos.ts`. Messaggio SMS/WhatsApp precompilato, paese approssimato e numeri utili — `src/lib/emergency.ts`.
- **Check-in di rientro** ("avvisa se non rientro"): piano uscita (itinerario, sport, partenza, rientro, compagni, veicolo, equipaggiamento), margine 30/60/120 min, estensione +30/+60, un solo check-in attivo, alla scadenza avvisa contatti via notifica in app o email (mailer), messaggio "tutto ok" a chiusura; avvisa i contatti, non i soccorsi — `src/lib/safety/trip-plan.ts`, `checkins.ts`, `mailer.ts`; banner globale `V2CheckinBanner.tsx`. Max 5 contatti (telefono/email/utente app) visibili solo al proprietario — `src/lib/safety/contacts.ts`.
- **Segnalazioni sul campo** (field reports): 16 tipi (valanga, cornice, ghiaccio, condizioni neve, caduta sassi, strada chiusa/danneggiata, sentiero dismesso/bloccato, ponte crollato, acqua, temporale, danno ferrata, cani/bestiame, tratto ripido, altro), foto allegata, dettagli strutturati per tipo, severita', scadenza, conferme della community (`confirmation_count`), voti "non c'e' piu'", stato verificato, coda offline con rinvio (`report-outbox`) per segnalare senza rete — `src/lib/field-reports.ts`, `field-reports-server.ts`, `report-outbox.ts`, `src/components/v2/V2ReportSheet.tsx`, `V2ReportOutboxBanner.tsx`. Alimentano il controllo sicurezza scialpinismo.
- **Professionisti / certificazioni**: i professionisti richiedono la verifica di un titolo (guida alpina UIAGM, aspirante guida, accompagnatore media montagna, GAE, maestro di sci, istruttore CAI con titoli AE/ASE/INA/ecc., istruttore arrampicata FASI, altro); un admin verifica a mano (numero iscrizione, collegio, tesserino; max 3 richieste pending per utente, documento <= 8 MB); stati pending/approved/rejected/revoked/expired; badge sul profilo e directory `/v2/professionisti` filtrabile per titolo e regione. Disclaimer: "HMR verifica il titolo dichiarato, non la qualita' del servizio". Nota nel codice: in Italia non esiste una banca dati nazionale online degli albi, quindi la verifica e' manuale — `src/lib/certifications.ts`, `certifications-server.ts`, `src/components/v2/V2Professionals.tsx`, `V2CertificationRequest.tsx`, `V2CertificationQueue.tsx`, `V2CertBadge.tsx`. Nessun booking/pagamento nel repo (solo directory).
- **Live** (`/v2/live`): "Zwift su strada, versione simulata": rider virtuali (bot) che pedalano sulla traccia reale con velocita' dal modello fisico (watt, peso, pendenza, aria), cerchi me/amici/gruppo/altri, chat solo tra vicini, sprint; deterministico con seed; usato solo da utenti beta, marcato `demo: true` nel menu — `src/lib/live/sim.ts`, `src/components/v2/V2Live.tsx`, `src/lib/v2-nav.ts`. Nessuna posizione reale condivisa.
- **Gruppi**: vedi sez. 1 (ruoli, inviti, RSVP, .ics, chat).
- **Amaro SSO**: "Amaro" e' un'organizzazione terza con area tesserati su `https://www.amarobici.it` (default `AMARO_BASE_URL`; pagina di avvio `/area-tesserati/companion`; endpoint di scambio `/api/wattlab/companion/exchange`). I tesserati attivi accedono con un codice firmato a vita breve scambiato server-to-server; il codice lo firma/verifica solo Amaro (nessun segreto condiviso); l'app crea un utente locale `nome.cognome` (fallback con id), accetta solo `membershipStatus == "active"` — `src/lib/amaro-sso.ts`. Gli utenti Amaro rientrano nei "beta users" (`isV2BetaUser` = whitelist fissa `ago, ale, gala, babbo, marti` + `isAmaroMemberUsername`) — `src/lib/auth.ts`. Il README cita "Amaro su Render" come altro progetto separato ("Indipendente da altri progetti (es. Amaro su Render)"). Dal dominio e dal nome dell'endpoint ("wattlab") e dalla frase "area tesserati", Amaro sembra un club/comunita' ciclistica con tesseramento: l'identificazione esatta (club ciclistico) e' inferenza dal nome di dominio `amarobici`, non dichiarata nel codice.
- **Integrazioni partner**: nel codice esistono solo (a) Strava (OAuth, sync, deauthorize), (b) Amaro SSO, (c) import file (GPX/FIT) — `src/lib/integrations/*`, `src/components/v2/V2ConnectedAccounts.tsx`. Non ho trovato integrazioni Garmin/Wahoo/Coros/Suunto/Komoot attive (solo la raccomandazione di scaricare il GPX per Wahoo/Garmin nel README e riferimenti in `parse-files.ts`); il commit `24731c1` parla genericamente di "partner integrations".
- **Moderazione/admin**: coda moderazione, blocco/segnalazione utenti, admin utenti, coda certificazioni — `src/app/api/v2/{moderation,admin,certifications}`, `src/app/v2/admin/page.tsx`.

### Inferences
- Amaro sembra il canale di ingresso/distribuzione (utenti reali oltre alla whitelist di 5 persone) e un possibile primo partner B2B2C; e' l'unico meccanismo di acquisizione utenti visibile nel codice.
- Professionisti + segnalazioni + SOS formano un'"infrastruttura di fiducia" difficile da replicare per Strava, ma richiede massa critica di utenti e di verificatori manuali per avere valore.

### Gaps
- Non e' chiaro dal codice cosa sia esattamente Amaro commercialmente (club, negozio, coach?) ne' se esistano accordi formali; verificare con il team.
- Nessuna prova nel repo di uso reale di SOS/check-in (nessuna metrica).

---

## 4. Vincoli

### Takeaway
Vincoli noti: web/PWA only, accesso a numero chiuso (beta whitelist + tesserati Amaro), nessun GPS/location real-time condiviso, Live simulato, dati Strava solo per il proprietario, SQLite singolo file su un VPS, dipendenza da servizi gratuiti di terzi.

### Cited Findings
- Web app Next.js 16 + MapLibre + `better-sqlite3`; deploy Docker + Caddy su VPS ~4 euro/mese; DB `data/hmr.db` nel volume Docker — README. Memoria di progetto: port nativo iOS/Android in pausa dal 2026-11-23, Live = solo simulazione (memoria utente `focus-web-app-no-mobile.md`).
- Regola di progetto: nessun MongoDB, solo SQLite locale; nessuna connessione a servizi non previsti — `AGENTS.md`.
- Accesso: login con magic link via Resend con whitelist (`HMR_ALLOWED_EMAILS`), sessione ~14 giorni; v2 riservata a `V2_BETA_USERS` (5 utenti fissi) + tesserati Amaro — README, `src/lib/auth.ts`. Crediti ingest GPX: 1 upload per utente (`ago` illimitato) — README, `src/lib/ingest-credits.ts`.
- Strava: dati visibili solo all'atleta, cancellati alla revoca; segmenti/classifiche con attivita' Strava contano solo per il proprietario; tempi Strava recuperati dagli stream su richiesta — `src/lib/integrations/strava.ts`, `docs/ricerca-mercato.md`. Rate limit: max 10 pagine x 100 attivita' per esecuzione (< 100 req / 15 min) — `src/lib/integrations/sync.ts`.
- Posizione: solo `navigator.geolocation` lato browser (GPS attivo/manuale, SOS singolo fix); nessun tracking in background ne' live tracking reale tra utenti (check-in e SOS sono basati su scadenza/singolo fix) — `src/components/v2/V2Safety.tsx`, `src/lib/safety/*`, `src/lib/live/sim.ts`.
- Dipendenze fragili da servizi esterni: Overpass (mirror, 504), ORS (cambio endpoint 410 il 28/04/2026), avalanche.report static, Open-Meteo; import camptocamp da fare "uno alla volta" (volontari) — README, `docs/ricerca-mercato.md`.
- Licenze: dati camptocamp CC-BY-SA, OSM ODbL, SLF CC BY 4.0, MeteoAlarm CC BY 4.0, swisstopo (© swisstopo, CH e confini) — README, sorgenti providers.
- Sicurezza come "aiuto alla pianificazione": nessuna dicitura "sicuro"; disclaimer espliciti — `src/lib/ski-safety.ts`.

### Inferences
- Il vincolo "numero chiuso" e "web-only" implica che oggi il prodotto e' un MVP/POC senza distribuzione di massa; le feature che richiedono rete di utenti (segmenti, feed, segnalazioni, live) hanno valore limitato finche' la base utenti e' di ~5 + tesserati.
- Il vincolo Strava (dati solo al proprietario) impedisce di usare Strava come fonte per classifiche o heatmap community: gli utenti che portano i dati da Strava non alimentano la community.

### Gaps
- Numero reale di tesserati Amaro e di utenti attivi: non nel codice.
- Stato del deploy di produzione e dominio pubblico: non determinabile dal repo.

---

## 5. Modalita' gara (HMR)

### Takeaway
Il nucleo originario: companion di una gara bikepacking di 920 km / 27.800 m D+ (HMR 2026, 23-30 maggio, Grecia) con "vado avanti o mi fermo?" risolto da prossimi POI per categoria, resupply ufficiale, cutoff e ETA per checkpoint, roadbook segmentato con alert deterministici; riusabile per altre gare caricando un GPX.

### Cited Findings
- Pagina `/race` -> `/track/hmr-2026/race` (mobile); `/track/[id]` mappa/profilo/POI; `/track/[id]/meteo` — `src/app/race`, `src/app/track/[id]/race/page.tsx`, README.
- "Qui e ora": GPS o km manuale; prossimo POI per categoria entro 60 km ("prossima acqua +3.2 km, prossimo letto +18 km"); prossimo CP e prossimo resupply — README, `GET /api/track/:id/ahead`, `src/components/DashboardHere.tsx`, `RaceBriefPanel.tsx`.
- Checkpoint: ETA per CP1/CP2/CP3/Finish da pace configurabile (asfalto 22, sterrato 12, hike-a-bike 4 km/h, fatica) salvato in localStorage; badge verde/giallo/rosso rispetto ai cutoff ufficiali; cutoff in Europe/Athens (UTC+3) perche' il manuale dice "GMT+1" ma la gara e' in Grecia — README, `src/lib/pace.ts`, `src/components/CheckpointsPanel.tsx`.
- Resupply ufficiale (manuale pag. 7) e 9 "toughest sections" (pag. 8) con severita' warn/hard (best-guess dal testo) — README, `src/lib/seed-static.ts`, `data/HMR_2026_Race_Manual.pdf`.
- POI (acqua, rifugi, hotel, supermercati, ristoranti, farmacie, ATM, fermate bus) lungo il corridoio con detour max e filtri km — README; verifica sul campo dei POI ("field program": check-in POI in gara, stato `info` = verificato sul campo) — `src/lib/poi-survey.ts`, `src/components/FieldPoiSheet.tsx`, `FieldAddPoiSheet.tsx`, git `c4bbdca`, `9a678dc`.
- Roadbook a chunk con superficie % (asfalto/sterrato/sentiero) e overview testuale (template deterministico, opzionale LLM Claude Haiku), alert con codici stabili: `NO_FOOD_20` (niente cibo entro 20 km), `NO_WATER_15`, `HAB_SOON`, `STEEP_UNPAVED_SOON`, `SURFACE_UNKNOWN` — `src/lib/roadbook-chunk.ts`, `roadbook-alerts.ts`, `race-overview.ts`, `src/components/RaceBriefPanel.tsx`, `RoadbookPanel.tsx`.
- Piani di gara (race plans): note, pernottamenti, tappe, tempi, "evita di notte" lungo il km — `src/lib/race-plan-types.ts`, `src/components/RacePlanPanel.tsx`, `src/app/api/track/[id]/race-plans`.
- Superfici per segmento (OSM way facts) e snapshot Overpass cached; GPX scaricabile come backup per Wahoo/Garmin; PWA offline con "Prepara offline" — README, `src/lib/surface-osm.ts`, `src/lib/osm-way-facts.ts`.
- Upload GPX di altre gare con pipeline automatica (traccia + POI + superficie, 5-15 min) — README, `src/app/api/tracks/import`.
- Non ho trovato la stringa letterale "vado avanti o mi fermo" nel codice (solo nel README come descrizione).

### Inferences
- Il valore unico per l'ultra-endurance e' la combinazione di POI verificabili sul campo + cutoff + ETA con pace per superficie + alert di mancanza di cibo/acqua: nicchia (gare bikepacking self-supported), ben distante dal posizionamento "Strava".
- E' replicabile per altre gare solo con lavoro manuale (checkpoint/resupply/sezioni sono seed statici dal PDF); non c'e' un editor per organizzatori.

### Gaps
- Nessun tracking live dei partecipanti (nessuna dot-watching) e nessuna integrazione con tracker (es. SPOT/TrackLeaders) trovata.
- L'esito di HMR 2026 (23-30 maggio) e l'uso reale in gara non sono documentati nel repo.

---

## 6. Punti deboli e funzioni "me-too"

### Takeaway
Le aree dove HMR copia senza edge sono: feed/kudos/commenti, segmenti e Local Legend, metriche di allenamento, heatmap, navigazione vocale, giro ad anello, foto sulla mappa, highlights, sorvolo 3D e offline: tutte gia' disponibili in forma piu' matura (e con base utenti) presso Strava/Komoot/AllTrails/PeakVisor. Il vantaggio e' nei dati di sicurezza/montagna aperti e gratis, non nel social.

### Cited Findings
- La ricerca di mercato dichiara apertamente le feature come ispirate a concorrenti: segmenti/Local Legend (Strava), miniature foto (Komoot Trail View), panorama (PeakFinder/PeakVisor), highlights (Komoot), mappe offline (Gaia/Mountain Maps), neve/linee sci (Mountain Maps/FATMAP), allenamento (Strava a pagamento), feed (Strava/Komoot), navigazione (Komoot), giro ad anello (Komoot) — `docs/ricerca-mercato.md`.
- Base utenti: whitelist di 5 utenti + tesserati Amaro; classifiche/heatmap/feed/live richiedono densita' — `src/lib/auth.ts`.
- Live e' demo (`demo: true`), con rider bot — `src/lib/v2-nav.ts`, `src/lib/live/sim.ts`.
- Rischio valanghe: metodo "semplificato" con disclaimer, non validato come Skitourenguru — `docs/ricerca-mercato.md`, `src/lib/ski-safety.ts`.
- Offline incompleto: rilievo precalcolato e raster pendenza non scaricabili (`docs/ricerca-mercato.md`, prossimi passi); nessuna app nativa; nessun GPS in background (nessuna registrazione attivita' trovata) e nessun sync con GPS watch/bike computer.
- Meta-dati: alberi 3D "procedurali, non i singoli alberi reali" — `docs/ricerca-mercato.md`.
- Professionisti: solo directory, nessun booking/pagamento/valutazioni; verifica solo manuale — `src/components/v2/V2Professionals.tsx`, `src/lib/certifications.ts`.
- Storia dei commit: circa 25 degli ultimi 60 commit (periodo gara) hanno messaggi tipo "fix", "upd", "3", poi commit di feature a pacchetto (es. "Safety, SOS, community and mobile pass", "Feed, round trips, navigation, flyover, 3D realism; performance pass") — `git log` (sviluppo veloce, probabilmente assistito da agenti AI; copertura test: 97 file di test) — `git log`, conteggio `*.test.ts*`.

### Inferences
- Su Strava come benchmark "tracking + social", HMR parte da zero utenti e non puo' vincere sulla rete; ha senso differenziare dove i concorrenti sono deboli (secondo la loro ricerca): pianificazione outdoor e sicurezza montagna, e usare Strava come sorgente dati (import), non come concorrente frontale.
- Il rischio maggiore e' la dispersione: 14 sport + social + gara + sicurezza + 3D in un POC con 5 utenti.

### Gaps
- Nessun dato di retention/engagement; nessun test di usabilita' nel repo.

---

## 7. Utente target implicito

### Takeaway
Appassionato italiano di montagna (scialpinismo/alpinismo/escursionismo/ferrate) e ciclista endurance/bikepacking, in lingua italiana, con focus Alpi (IT/CH/FR/AT/SI/DE-BY), Appennino e Pirenei; cerchia ristretta di amici/famiglia e tesserati di un club ciclistico.

### Cited Findings
- UI interamente in italiano (voce di navigazione in italiano, timezone `Europe/Rome`, numeri di emergenza IT, indicazioni vocali in italiano, scale CAI) — `src/lib/safety/trip-plan.ts`, `src/lib/nav/voice.ts`, `src/lib/content/safety.ts`.
- Copertura geografica: bollettini IT (8 regioni + Appennino), CH, FR, AT, DE-BY, SI, Pirenei (ES-CT, Aran, AD, ES); mappe swisstopo; camptocamp "Alpi/Pirenei/Appennini"; estratto OSM Italia; stazioni neve IT/CH/AT — `src/lib/avalanche-bulletin.ts`, README.
- Scialpinismo come settore prioritario: modulo dedicato `/v2/scialpinismo` (esplora, nuova), linee di sci per grado Toponeige, controllo sicurezza pre-gita, scala difficolta' (`difficulty-scales.ts`) — `src/app/v2/scialpinismo/*`, `src/lib/content/difficulty-scales.ts`.
- Figure professionali italiane specifiche (CAI, FASI, GAE, collegi guide alpine) — `src/lib/certifications.ts`.
- Provenienza: nato come companion personale per bikepacking (HMR Greece 2026), con utenti familiari (`ago, ale, gala, babbo, marti`) — README, `src/lib/auth.ts`.
- Sistema di mappe e UI "Swiss topo" (estetica cartografica svizzera) — git `f879a6e`, `ed8e5f4`.

### Inferences
- Target primario plausibile: scialpinista/alpinista italiano esperto e consapevole del rischio (legge bollettino, usa ARTVA) + comunita' bikepacking/endurance; non il runner/ciclista "da feed".
- Lingua e fonti (AINEVA/Meteomont, collegi guide, CAI) creano barriera locale favorevole contro concorrenti globali, ma limitano la scalabilita' fuori da IT/CH/AT.

### Gaps
- Nessuna persona/utente documentata nel repo; nessuna analisi di mercato quantitativa (dimensioni, willingness to pay). Il modello di business (gratuito? abbonamento?) non e' definito nel codice (solo note sulla licenza non commerciale c2c "se l'app e' a pagamento").

---

## Appendice: asset che i concorrenti non hanno (secondo il codice e la ricerca interna)

Nota: confronto basato su `docs/ricerca-mercato.md` (sintesi del team), non verificato di nuovo sul web.
1. Rischio valanghe per tratto col bollettino EAWS europeo di 24 servizi su traccia libera (Skitourenguru lavora solo su suoi itinerari; onX Backcountry copre valanghe solo USA).
2. Aggregazione nello stesso flusso di: bollettino, stazioni neve misurate (7 reti), incidenti storici SLF, segnalazioni di comunita', meteo multi-modello alla quota del punto, webcam, MeteoAlarm, bollettino meteo Bolzano, zero termico.
3. Panorama/AR con alba-tramonto reali dietro le creste e linea del sole (PeakFinder simile, ma senza planner).
4. Catalogo percorsi camptocamp + OSM + uscite recenti per percorso, importati e interrogabili localmente (bbox indicizzate).
5. Pagina SOS pubblica e check-in di rientro con avviso ai contatti (le app hanno spesso SOS a pagamento/nativo; qui web e gratis ma senza soccorso reale).
6. Directory di professionisti verificati (guide, maestri di sci, CAI) con verifica manuale.
7. Segnalazioni sul campo con conferme e scadenza, usate dal controllo sicurezza.
8. Modalita' gara bikepacking con roadbook, alert approvvigionamento, ETA vs cutoff.
9. Tutto su dati aperti, senza abbonamento, con foto/segmenti/highlights.

Limiti dell'analisi: nessuna esecuzione dell'app; molti dettagli (es. accuratezza del rischio per tratto, qualita' del match segmenti) non testati.
