# Crescita e distribuzione di app outdoor/fitness/crowdsourced: playbook per una app montagna Italia/Alpi (web-first, small team)

Nota metodologica: ricerca con ~20 chiamate web (search snippets; pochi fetch riusciti: i PDF Stanford sono 404). Le cifre sono in gran parte dichiarazioni aziendali o stime di terzi, segnalate come tali. Stato: dicembre 2026. Molte parti delle domande chiave non hanno fonti primarie trovate: elencate in Gaps.

## 1. Case study con numeri (Strava, Komoot, AllTrails, Relive, Waze, Life360, Wikiloc, Zwift, GeoResQ)

### Takeaway
I vincitori sono partiti da una nicchia stretta e molto sociale (Strava: ciclisti su strada; Waze: editor di mappe appassionati; Life360: famiglie con adolescenti), con crescita dominata da passaparola/SEO/ASO piu' che da "viralita' progettata". Il loop virale esplicito funziona solo dove c'e' un artefatto condivisibile (Relive video) o un gruppo che deve stare insieme (Life360).

### Cited Findings
**Strava**
- Strategia iniziale: concentrarsi su ciclisti stradali appassionati e costruire fedelta' prima di espandersi ad altri sport ("inch wide, mile deep", Gainey); il passaparola era la miglior fonte di crescita e puntare sull'engagement ha accelerato la crescita — [Stanford ECorner, Strava finds its niche (via search)](https://stvp.stanford.edu/clips/strava-finds-its-niche); [sintesi in Sacra](https://sacra.com/research/strava)
- Meccanismo: i ciclisti registrano le uscite di gruppo con lo smartphone davanti ai non utenti, creando curiosita'; Horvath: "Probably 90 per cent of our growth comes from word of mouth" (intervista Runner's World 2017, dichiarazione aziendale) — [TechStadium](https://techstadium.substack.com/p/strava-analyzing-the-growth-playbook); [Runner's World UK 2017](https://www.pressreader.com/uk/runners-world-uk/20170201/283820033241658)
- I segmenti nascono nel 2008 con una leaderboard su pochi segmenti in Vermont e California — [Goldman Sachs Talks, Horvath](https://www.goldmansachs.com/intelligence/talks-at-gs/michael-horvath-f/transcript.pdf)
- Il lancio delle app mobile nel 2011 e' indicato come momento di crescita esponenziale; nel 2014 "oltre 1 milione" di utenti, CEO prevedeva 10M a fine 2014 (previsione, non dato) — [TidBITS 2014](https://tidbits.com/2014/07/27/funbits-strava-makes-exercise-social-and-virtually-competitive/)
- Garmin Connect ha avviato la sincronizzazione diretta con Strava ad agosto 2014 (upload automatico: riduce a zero l'attrito di inserimento dati) — [BikeRumor 2014](https://bikerumor.com/2014/08/04/garmin-connect-now-syncs-w-strava-flying-pigs-coming-soon/)
- Scala: 73M utenti (dic 2020), 95M (dic 2021, rapporto Strava), oltre 180M nel Year in Sport 2025 (14 miliardi di kudos nel 2025), 195M registrati e ~50M MAU, ARR stimato ~$490M nel 2025 (stima Sacra, non dato ufficiale) — [DC Rainmaker 2021](https://dcrainmaker.com/2021/12/strava-publishes-review.html); [Garmin Rumors](https://garminrumors.com/strava-releases-2025-year-in-sport-trend-report/); [Sacra](https://sacra.com/research/strava)
- Rischio dipendenza: citazione del lawsuit Strava vs Garmin (set 2025, ritirato dopo ~3 settimane); Strava ha pochi dati propri e dipende dai partner device — [Sacra](https://sacra.com/research/strava); [the5krunner](https://the5krunner.com/2025/10/13/strava-vs-garmin-lawsuit-confirmed-as-a-pr-stunt-to-support-the-ipo/)

**Komoot**
- 40M utenti registrati (poi 45M e "oltre 50M" nel newsroom; dati aziendali, registrati non attivi) — [Komoot newsroom](https://newsroom.komoot.com/238612-komoot-breaks-the-40-million-mark-for-registered-users/)
- Modello originale: una regione gratis, altre regioni a pagamento (UK: 3,99 GBP regione, 8,99 bundle, 29,99 World Pack), acquisto una tantum; un'intervista 2023 (citata da bikepacking.com) dice ricavi circa meta' abbonamenti, meta' pagamenti one-time di nuovi utenti, pubblicita' marginale — [Bikepacking.com](https://bikepacking.com/plog/when-we-get-komooted/); [Komoot support](https://support.komoot.com/hc/articles/10168872476186)
- Partnership turismo: Komoot Partner Awards 2024 (CTR 6,3% Lahntal, interaction rate 59,1% Fehmarn), Academy gratuita per enti turistici, accordo con Deutscher Wanderverband — [Komoot newsroom](https://newsroom.komoot.com/246163-komoot-partner-awards-2024-the-best-campaigns); [DWV](https://newsroom.komoot.com/236987-deutscher-wanderverband-und-komoot-kooperieren-fur-gemeinsame-ziele/)
- Acquisita da Bending Spoons il 24 marzo 2025; poi paywall piu' stretti e layoff — [BikeRadar](https://www.bikeradar.com/news/komoot-redesign-2025); [DC Rainmaker](https://dcrainmaker.com/2025/03/komoots-expanded-paywalls-trying-to-make-sense-of-it.html)

**AllTrails**
- SEO + ASO come motore: il traffico mobile SEO viene convertito in install organici (intervista RevenueCat) — [RevenueCat](https://www.revenuecat.com/blog/alltrails-product-channel)
- Traffico: Semrush ~8-11M visite/mese a fine 2025, ~50% Google organico; altre stime 5-15M (stime di terzi discordanti); la crescita sta nella "coda lunga" di pagine sentiero/parco — [Semrush](https://www.semrush.com/website/alltrails.com/overview/); [AirOps](https://www.airops.com/growth-strategies/alltrails-k9v2m7x4p1)
- Dichiarato: 75M utenti nel year-in-review; 100M membri nel comunicato "community reaches 100 million members" — [AllTrails year in review](https://publiclands.alltrails.com/yearinreview2025); [AllTrails press](https://www.alltrails.com/press/alltrails-community-reaches-100-million-members)

**Relive**
- 2017: quasi 500k iscritti, ~100k video/giorno; poi 1,2M utenti; il video 3D dell'uscita e' l'artefatto condiviso con amici/familiari — [TechCrunch 2017](https://techcrunch.com/2017/05/02/relive); [Esri](https://www.esri.com/about/newsroom/arcwatch/relive-outdoor-adventures-with-a-new-app-and-esri-maps)
- Rischio piattaforma: Strava ha tagliato l'integrazione API accusando violazione dei termini (Relive contesta) — [Cycling Weekly](https://cyclingweekly.com/news/latest-news/strava-cuts-ties-relive-saying-violated-terms-using-user-data-430746)

**Waze**
- Nato da Freemap Israel (Shabtai, 2006); azienda 2008; 50M utenti all'acquisizione Google (giugno 2013, $1.3B) — [Wikipedia Waze](https://en.wikipedia.com/wiki/Waze); [Harvard D3](https://d3.harvard.edu/platform-digit/submission/waze-or-how-to-crowd-source-your-way/)
- Cold start: rendere divertente creare strade e guadagnare punti; editor che salgono di livello; MapRaids a tempo; meetup per top editor; rischio dichiarato: dipendenza dall'altruismo degli editor — [Harvard D3 Waze](https://d3.harvard.edu/platform-digit/submission/waze-or-how-to-crowd-source-your-way/)

**Life360**
- 95,8M MAU e 2,8M Paying Circles a fine 2025 (dati aziendali, earnings) — [Barchart/Life360 Q4 2025](https://www.barchart.com/story/news/518205/life360-reports-record-q4-2025-results)
- Crescita iniziale: non virale in senso classico; hacking di ASO/keyword "family safety" (poca concorrenza); poi la maggioranza dei membri arriva da passaparola/referral (stime ~40% in un resoconto; "maggior parte" nelle lettere agli azionisti). Tentativi di digitalizzare il passaparola dei genitori sono falliti — [Launch Capital/Medium](https://medium.com/launchcapital/50m-downloads-without-spending-on-marketing-34bad44c985c)
- Circle cross-platform = 45% dei paying circles (marzo 2024) — [Life360 investor](https://investors.life360.com/static-files/186a216d-6f61-40eb-a5b0-374ab7bc975c)

**Wikiloc**
- Fondata nel 2006; ~16M utenti e 60M tracce (gen 2025, analisi Substack); 2021: ~9M utenti, ~5,5% premium, ricavi ~5M EUR, utile ~2M EUR (da stampa, secondario); investimento Miura Partners 2023 — [Product for Everyone](https://productforeveryone.substack.com/p/product-analysis-wikiloc); [CB Insights](https://www.cbinsights.com/company/wikiloc/financials)
- Nessuna dichiarazione fondatori sulla strategia di crescita trovata (UGC + SEO probabili, non verificato).

**Zwift**
- Picco concorrenti 19.720 (inizio 2020), poi 46.375 (2021); round $450M a settembre 2020; strategia: pro atleti per credibilita' e crescita del pubblico ampio (CEO) — [Zwift Insider](https://zwiftinsider.com/peak-zwift-2020-4/); [Cycling Weekly](https://www.cyclingweekly.com/news/build-it-and-they-will-come-the-rise-of-zwift); [Fast Company](https://www.fastcompany.com/90600398/zwift-most-innovative-companies-2021)

**GeoResQ (CAI/CNSAS)**
- Lanciata 2013. A luglio 2023, al momento della gratuita' per tutti (fondi MITUR): oltre 220.000 download e 82.000 utenti attivi/anno; un altro articolo parla di oltre 240.000 download (non datato) — [VareseNews](https://www.varesenews.it/2023/07/lapp-per-il-soccorso-georesq-diventa-gratuita/1665530/?output=pdf); [Planetmountain](https://www.planetmountain.com/it/notizie/alpinismo/cai-mitur-sicurezza-montagna-app-georesq.html)
- Base potenziale CAI: 356.120 soci a fine 2024, 521 sezioni (la fonte indica 346.128 a fine 2023 con un calo apparente; il bilancio sociale 2025 segnala +3,30% nel 2025, totale non letto) — [Bilancio Sociale CAI 2024](https://www.cai.it/wp-content/uploads/2025/05/Bilancio-Sociale_CAI-2024.pdf)

### Inferences
- Strava, in 12 anni, ha avuto 90% passaparola, ma su un comportamento gia' pubblico (uscite di gruppo) e con un'automazione (Garmin sync) che azzerava l'attrito: per la montagna italiana l'equivalente e' un comportamento che avviene in gruppo (gita CAI, gara) con zero data entry.
- GeoResQ: 82k attivi su ~356k soci CAI e milioni di escursionisti dimostra che il canale istituzionale da solo non produce adozione di massa (solo ~23% del numero soci come attivi/anno, ordine di grandezza non confrontabile 1:1); l'app e' stata anche percepita come "app di emergenza" usata raramente.
- Dipendenza da API altrui (Strava vs Relive, Strava vs Garmin) e' un rischio ricorrente per chi costruisce su una piattaforma.

### Gaps
- Nessuna fonte primaria su Strava Year in Sport come driver di acquisizione (solo i numeri del report). Trascrizioni Stanford/Goldman non lette in full (404 sul PDF Stanford).
- Nessun dato su meccanica di "region unlock" come acquisizione (solo monetizzazione). SEO Komoot non trovato.
- Nessun numero verificato su GeoResQ 2025-2026.

## 2. Cold start nei network di condizioni/osservazioni (Waze, valanghe, camptocamp, Gulliver, PlugShare, Mapillary)

### Takeaway
Il cold start si risolve con una piccola base di contributori motivati (editor, osservatori professionali) piu' dati importati/ufficiali, non con la massa. Gli incentivi che reggono: gamification+status per i superutenti (Waze), premi e riconoscimento (Friends of CAIC), marketplace pagato (Mapillary). Le osservazioni di neve volontarie restano sempre in numero ridotto.

### Cited Findings
- Waze: punti, livelli editor, MapRaids, meetup — vedi sezione 1 — [Harvard D3](https://d3.harvard.edu/platform-digit/submission/waze-or-how-to-crowd-source-your-way/)
- Mapillary: problema iniziale = convincere abbastanza utenti a caricare immagini perche' altri inizino ad usare e contribuire; poi marketplace con budget per colmare i buchi di copertura (USA/Europa) — [VentureBeat](https://venturebeat.com/business/mapillary-launches-marketplace-to-expand-coverage-of-its-crowdsourced-map-images-and-data); [Harvard D3 Mapillary](https://d3.harvard.edu/platform-digit/?p=7175)
- Valanghe: nelle Alpi di lingua tedesca ogni servizio e' sostenuto da 30-150 osservatori; sulla piattaforma SnObs 233 persone attive nella stagione 2023/24; CAIC copre 28.000 miglia quadrate con 30 osservatori di campo e affida alle segnalazioni pubbliche, con premi dagli "Friends of CAIC"; NZAA ha ricevuto oltre 200 osservazioni pubbliche in una stagione — [Powderguide SnObs](https://powderguide.com/en/magazine/bergwissen/world-of-science-snow-observations-snobs); [KOAA](https://www.koaa.com/weather/weather-science/nonprofit-group-friends-of-caic-wants-your-help-to-improve-avalanche-forecasting); [Vail Daily](https://www.vaildaily.com/news/colorado-avalanche-information-center-prizes-backcountry-users/); [NZ Mountain Safety](https://www.mountainsafety.org.nz/discover/read/user-photos-of-the-backcountry-improve-safety-information)
- Una ricerca 2023 (Conservation Letters, citizen science ecologico, non valanghe) trova che incentivi espliciti aumentano la quantita' di dati — [Sierra Avalanche Center / ricerca citata via search](https://www.sierraavalanchecenter.org/node/15229)
- Camptocamp: l'associazione fornisce la piattaforma, i volontari il contenuto; qualita' dipende dai contributori — [Camptocamp](https://www.camptocamp.org/articles/164306/en)

### Inferences
- Le osservazioni volontarie di condizioni in montagna sono dell'ordine di centinaia di contributori attivi per regione, non decine di migliaia: una app piccola non deve contare sul UGC come prodotto principale ma come strato che arricchisce dati ufficiali (bollettini, stazioni, webcam).
- Modello Waze applicabile: pochi "super contributori" (guide, gestori di rifugi, soccorritori, gestori di impianti) con status visibile, piu' dati automatici (traccia GPS aggregata) come contributo passivo.

### Gaps
- Nessun dato su Gulliver, PlugShare (la ricerca non ha restituito nulla), Lawis, avalanche.org, SLF osservatori. Nessun numero su contributori camptocamp.

## 3. Utilita' single-player prima del network

### Takeaway
Tutti i casi forti partono con un valore individuale immediato: mappe/navigazione (Komoot, Wikiloc), traffico personale (Waze), localizzazione familiare (Life360), segmenti personali (Strava).

### Cited Findings
- Komoot: mappa gratuita di una regione + acquisto sblocca altre = utilita' senza rete — [Bikepacking.com](https://bikepacking.com/plog/when-we-get-komooted/)
- AllTrails: pagine sentiero indicizzate = utilita' immediata per chi cerca "percorso X" — [RevenueCat](https://www.revenuecat.com/blog/alltrails-product-channel)
- Waze: Eisnor dice di non volere utenti che usano il prodotto una volta l'anno: serve utilizzo abituale — [Harvard D3](https://d3.harvard.edu/platform-digit/submission/waze-or-how-to-crowd-source-your-way/)
- Strava: Horvath/Gainey puntano sull'engagement della nicchia prima della scala — [Stanford](https://stvp.stanford.edu/clips/strava-finds-its-niche)

### Inferences
- Per una app Alpi: il valore single-player deve essere ricorrente e stagionale (pianifica gita, meteo/neve/valanghe/rischio sulla traccia, cartografia) e non solo emergenza, altrimenti si ripete il pattern GeoResQ (download alti, uso attivo basso).

### Gaps
- Nessuna evidenza quantitativa di "come/quando" l'effetto rete subentra sul single-player per app outdoor.

## 4. B2B2C: club alpini, eventi, enti turistici, assicurazioni

### Takeaway
Il canale club/enti funziona per distribuzione "ufficiale" e contenuti (alpenvereinaktiv, DWV-Komoot) ma da solo non basta per adozione di massa; il valore sta nella legittimita', nei dati e nei soci come early adopter.

### Cited Findings
- alpenvereinaktiv.com: portale congiunto DAV, ÖAV, AVS (Alto Adige) con Outdooractive come partner tecnico, lanciato giugno 2013, dieci anni nel 2023; Outdooractive gestisce la vendita pubblicitaria; dichiara che il portale genera un surplus oltre il costo tecnologico (dichiarazione aziendale); Outdooractive ha circa 2.000 partner — [Outdooractive press](https://corporate.outdooractive.com/press/together-were-unbeatable-alpenvereinaktiv-com-the-official-online-portal-of-the-german-austrian-and-south-tyrolean-alpine-clubs-has-been-the-platform-for-reliable-alpi); [DAV](https://www.alpenverein.de/verband/presse/pressemeldungen/alpenvereinaktiv-com-ein-erfolgskonzept-feiert-jubilaeum)
- Komoot e enti turistici: campagne con CTR 6,3% e Academy gratuita; accordo Deutscher Wanderverband — [Komoot newsroom](https://newsroom.komoot.com/246163-komoot-partner-awards-2024-the-best-campaigns)
- LiveTrail (UTMB): app unica per tutti gli eventi UTMB World Series e organizzatori terzi, notifiche a ogni checkpoint; nessuna cifra pubblica di download — [LiveTrail App Store](https://apps.apple.com/gb/app/livetrail/id1205514003)
- GeoResQ gratuita per tutti da luglio 2023 con fondi MITUR — [VareseNews](https://www.varesenews.it/2023/07/lapp-per-il-soccorso-georesq-diventa-gratuita/1665530/?output=pdf)

### Inferences
- Modello alpenvereinaktiv = il club e' l'editore/brand, il partner tecnico fa la piattaforma: replicabile con CAI sezioni/regionali, ma richiede un partner con track record.
- Con 356k soci CAI e 521 sezioni, anche pilotare 5-10 sezioni e' una distribuzione credibile per un team piccolo.

### Gaps
- Nessun numero di utenti alpenvereinaktiv, nessun dato su guide alpine, rifugi, assicurazioni, gare di scialpinismo, APT/Visit Dolomites, Trackleaders, Follow My Challenge.

## 5. Loop di invito basati su sicurezza/coordinamento e spettatori

### Takeaway
Il caso piu' forte e' Life360 (gruppo che deve stare nello stesso cerchio), ma il suo stesso fondatore dice che la crescita non e' stata virale da design e che invito dei genitori ha funzionato male; i live-tracking di gara hanno audience ma nessun dato pubblico di conversione.

### Cited Findings
- Life360: ASO prima, referral dopo; tentativi di digitalizzare il passaparola dei genitori falliti — [Launch Capital](https://medium.com/launchcapital/50m-downloads-without-spending-on-marketing-34bad44c985c)
- LiveTrail: spettatori seguono runner e ricevono notifiche — [LiveTrail App Store](https://apps.apple.com/gb/app/livetrail/id1205514003); recensioni mistiche (app che "gira" durante le gare) — stessa fonte
- Relive: video condiviso con famiglia/amici come artefatto — [TechCrunch](https://techcrunch.com/2017/05/02/relive)

### Inferences
- Un "link per casa" (piano gita condiviso con un familiare, senza installazione, pagina web) e' tecnicamente adatto al web/PWA: il destinatario non deve installare nulla e il link e' il canale di acquisizione.
- Il picco di carico durante gli eventi (spettatori) richiede affidabilita' (lezione dalle recensioni LiveTrail).

### Gaps
- Nessun dato quantitativo su conversione spettatore -> utente. Nessun case study trovato su trip-plan sharing come loop di crescita.

## 6. Web vs native / PWA

### Takeaway
Per condivisione, SEO e zero install il web vince; per GPS in background, notifiche affidabili e SOS, su iOS un PWA e' limitato. Strategia plausibile: web come canale di acquisizione e pagine condivise, nativo (o wrapper) per registrazione traccia/sicurezza.

### Cited Findings
- iOS: push web su iOS 16.4+ solo se aggiunta alla Home Screen; nessuna push silenziosa; iOS 18.4 (marzo 2025) aggiunge declarative Web Push e Screen Wake Lock per web app in Home Screen — [MagicBell](https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide); [firt.dev](https://firt.dev/notes/pwa-ios/)
- Background sync/fetch non supportati su iPhone; il processo della PWA viene terminato rapidamente in background (post di sviluppatore) — [MagicBell](https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide)
- UE: iOS 17.4 aveva rimosso le Home Screen web app per il DMA (2024); stato attuale 2026 non verificato — [The Register 2024](https://www.theregister.com/2024/02/08/apple_web_apps_eu/); [Apple dev forum](https://developer.apple.com/forums/thread/748160)
- AllTrails mostra che il motore di crescita e' web SEO convertito in install app, non un PWA — [RevenueCat](https://www.revenuecat.com/blog/alltrails-product-channel)

### Inferences
- Il percorso AllTrails/Komoot (web SEO + app nativa) e' il precedente; il PWA da solo come prodotto "app che tutti hanno" non ha precedenti trovati.
- Il PWA e' sufficiente per consultazione (meteo, valanghe, piani, pagine pubbliche) e per le pagine "link a casa"; per tracking in background servono app native o integrazione con device.

### Gaps
- Nessuna fonte affidabile su geolocalizzazione in background per PWA iOS (nessuna conferma di supporto); stato UE 2026 non verificato.

## 7. Perche' gli sfidanti falliscono e quali strategie niche-first riescono

### Takeaway
Gli sfidanti con stesso prodotto generico sono stati assorbiti da brand hardware/retail (Endomondo, Runkeeper) o hanno perso a favore del leader sociale; chi vince attacca una nicchia stretta con un hook specifico.

### Cited Findings
- Endomondo chiuso da Under Armour il 31 dicembre 2020; commentatori indicano abbonati paganti, non download, come misura reale; gli utenti migrati a Strava citano paywall e perdita di supporto ANT (aneddotico) — [the5krunner](https://the5krunner.com/2020/10/30/endomondo-retired-aka-shut-down-forever/); [Singletrack forum](https://singletrackworld.com/forum/off-topic/endomondo-is-retiring-what-are-you-replacing-it-with/)
- Runkeeper acquisito da Asics per $85M, poi tagliato il 30% dello staff e spostato da base utenti a conversione paganti — [MobiHealthNews](https://www.mobihealthnews.com/news/sports-apparel-brands-are-all-walking-away-fitness-wearables); [MobiHealthNews layoffs](https://www.mobihealthnews.com/news/runkeepers-renewed-focus-runners-spurs-layoffs-redesigned-app)
- Strava indipendente, abbonamenti + dati; ma dipende da Garmin — [Sacra](https://sacra.com/research/strava)
- Zwift: nicchia cycling indoor, pro come credibilita'; picco pandemico — [Fast Company](https://www.fastcompany.com/90600398/zwift-most-innovative-companies-2021)
- Komoot dopo acquisizione: paywall piu' stretti, perdita di team originale — [BikeRadar](https://www.bikeradar.com/news/komoot-redesign-2025)

### Inferences
- Un'opportunita' di mercato: Komoot (acquisita da Bending Spoons, paywall aumentati) crea malcontento tra utenti outdoor; ma la fonte e' un solo caso e non e' stato quantificato lo switching.
- Strava come "posizionamento": non competere sul feed sociale generico; attaccare un job-to-be-done specifico alpino (condizioni, rischio, bollettino valanghe, planning sicuro) con integrazione Strava/Garmin via import anziche' sostituirli.

### Gaps
- Nessun dato su Ride with GPS, Fitbit social. Nessuna fonte che spieghi causalmente la vittoria di Strava su Runkeeper (inferenza).

## Sintesi per decisione (da inferenze, non fatti)
1. Acquisizione: SEO su pagine di itinerario/cima/rifugio (AllTrails) + ASO; il web e' il canale.
2. Primo segmento stretto (stile Strava ciclisti): es. scialpinisti/alpinisti che usano bollettini valanghe, gruppi di sezioni CAI.
3. Canale istituzionale: pilotare con sezioni CAI/gare di scialpinismo, non attendersi massa da solo (GeoResQ 82k attivi/anno nonostante gratuita' e 356k soci).
4. Loop di invito: link piano-gita alla persona a casa (web, zero install) e pagine di gara/gita condivisibili; nessuna evidenza quantitativa trovata che funzioni come loop principale.
5. UGC: poche centinaia di contributori di qualita' (guide, rifugisti), non massa.
6. Evitare dipendenza da una sola API (Relive/Strava).
