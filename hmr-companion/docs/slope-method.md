# Pendenza del terreno: metodo

Obiettivo: la pendenza che conta per le valanghe e per la discesa è la **pendenza del terreno nella direzione di massima pendenza** (linea di caduta), non quella nella direzione della traccia. Una traccia a mezza costa su un pendio di 38 gradi è terreno da 38 gradi, anche se la traccia sale piano.

## 1. Come lo fanno gli altri (solo fonti pubbliche)

Nota: i fornitori non pubblicano tutti i dettagli. Dove non e documentato lo scrivo.

| Strumento | DEM | Algoritmo e lisciaggio | Classi e colori | Traccia |
|---|---|---|---|---|
| **swisstopo** (layer "Hangneigung ueber 30 gradi", "Skitouren") | swissALTI3D, 2 m (raster derivato) | gradiente su griglia, nessun lisciaggio dichiarato oltre il ricampionamento | classi da 30 gradi in su (30-35, 35-40, 40-45, >45), tonalità calde crescenti | nessuna: è un layer del terreno, la traccia ci si sovrappone |
| **Skitourenguru** (Schmudlach, SLF/ETH) | DEM nazionali (10 m e più fine); pendenza e esposizione calcolate con GDAL (`gdaldem`, Horn di default), documentato nei lavori ISSW 2016/2023/2024 | pendenza dal gradiente, poi analisi su finestra mobile | soglie di pendenza della riduzione (30/35/40) | **terreno intorno alla linea**: finestre mobili lungo il percorso (circa 40 m nelle analisi dei punti critici), forma, dimensione del pendio, bosco, creste. La linea è un'indicazione, il rischio è del pendio |
| **SLF Avalanche Terrain Maps** (Harvey et al., ISSW 2018) | DEM svizzeri, griglia fine | pendenza + zone di distacco potenziale + percorso della valanga | classi ATES semplificate | terreno, non traccia |
| **CalTopo** (slope-angle shading) | USGS 10 m / 1/3 arc-sec negli USA, DEM globali altrove | gradiente su griglia, interpolazione al render | soglie fisse: 27-29 giallo, 30-34 arancio, 35-39 rosso, 40-44 blu, 45-49 viola, 50+ nero | terreno; il profilo traccia ha una sua pendenza lungo il percorso, separata |
| **PeakVisor / FATMAP** | DEM globale a 30 m, dove c'e meglio (lidar nazionale) | non documentato nel dettaglio; ombreggiatura per classi di pendenza, tipico gradiente 3x3 | classi 30-35-40-45 con colori caldi; FATMAP aggiungeva ATES | terreno 3D, la traccia sovrapposta |

Punti in comune: (1) la pendenza è una proprieta del **terreno**, calcolata con un gradiente 3x3 (Horn o simile) alla risoluzione nativa del DEM; (2) le soglie sono sempre 30/35/40/45 gradi; (3) per la traccia si guarda il terreno **intorno** alla linea, non la linea. Nessuno lisciaggio forte: l'unico lisciaggio è quello implicito nel kernel 3x3 (media pesata 1-2-1).

Fonti: lavori ISSW (Schmudlach, Winkler, Harvey et al.) su arc.lib.montana.edu/snow-science, documentazione SLF, documentazione GDAL `gdaldem slope`, schede dei layer swisstopo/CalTopo. Non è stato aggirato nessun accesso protetto. Le righe "PeakVisor/FATMAP" sono le meno verificabili.

## 2. Copertura Mapterhorn (sonda dei tile, 2026-12-11)

Terrarium, WebP, 512 px, `https://tiles.mapterhorn.com/{z}/{x}/{y}.webp`. Il planet copre z0-12 ovunque (circa 30 m); oltre, solo dove esiste un DEM aperto più fine. La pagina "Coverage" elenca i dati (Italia a 10 m, Svizzera/Austria fino a 0,5-1 m). Presenza dei tile (HTTP 200) provata a campione:

