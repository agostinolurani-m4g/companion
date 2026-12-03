/** Chiave API https://openrouteservice.org (profili cycling/foot-hiking). */
export function getOpenRouteServiceApiKey(): string | undefined {
  const raw = process.env.OPENROUTESERVICE_API_KEY;
  if (raw == null || typeof raw !== "string") return undefined;
  let v = raw.trim();
  if (!v) return undefined;
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1).trim();
  }
  return v || undefined;
}

/**
 * Base URL delle API OpenRouteService. `api.openrouteservice.org` risponde 410 dal 28/04/2026:
 * il servizio è passato su HeiGIT (stessa chiave). Sovrascrivibile con OPENROUTESERVICE_BASE_URL.
 */
export function getOpenRouteServiceBaseUrl(): string {
  const raw = process.env.OPENROUTESERVICE_BASE_URL?.trim();
  return (raw || "https://api.heigit.org/openrouteservice").replace(/\/+$/, "");
}
