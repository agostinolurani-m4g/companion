/**
 * Arricchimento POI: Wikipedia (da tag o per nome), foto articolo, Commons e Mapillary vicine.
 */

import { geoCacheGet, geoCacheSet } from "@/lib/db";
import { commonsPhotosAround, findWikipediaByName, wikiArticlePhotos } from "@/lib/place-info";

export type PoiWikiResult = {
  extract: string | null;
  image: string | null;
  wiki_url: string | null;
};

export type PoiDetailsResult = {
  photos: string[];
  extract: string | null;
  wiki_url: string | null;
  /** Nessuna foto del punto: quelle mostrate sono della zona (raggio largo). */
  photosNearby?: boolean;
  /** Il testo parla del comune, non del punto: qui il suo nome. */
  extractAbout?: string | null;
};

/** Raggio di ripiego per le foto quando attorno al punto non ce ne sono. */
const AREA_PHOTO_RADIUS_M = 5000;

type MlyImage = {
  id: string;
  thumb_256_url?: string;
  computed_geometry?: { type: "Point"; coordinates: [number, number] };
  geometry?: { type: "Point"; coordinates: [number, number] };
};

function parseWikipediaTag(tag: string): { lang: string; title: string } | null {
  const t = tag.trim();
  if (!t) return null;
  const colon = t.indexOf(":");
  if (colon > 0) {
    return { lang: t.slice(0, colon), title: t.slice(colon + 1) };
  }
  return { lang: "en", title: t };
}

