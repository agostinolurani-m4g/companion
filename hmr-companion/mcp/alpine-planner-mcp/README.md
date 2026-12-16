# HMR Alpine Planner MCP Server

Server MCP (`stdio`, JSON-RPC 2.0, zero dipendenze esterne) per collegare agenti AI a strumenti **deterministici** di pianificazione alpina (scialpinismo, bikepacking, trekking).

## Tool esposti
1. `get_alpine_weather(lat, lng, elevation_m?)`: previsioni Open-Meteo ad alta risoluzione (zero termico, vento, altezza neve, radiazione solare).
2. `query_osm_water_shelters_cliffs(lat, lng, radius_m?)`: query Overpass OSM su fontane potabili, sorgenti stagionali, rifugi, bivacchi, ripari, campeggi, officine bici e dirupi (`natural=cliff`).
3. `estimate_ski_timing(ascent_gain_m, descent_loss_m?, length_km, vertical_speed_mh?, start_time?)`: stima deterministica tempi Munter + alert riscaldamento diurno.

## Guardrail di sicurezza
- **Deterministic-First**: nessun dato meteo, acqua o tempo viene stimato dall'LLM.
- **Provenienza**: ogni risposta include `source`, `fetchedAt` e `status` (`OK` / `UNAVAILABLE`).
- **Policy No-Verdict**: nessun tool dichiara una gita "sicura" o una sorgente "potabile".

## Configurazione
Copia `mcp-config.example.json` nella configurazione MCP del tuo IDE / client.
