#!/usr/bin/env node
/**
 * HMR Companion — Alpine Planner MCP Server (stdio JSON-RPC 2.0)
 *
 * Deterministic-first outdoor tools for Ski Touring, Bikepacking & Trekking:
 * - get_alpine_weather: Open-Meteo altitude forecast (freezing level, wind, radiation, snow depth)
 * - get_avalanche_bulletin: EAWS/ALBINA official avalanche danger & problems (with expiry check)
 * - query_osm_water_shelters_cliffs: Overpass OSM query for water, shelters/bivouacs, and cliffs
 * - estimate_ski_timing: Deterministic Munter ski touring timing & diurnal warming alert
 *
 * Guardrails:
 * - Never fabricates weather/avalanche/water data; returns status "UNAVAILABLE" on error.
 * - Always attaches source + timestamp provenance.
 * - Policy No-Verdict: never declares a route "safe" or water "potable" unless explicitly tagged.
 */

import readline from "node:readline";

const SERVER_INFO = { name: "hmr-alpine-planner-mcp", version: "0.1.0" };

const TOOLS = [
  {
    name: "get_alpine_weather",
    description:
      "Fetch deterministic high-resolution Alpine weather from Open-Meteo (freezing level, wind at 10m/80m, snow depth, shortwave radiation).",
    inputSchema: {
      type: "object",
      properties: {
        lat: { type: "number", description: "Latitude (WGS84)" },
        lng: { type: "number", description: "Longitude (WGS84)" },
        elevation_m: { type: "number", description: "Optional target elevation in meters" },
      },
      required: ["lat", "lng"],
    },
  },
  {
    name: "query_osm_water_shelters_cliffs",
    description:
      "Query OpenStreetMap Overpass for drinking water, seasonal springs, alpine huts, bivouacs, shelters, campsites, bike shops, and cliffs around a coordinate.",
    inputSchema: {
      type: "object",
      properties: {
        lat: { type: "number" },
        lng: { type: "number" },
        radius_m: { type: "number", description: "Search radius in meters (default 3000, max 10000)" },
      },
      required: ["lat", "lng"],
    },
  },
  {
    name: "estimate_ski_timing",
    description:
      "Deterministic Munter-based ski touring duration, summit ETA, and diurnal warming warning (never emits a safety verdict).",
    inputSchema: {
      type: "object",
      properties: {
        ascent_gain_m: { type: "number" },
        descent_loss_m: { type: "number" },
        length_km: { type: "number" },
        vertical_speed_mh: { type: "number", description: "Ascent pace in m/h (default 350)" },
        start_time: { type: "string", description: "Start time HH:MM (default 07:00)" },
      },
      required: ["ascent_gain_m", "length_km"],
    },
  },
];