async function wikipediaTitleFromWikidata(wikidataId: string): Promise<{ lang: string; title: string } | null> {
  const q = wikidataId.replace(/^Q/i, "Q");
  const cacheKey = `wikidata_title:${q}`;
  const cached = geoCacheGet(cacheKey);
  if (cached && typeof cached === "object" && cached !== null) {
    const c = cached as { lang?: string; title?: string };
    if (c.lang && c.title) return { lang: c.lang, title: c.title };
  }

  try {
    const res = await fetch(`https://www.wikidata.org/wiki/Special:EntityData/${encodeURIComponent(q)}.json`, {
      signal: AbortSignal.timeout(12_000),
      headers: { "user-agent": "hmr-companion/0.1" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      entities?: Record<string, { sitelinks?: Record<string, { title?: string }> }>;
    };
    const entity = data.entities?.[q];
    const sitelinks = entity?.sitelinks ?? {};
    const pref = ["itwiki", "enwiki", "elwiki"];
    for (const site of pref) {
      const title = sitelinks[site]?.title;
      if (title) {
        const lang = site.replace("wiki", "");
        const out = { lang, title };
        geoCacheSet(cacheKey, out);
        return out;
      }
    }
    const first = Object.entries(sitelinks).find(([k]) => k.endsWith("wiki"));
    if (first?.[1]?.title) {
      const lang = first[0].replace("wiki", "");
      const out = { lang, title: first[1].title };
      geoCacheSet(cacheKey, out);
      return out;
    }
  } catch (e) {
    console.warn("wikidata lookup", e);
  }
  return null;
}

export async function fetchWikipediaSummary(opts: {
  wikidata?: string | null;
  wikipedia?: string | null;
}): Promise<PoiWikiResult> {
  let parsed: { lang: string; title: string } | null = null;
  if (opts.wikipedia) parsed = parseWikipediaTag(opts.wikipedia);
  if (!parsed && opts.wikidata) parsed = await wikipediaTitleFromWikidata(opts.wikidata);
  if (!parsed) return { extract: null, image: null, wiki_url: null };

  const cacheKey = `wiki_sum:${parsed.lang}:${parsed.title}`;
  const cached = geoCacheGet(cacheKey);
  if (cached && typeof cached === "object" && cached !== null) {
    const c = cached as PoiWikiResult;
    return c;
  }

  try {
    const titleEnc = encodeURIComponent(parsed.title.replace(/ /g, "_"));
    const res = await fetch(
      `https://${parsed.lang}.wikipedia.org/api/rest_v1/page/summary/${titleEnc}`,
      {
        signal: AbortSignal.timeout(12_000),
        headers: { "user-agent": "hmr-companion/0.1" },
      }
    );
    if (!res.ok) return { extract: null, image: null, wiki_url: null };
    const data = (await res.json()) as {
      extract?: string;
      thumbnail?: { source?: string };
      content_urls?: { desktop?: { page?: string } };
    };
    const result: PoiWikiResult = {
      extract: data.extract?.trim() || null,
      image: data.thumbnail?.source?.trim() || null,
      wiki_url: data.content_urls?.desktop?.page?.trim() || null,
    };
    geoCacheSet(cacheKey, result);
    return result;
  } catch (e) {
    console.warn("wikipedia summary", e);
    return { extract: null, image: null, wiki_url: null };
  }
}

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function fetchMapillaryNearPoint(opts: {
  lat: number;
  lng: number;
  accessToken: string;
  radiusM?: number;
  maxItems?: number;
}): Promise<string[]> {
  const { lat, lng, accessToken, radiusM = 80, maxItems = 6 } = opts;
  const padDeg = radiusM / 111_320;
  const west = lng - padDeg;
  const east = lng + padDeg;
  const south = lat - padDeg;
  const north = lat + padDeg;
  const cacheKey = `mly_pt:${Math.round(lat * 1e5)}_${Math.round(lng * 1e5)}_${radiusM}`;

  let data: unknown = geoCacheGet(cacheKey);
  if (data == null) {
    const u = new URL("https://graph.mapillary.com/images");
    u.searchParams.set("bbox", `${west},${south},${east},${north}`);
    u.searchParams.set("limit", "40");
    u.searchParams.set("fields", "id,thumb_256_url,computed_geometry,geometry");
    u.searchParams.set("access_token", accessToken);
    const res = await fetch(u.toString(), { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return [];
    data = await res.json();
    geoCacheSet(cacheKey, data);
  }

  const body = data as { data?: MlyImage[] };
  const rows = Array.isArray(body.data) ? body.data : [];
  const scored: { dist: number; url: string }[] = [];

  for (const im of rows) {
    if (!im?.thumb_256_url) continue;
    const g = im.computed_geometry ?? im.geometry;
    if (!g || g.type !== "Point" || !Array.isArray(g.coordinates)) continue;
    const [ilng, ilat] = g.coordinates;
    if (!Number.isFinite(ilat) || !Number.isFinite(ilng)) continue;
    const dist = haversineM(lat, lng, ilat, ilng);
    if (dist > radiusM) continue;
    scored.push({ dist, url: im.thumb_256_url });
  }

  scored.sort((a, b) => a.dist - b.dist);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of scored) {
    if (seen.has(s.url)) continue;
    seen.add(s.url);
    out.push(s.url);
    if (out.length >= maxItems) break;
  }
  return out;
}

export async function buildPoiDetails(opts: {
  lat: number;
  lng: number;
  name?: string | null;
  /** Raggio foto Commons: ampio per vette/paesi, stretto per bar e fontane. */
  photoRadiusM?: number;
  osmImage?: string | null;
  wikidata?: string | null;
  wikipedia?: string | null;
  mapillaryToken?: string | null;
  /** Punto qualunque: se non si trova nulla di suo, si usano foto della zona e voce del comune. */
  areaName?: string | null;
}): Promise<PoiDetailsResult> {
  const photos: string[] = [];
  const addPhoto = (url: string | null | undefined) => {
    if (!url || photos.includes(url)) return;
    photos.push(url);
  };

  addPhoto(opts.osmImage);

  let wiki = await fetchWikipediaSummary({
    wikidata: opts.wikidata,
    wikipedia: opts.wikipedia,
  });
  let wikiRef: { lang: string; title: string } | null = null;
  if (wiki.wiki_url) {
    const m = /^https:\/\/([a-z-]+)\.wikipedia\.org\/wiki\/(.+)$/.exec(wiki.wiki_url);
    if (m) wikiRef = { lang: m[1], title: decodeURIComponent(m[2]).replace(/_/g, " ") };
  } else if (opts.name?.trim()) {
    const byName = await findWikipediaByName({ name: opts.name, lat: opts.lat, lng: opts.lng });
    if (byName) {
      wiki = { extract: byName.extract, image: byName.image, wiki_url: byName.wiki_url };
      wikiRef = { lang: byName.lang, title: byName.title };
    }
  }
  let extractAbout: string | null = null;
  if (!wiki.wiki_url && opts.areaName?.trim() && opts.areaName !== opts.name) {
    const area = await findWikipediaByName({ name: opts.areaName, lat: opts.lat, lng: opts.lng });
    if (area) {
      // Solo il testo: le foto della voce sono del paese, non del punto.
      wiki = { extract: area.extract, image: null, wiki_url: area.wiki_url };
      extractAbout = area.title;
    }
  }
  addPhoto(wiki.image);

  const radius = opts.photoRadiusM ?? 300;
  const [articlePhotos, commons, mly] = await Promise.all([
    wikiRef ? wikiArticlePhotos(wikiRef.lang, wikiRef.title, 6) : Promise.resolve([]),
    commonsPhotosAround(opts.lat, opts.lng, radius, 6),
    opts.mapillaryToken
      ? fetchMapillaryNearPoint({ lat: opts.lat, lng: opts.lng, accessToken: opts.mapillaryToken, maxItems: 4 }).catch(
          (e) => {
            console.warn("mapillary near poi", e);
            return [] as string[];
          },
        )
      : Promise.resolve([] as string[]),
  ]);
  for (const u of articlePhotos) addPhoto(u);
  for (const u of commons) addPhoto(u);
  for (const u of mly) addPhoto(u);

  let photosNearby = false;
  if (photos.length === 0 && opts.areaName !== undefined) {
    for (const u of await commonsPhotosAround(opts.lat, opts.lng, AREA_PHOTO_RADIUS_M, 6)) addPhoto(u);
    photosNearby = photos.length > 0;
  }

  return {
    photos: photos.slice(0, 12),
    extract: wiki.extract,
    wiki_url: wiki.wiki_url,
    photosNearby,
    extractAbout,
  };
}