| Zona | z13 | z14 | z15 | z16 | z17 |
|---|---|---|---|---|---|
| Svizzera (Zermatt, Davos) | si | si | si | si | si |
| Austria (Arlberg) | si | si | si | si | no |
| Francia (Chamonix) | si | si | si | si | si |
| Lombardia (Bormio) | si | si | si | no | no |
| Alto Adige (Selva), Veneto (Cortina), Trentino (Madonna), Valle d'Aosta (Cervinia, Courmayeur) | si | si | si | no | no |
| Piemonte (Sestriere) | si | si | no | no | no |

Attenzione: **la presenza di un tile a z15 non dimostra che il dato sia più fine**. Il livello z è quello della sorgente più fine, ma la sorgente italiana può essere a 10 m è il tile ricampionata. Per l'Italia il dettaglio reale va letto come ~10 m (1-2 m dove esistono lidar regionali aperti); per la Svizzera 0,5-2 m. Per questo la pendenza usa z14 (3,3 m/px a 46 gradi N): abbastanza fine da non perdere nulla del dato, 4 volte meno tile di z15.

## 3. Metodo scelto

1. **DEM**: Mapterhorn z14 (512 px, ~3,3 m/px a 46 gradi N); dove un tile manca si scende a z13 e z12, mai inventando dati ai bordi. Solo i tile in un corridoio di ~320 m attorno alla traccia. Cache LRU, 6 fetch in parallelo, annullabile.
2. **Pendenza**: kernel di **Horn** 3x3 a passo nativo (1 pixel), spaziatura in metri con la scala Mercatore alla latitudine del punto. Pendenza = atan(|gradiente|), esposizione = azimut opposto al gradiente. Nessun altro lisciaggio: Horn già media 3x3, è il resto lo fanno i filtri sui tratti.
3. **Traccia**: ricampionata ogni 5 m (minimo 2). In ogni campione pendenza sulla linea e **massimo nel corridoio laterale di +-10 m** (passo 5 m) per l'imprecisione del disegno e perché il pendio ripido appena a fianco è comunque terreno esposto. Il valore usato dal rischio è il massimo del corridoio, la pendenza sulla linea resta disponibile.
4. **Tratti ripidi**: soglie 30/35/40/45 gradi; un tratto vale se lungo almeno 12 m; buchi sotto 10 m sono uniti. Ogni tratto riporta km, lunghezza, massima, media, esposizione dominante e punto del massimo. La traccia colorata usa le stesse classi filtrate.
5. **Rischio**: la pendenza del terreno alimenta la pipeline esistente (riduzione di Munter semplificata). Le analisi di contesto (area del pendio, forma, terreno a monte) restano a 30 m per costo e sono riportate sui campioni vicini.
6. **Overlay mappa**: tile calcolati nel browser (`hmr-slope://`), Horn per pixel sul DEM Mapterhorn con bordo di 1 px dai tile vicini (nessuna cucitura), massimo z14 poi overzoom, trasparente sotto 30 gradi. Sostituisce OpenSlopeMap (DEM ~10 m, Alpi) con la stessa fonte dell'analisi: mappa e numeri concordano.

Perché: è l'unica definizione coerente con le carte valanghive e con Skitourenguru (terreno intorno alla linea, non la linea); il kernel di Horn è lo standard (GDAL), robusto al rumore del DEM; 5 m è meno del pixel dove il DEM e fine è ben sotto la scala di un pendio; il corridoio evita di sottostimare quando la linea e a pochi metri da un salto.

Limiti: dove il DEM e 10 m, pendii stretti (canali di pochi metri, salti) non compaiono; sotto bosco il DEM è un modello del terreno, ma il rumore dei tile lidar resta; nessuna analisi del manto nevoso. È un aiuto alla pianificazione, non sostituisce la valutazione sul posto.

Attribuzione: dati altimetrici © Mapterhorn e fonti elencate su mapterhorn.com/attribution.