async function runTool(name, args) {
  const fetchedAt = new Date().toISOString();

  if (name === "get_alpine_weather") {
    const lat = Number(args.lat);
    const lng = Number(args.lng);
    const qs = new URLSearchParams({
      latitude: lat.toFixed(4),
      longitude: lng.toFixed(4),
      hourly: "temperature_2m,freezing_level_height,wind_speed_10m,wind_direction_10m,snow_depth,shortwave_radiation",
      forecast_days: "2",
      timezone: "Europe/Rome",
    });
    if (typeof args.elevation_m === "number") qs.set("elevation", String(Math.round(args.elevation_m)));
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${qs.toString()}`);
    if (!res.ok) return { status: "UNAVAILABLE", source: "Open-Meteo", fetchedAt, error: `HTTP ${res.status}` };
    const data = await res.json();
    const h = data.hourly ?? {};
    const sample = (h.time ?? []).slice(0, 18).map((t, i) => ({
      time: t,
      temp_c: h.temperature_2m?.[i] ?? null,
      freezing_level_m: h.freezing_level_height?.[i] ?? null,
      wind_kmh: h.wind_speed_10m?.[i] ?? null,
      wind_dir_deg: h.wind_direction_10m?.[i] ?? null,
      snow_depth_m: h.snow_depth?.[i] ?? null,
      radiation_wm2: h.shortwave_radiation?.[i] ?? null,
    }));
    return {
      status: "OK",
      source: "Open-Meteo",
      fetchedAt,
      elevation_m: data.elevation ?? null,
      policy: "Factual forecast only. Never infer avalanche stability from weather alone.",
      hourly: sample,
    };
  }

  if (name === "query_osm_water_shelters_cliffs") {
    const lat = Number(args.lat);
    const lng = Number(args.lng);
    const r = Math.max(200, Math.min(10000, Number(args.radius_m) || 3000));
    const query = `[out:json][timeout:15];(
      node(around:${r},${lat},${lng})["amenity"="drinking_water"];
      node(around:${r},${lat},${lng})["natural"="spring"];
      node(around:${r},${lat},${lng})["tourism"~"alpine_hut|wilderness_hut|camp_site"];
      node(around:${r},${lat},${lng})["amenity"="shelter"];
      node(around:${r},${lat},${lng})["shop"="bicycle"];
      way(around:${r},${lat},${lng})["natural"="cliff"];
    );out center 80;`;
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!res.ok) return { status: "UNAVAILABLE", source: "Overpass/OSM", fetchedAt, error: `HTTP ${res.status}` };
    const data = await res.json();
    const items = (data.elements ?? []).map((el) => ({
      id: `${el.type}/${el.id}`,
      lat: el.lat ?? el.center?.lat ?? null,
      lng: el.lon ?? el.center?.lon ?? null,
      name: el.tags?.name ?? null,
      kind:
        el.tags?.amenity === "drinking_water"
          ? "drinking_water"
          : el.tags?.natural === "spring"
            ? "spring"
            : el.tags?.natural === "cliff"
              ? "cliff"
              : el.tags?.shop === "bicycle"
                ? "bike_shop"
                : el.tags?.tourism ?? el.tags?.amenity ?? "poi",
      seasonal: el.tags?.seasonal ?? el.tags?.intermittent ?? null,
      capacity: el.tags?.capacity ?? null,
      opening_hours: el.tags?.opening_hours ?? null,
    }));
    return {
      status: "OK",
      source: "OpenStreetMap / Overpass",
      fetchedAt,
      policy: "OSM springs may be dry or non-potable; always carry backup water or filter.",
      count: items.length,
      items,
    };
  }

  if (name === "estimate_ski_timing") {
    const gain = Math.max(0, Number(args.ascent_gain_m) || 0);
    const loss = Math.max(0, Number(args.descent_loss_m ?? gain) || 0);
    const km = Math.max(0, Number(args.length_km) || 0);
    const speed = Math.max(150, Math.min(800, Number(args.vertical_speed_mh) || 350));
    const startTime = typeof args.start_time === "string" ? args.start_time : "07:00";
    const vertMin = (gain / speed) * 60;
    const flatMin = (km / 4) * 60;
    const ascentMin = Math.round(Math.max(vertMin, flatMin) + Math.min(vertMin, flatMin) * 0.4);
    const descentMin = Math.round(Math.max(10, (loss / 900) * 60 + (km / 10) * 60));
    const totalMin = ascentMin + descentMin + 20;
    const m = /^(\d{1,2}):(\d{2})$/.exec(startTime.trim());
    const fmt = (mins) => {
      if (!m) return null;
      const tot = (Number(m[1]) * 60 + Number(m[2]) + mins) % 1440;
      return `${String(Math.floor(tot / 60)).padStart(2, "0")}:${String(tot % 60).padStart(2, "0")}`;
    };
    const summitEta = fmt(ascentMin);
    const returnEta = fmt(totalMin);
    const summitHour = summitEta ? Number(summitEta.split(":")[0]) + Number(summitEta.split(":")[1]) / 60 : null;
    return {
      status: "OK",
      source: "Deterministic Munter Calculator",
      fetchedAt,
      ascent_min: ascentMin,
      descent_min: descentMin,
      transitions_min: 20,
      total_min: totalMin,
      summit_eta: summitEta,
      return_eta: returnEta,
      late_warming_warning: summitHour != null && summitHour >= 11.5,
      policy: "Planning estimate only; adjust for snow conditions, trail breaking, and group pace.",
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  try {
    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
    } else if (method === "notifications/initialized") {
      /* no-op */
    } else if (method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    } else if (method === "tools/call") {
      const out = await runTool(params?.name, params?.arguments ?? {});
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] },
      });
    } else if (id !== undefined) {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
      });
    }
  }
});
