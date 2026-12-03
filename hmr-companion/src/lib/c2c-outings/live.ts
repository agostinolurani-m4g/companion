import { getOuting, searchOutings } from "@/lib/camptocamp";
import { getConditionsCache, getDb, setConditionsCache } from "@/lib/db";
import { outingDetailAt, outingsByIds, outingsForRoute, upsertOutingDetail, upsertOutingSummary } from "@/lib/c2c-outings/store";
import type { RouteOutingsPayload } from "@/lib/c2c-outings/types";

/** Le uscite nuove arrivano soprattutto a fine giornata: 3 h bastano a vederle in tempo. */
const LIST_TTL_MS = 3 * 60 * 60 * 1000;
/** Uscite di cui scaricare il dettaglio (testi, neve, segnali) a ogni richiesta. */
const DETAIL_TOP = 5;
/** Un'uscita recente può essere ancora modificata dall'autore: rinfresca il dettaglio dopo 2 giorni. */
const DETAIL_REFRESH_MS = 2 * 24 * 60 * 60 * 1000;

type CachedList = { total: number; ids: number[]; fetched_at: number };

/**
 * Ultime uscite di un itinerario camptocamp: elenco dall'API (cache 3 h), dettaglio delle prime
 * salvato in SQLite. Se l'API non risponde restituisce quanto già salvato.
 */
export async function routeOutings(c2cRouteId: number, limit = 10): Promise<RouteOutingsPayload> {
  const db = getDb();
  const key = `c2c:route-outings:v1:${c2cRouteId}:${limit}`;
  const raw = getConditionsCache(key);
  if (raw) {
    try {
      const c = JSON.parse(raw) as CachedList;
      return { c2c_route_id: c2cRouteId, total: c.total, outings: outingsByIds(db, c.ids), fetched_at: c.fetched_at };
    } catch {
      /* cache corrotta: rifai */
    }
  }

  const now = Date.now();
  try {
    const page = await searchOutings({ routeId: c2cRouteId, limit });
    const ids: number[] = [];
    db.transaction(() => {
      for (const o of page.documents) {
        upsertOutingSummary(db, o, now);
        ids.push(o.document_id);
      }
    })();
    for (const id of ids.slice(0, DETAIL_TOP)) {
      const at = outingDetailAt(db, id);
      if (at != null && now - at < DETAIL_REFRESH_MS) continue;
      try {
        upsertOutingDetail(db, await getOuting(id), now);
      } catch {
        /* resta la riga da elenco */
      }
    }
    setConditionsCache(key, JSON.stringify({ total: page.total, ids, fetched_at: now } satisfies CachedList), LIST_TTL_MS);
    return { c2c_route_id: c2cRouteId, total: page.total, outings: outingsByIds(db, ids), fetched_at: now };
  } catch {
    const saved = outingsForRoute(db, c2cRouteId, limit);
    return { c2c_route_id: c2cRouteId, total: saved.length, outings: saved, fetched_at: now };
  }
}
