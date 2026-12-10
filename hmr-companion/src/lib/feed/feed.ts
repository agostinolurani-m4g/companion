import type Database from "better-sqlite3";
import { FEATURES } from "@/lib/features";
import { isUserRouteActivity } from "@/lib/sports";
import { hiddenUsers } from "@/lib/social-moderation";
import { OUTING_VISIBLE_SQL, commentsBatch, kudosBatch, type CommentRow } from "./store";
import { decodeCursor, formatClock, mergeFeed, previewPoints } from "./pure";
import type { CommentDto, FeedFilter, FeedItem, FeedPage, FeedPerson, KudosSummary, SuggestedPerson } from "./types";

/**
 * Costruzione del feed (server, SQLite). Fonti: gite fatte con resoconto,
 * highlights, passaggi pubblici sui segmenti (record personali / corone).
 * Mai attività importate da Strava: i passaggi richiedono `public_ok = 1` e provider != strava.
 */

export type FeedDeps = {
  label: (username: string) => FeedPerson;
  /** Percorso file foto → URL pubblico dell'app. */
  photoUrl: (path: string | null | undefined) => string | null;
};

export type FeedQuery = {
  viewer: string;
  filter: FeedFilter;
  sport?: string;
  cursor?: string | null;
  limit?: number;
};

const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 40;

type Scope = { authors: string[]; followingOnly: boolean };

/** Autori il cui contenuto entra nel feed per il filtro scelto. */
export function feedAuthors(db: Database.Database, viewer: string, filter: FeedFilter): Scope {
  const hidden = new Set(hiddenUsers(db, viewer));
  const s = feedAuthorsRaw(db, viewer, filter);
  return { ...s, authors: s.authors.filter((a) => !hidden.has(a)) };
}

function feedAuthorsRaw(db: Database.Database, viewer: string, filter: FeedFilter): Scope {
  if (filter === "me") return { authors: [viewer], followingOnly: false };
  const following = (db.prepare(`SELECT following FROM user_follows WHERE follower = ?`).all(viewer) as { following: string }[]).map((r) => r.following);
  if (filter === "following") return { authors: following, followingOnly: true };
  const mates = (
    db
      .prepare(
        `SELECT DISTINCT b.username AS username FROM group_members a
         JOIN group_members b ON b.group_id = a.group_id WHERE a.username = ?`,
      )
      .all(viewer) as { username: string }[]
  ).map((r) => r.username);
  if (filter === "groups") return { authors: [...new Set(mates)], followingOnly: false };
  return { authors: [...new Set([viewer, ...following, ...mates])], followingOnly: false };
}

type OutingRowLite = {
  id: string;
  owner: string;
  title: string;
  outing_date: string | null;
  story: string;
  updated_at: number;
  route_id: string;
  activity: string | null;
  length_km: number | null;
  elev_gain_m: number | null;
  route_visibility: string | null;
};

function outingCandidates(db: Database.Database, q: Required<Pick<FeedQuery, "viewer" | "filter">> & { sport: string; atMax: number; n: number }, scope: Scope): OutingRowLite[] {
  if (!scope.authors.length) return [];
  // Oltre agli autori scelti: gite a cui partecipo o condivise coi miei gruppi (non nel filtro "seguiti").
  const extra = scope.followingOnly
    ? ""
    : ` OR EXISTS (SELECT 1 FROM outing_participants px WHERE px.outing_id = o.id AND px.username = @user)` +
      (q.filter === "me"
        ? ""
        : ` OR EXISTS (SELECT 1 FROM outing_groups ogx JOIN group_members gmx ON gmx.group_id = ogx.group_id AND gmx.username = @user WHERE ogx.outing_id = o.id)`);
  const authorsSql = `o.owner IN (SELECT value FROM json_each(@authors))`;
  const sql = `
    SELECT o.id, o.owner, o.title, o.outing_date, o.story, o.updated_at, o.route_id,
           r.activity AS activity, r.length_km AS length_km, r.elev_gain_m AS elev_gain_m, r.visibility AS route_visibility
    FROM outings o LEFT JOIN user_routes r ON r.id = o.route_id
    WHERE o.status = 'done'
      AND o.updated_at <= @atMax
      AND (${authorsSql}${extra})
      AND (${OUTING_VISIBLE_SQL})
      AND (o.story != '' OR o.conditions_json IS NOT NULL OR EXISTS (SELECT 1 FROM user_photos up WHERE up.outing_id = o.id))
      AND (@sport = '' OR r.activity = @sport)
    ORDER BY o.updated_at DESC, o.id DESC LIMIT @n`;
  return db.prepare(sql).all({ user: q.viewer, authors: JSON.stringify(scope.authors), atMax: q.atMax, sport: q.sport, n: q.n }) as OutingRowLite[];
}

function lineCoords(geojson: string): [number, number][] {
  let g: unknown;
  try {
    g = JSON.parse(geojson);
  } catch {
    return [];
  }
  const out: [number, number][] = [];
  const visit = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (o.type === "FeatureCollection" && Array.isArray(o.features)) o.features.forEach(visit);
    else if (o.type === "Feature") visit(o.geometry);
    else if (o.type === "LineString" && Array.isArray(o.coordinates)) for (const c of o.coordinates as number[][]) out.push([c[0], c[1]]);
    else if (o.type === "MultiLineString" && Array.isArray(o.coordinates)) for (const l of o.coordinates as number[][][]) for (const c of l) out.push([c[0], c[1]]);
  };
  visit(g);
  return out;
}

const emptyKudos: KudosSummary = { count: 0, mine: false, recent: [] };

function baseItem(p: Pick<FeedItem, "type" | "id" | "at" | "owner" | "kind_label" | "title" | "href"> & Partial<FeedItem>): FeedItem {
  return {
    key: `${p.type}:${p.id}`,
    subtitle: "",
    sport: "",
    distance_km: null,
    elev_gain_m: null,
    cover_url: null,
    preview: null,
    kudos: emptyKudos,
    comments_count: 0,
    comments_latest: [],
    ...p,
  };
}

function outingItems(db: Database.Database, rows: OutingRowLite[], deps: FeedDeps): FeedItem[] {
  return rows.map((r) => {
    const sport = r.activity && isUserRouteActivity(r.activity) ? r.activity : "";
    const photo = db.prepare(`SELECT photo_path FROM user_photos WHERE outing_id = ? ORDER BY created_at ASC LIMIT 1`).get(r.id) as { photo_path: string } | undefined;
    const story = r.story.replace(/\s+/g, " ").trim();
    return baseItem({
      type: "outing",
      id: r.id,
      at: r.updated_at,
      owner: deps.label(r.owner),
      kind_label: "Gita fatta",
      title: r.title,
      subtitle: story.length > 160 ? `${story.slice(0, 159)}…` : story,
      sport,
      distance_km: r.length_km,
      elev_gain_m: r.elev_gain_m,
      href: `/v2/gite/${r.id}`,
      cover_url: photo ? deps.photoUrl(photo.photo_path) : null,
    });
  });
}

/** Anteprima del tracciato solo se il percorso è pubblico o il visitatore partecipa alla gita. */
function attachPreview(db: Database.Database, items: FeedItem[], rows: OutingRowLite[], viewer: string): void {
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const it of items) {
    if (it.type !== "outing" || it.cover_url) continue;
    const r = byId.get(it.id);
    if (!r) continue;
    const participates =
      r.owner === viewer || !!db.prepare(`SELECT 1 FROM outing_participants WHERE outing_id = ? AND username = ?`).get(r.id, viewer);
    if (r.route_visibility !== "public" && !participates) continue;
    const g = db.prepare(`SELECT geojson FROM user_routes WHERE id = ?`).get(r.route_id) as { geojson: string } | undefined;
    if (g) it.preview = previewPoints(lineCoords(g.geojson));
  }
}

function highlightItems(db: Database.Database, q: { atMax: number; n: number; sport: string }, scope: Scope, deps: FeedDeps): FeedItem[] {
  if (!scope.authors.length) return [];
  const rows = db
    .prepare(
      `SELECT h.id, h.owner, h.name, h.tip, h.sport, h.created_at, h.photo_id,
              (SELECT COUNT(*) FROM highlight_votes v WHERE v.highlight_id = h.id) AS votes,
              (SELECT up.photo_path FROM user_photos up WHERE up.id = h.photo_id) AS photo_path
       FROM highlights h
       WHERE h.owner IN (SELECT value FROM json_each(@authors)) AND h.created_at <= @atMax
         AND (@sport = '' OR h.sport = '' OR h.sport = @sport)
       ORDER BY h.created_at DESC, h.id DESC LIMIT @n`,
    )
    .all({ authors: JSON.stringify(scope.authors), atMax: q.atMax, sport: q.sport, n: q.n }) as {
    id: string; owner: string; name: string; tip: string; sport: string; created_at: number; votes: number; photo_path: string | null;
  }[];
  return rows.map((h) =>
    baseItem({
      type: "highlight",
      id: h.id,
      at: h.created_at,
      owner: deps.label(h.owner),
      kind_label: "Punto consigliato",
      title: h.name,
      subtitle: h.tip,
      sport: h.sport && isUserRouteActivity(h.sport) ? h.sport : "",
      href: "/v2/plan?mode=explore",
      cover_url: deps.photoUrl(h.photo_path),
    }),
  );
}

function segmentItems(db: Database.Database, q: { atMax: number; n: number; sport: string }, scope: Scope, deps: FeedDeps): FeedItem[] {
  if (!FEATURES.segments || !scope.authors.length) return [];
  // Solo passaggi consentiti alla community (mai Strava), su segmenti pubblici,
  // e solo il miglior tempo dell'autore su quel segmento (il suo record personale).
  const rows = db
    .prepare(
      `SELECT e.id, e.owner, e.created_at, e.elapsed_s, e.segment_id, s.name, s.sport, s.length_m, s.elev_gain_m,
              (SELECT MIN(x.elapsed_s) FROM segment_efforts x WHERE x.segment_id = e.segment_id AND x.public_ok = 1 AND x.elapsed_s IS NOT NULL) AS best
       FROM segment_efforts e JOIN segments s ON s.id = e.segment_id
       WHERE e.owner IN (SELECT value FROM json_each(@authors)) AND e.created_at <= @atMax
         AND e.public_ok = 1 AND e.provider != 'strava' AND e.elapsed_s IS NOT NULL
         AND s.visibility = 'public'
         AND e.elapsed_s = (SELECT MIN(y.elapsed_s) FROM segment_efforts y WHERE y.segment_id = e.segment_id AND y.owner = e.owner AND y.public_ok = 1 AND y.elapsed_s IS NOT NULL)
         AND (@sport = '' OR s.sport = @sport)
       ORDER BY e.created_at DESC, e.id DESC LIMIT @n`,
    )
    .all({ authors: JSON.stringify(scope.authors), atMax: q.atMax, sport: q.sport, n: q.n }) as {
    id: string; owner: string; created_at: number; elapsed_s: number; segment_id: string; name: string; sport: string; length_m: number; elev_gain_m: number; best: number | null;
  }[];
  return rows.map((e) => {
    const crown = e.best != null && e.elapsed_s === e.best;
    return baseItem({
      type: "segment_effort",
      id: e.id,
      at: e.created_at,
      owner: deps.label(e.owner),
      kind_label: crown ? "Corona sul segmento" : "Record personale",
      title: e.name,
      subtitle: `Tempo ${formatClock(e.elapsed_s)}`,
      sport: isUserRouteActivity(e.sport) ? e.sport : "",
      distance_km: e.length_m / 1000,
      elev_gain_m: e.elev_gain_m,
      href: `/v2/segmenti/${e.segment_id}`,
    });
  });
}

function toCommentDto(c: CommentRow, viewer: string, itemOwner: string, deps: FeedDeps): CommentDto {
  return {
    id: c.id,
    user: deps.label(c.user_id),
    body: c.body,
    created_at: c.created_at,
    can_delete: c.user_id === viewer || itemOwner === viewer,
    can_edit: c.user_id === viewer,
    edited: !!c.edited_at,
  };
}

export function serializeComments(rows: CommentRow[], viewer: string, itemOwner: string, deps: FeedDeps): CommentDto[] {
  return rows.map((c) => toCommentDto(c, viewer, itemOwner, deps));
}

export function kudosSummary(raw: { count: number; mine: boolean; recent: string[] }, deps: FeedDeps): KudosSummary {
  return { count: raw.count, mine: raw.mine, recent: raw.recent.map((u) => deps.label(u)) };
}

export function buildFeed(db: Database.Database, q: FeedQuery, deps: FeedDeps): FeedPage {
  const limit = Math.min(Math.max(Math.floor(q.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);
  const cursor = decodeCursor(q.cursor);
  const sport = q.sport && isUserRouteActivity(q.sport) ? q.sport : "";
  const scope = feedAuthors(db, q.viewer, q.filter);
  const atMax = cursor ? cursor.at : Number.MAX_SAFE_INTEGER;
  const n = limit + 1;

  const outingRows = outingCandidates(db, { viewer: q.viewer, filter: q.filter, sport, atMax, n }, scope);
  const lists = [
    outingItems(db, outingRows, deps),
    highlightItems(db, { atMax, n, sport }, scope, deps),
    segmentItems(db, { atMax, n, sport }, scope, deps),
  ];
  const hidden = new Set(hiddenUsers(db, q.viewer));
  const { items, nextCursor } = mergeFeed(
    hidden.size ? lists.map((l) => l.filter((i) => !hidden.has(i.owner.username))) : lists,
    limit,
    cursor,
  );

  attachPreview(db, items, outingRows, q.viewer);
  const refs = items.map((i) => ({ type: i.type, id: i.id }));
  const kudos = kudosBatch(db, refs, q.viewer);
  const comments = commentsBatch(db, refs, [...hidden]);
  for (const it of items) {
    it.kudos = kudosSummary(kudos.get(it.key)!, deps);
    const c = comments.get(it.key)!;
    it.comments_count = c.count;
    it.comments_latest = serializeComments(c.latest, q.viewer, it.owner.username, deps);
  }
  return { items, next_cursor: nextCursor };
}

/**
 * Persone da seguire: autori di attività pubbliche recenti (gite fatte pubbliche con resoconto,
 * punti consigliati) che il visitatore non segue ancora. Solo contenuti già pubblici, mai privati.
 */
export function suggestPeople(db: Database.Database, viewer: string, deps: FeedDeps, limit = 6): SuggestedPerson[] {
  const since = Date.now() - 90 * 86_400_000;
  const hidden = new Set(hiddenUsers(db, viewer));
  const rows = db
    .prepare(
      `SELECT owner, COUNT(*) AS n, MAX(at) AS last_at FROM (
         SELECT o.owner AS owner, o.updated_at AS at FROM outings o
           WHERE o.status = 'done' AND o.visibility = 'public' AND o.updated_at >= @since AND (o.story != '' OR o.conditions_json IS NOT NULL)
         UNION ALL
         SELECT h.owner, h.created_at FROM highlights h WHERE h.created_at >= @since
       )
       WHERE owner != @viewer
         AND owner NOT IN (SELECT following FROM user_follows WHERE follower = @viewer)
         AND owner NOT IN (SELECT username FROM app_users WHERE active = 0)
       GROUP BY owner ORDER BY n DESC, last_at DESC LIMIT @limit`,
    )
    .all({ since, viewer, limit: Math.min(Math.max(limit, 1), 20) }) as { owner: string; n: number; last_at: number }[];
  return rows.filter((r) => !hidden.has(r.owner)).map((r) => ({ ...deps.label(r.owner), activity_count: r.n, last_at: r.last_at }));
}

export type ProfileActivityItem = { id: string; title: string; subtitle: string; at: number; href: string; sport: string; distance_km: number | null; elev_gain_m: number | null };

/** Ultime gite fatte di `owner` che il visitatore può già vedere (stesse regole di visibilità delle gite). */
export function profileActivity(db: Database.Database, owner: string, viewer: string, _deps: FeedDeps, limit = 6): ProfileActivityItem[] {
  const rows = db
    .prepare(
      `SELECT o.id, o.title, o.story, o.updated_at, r.activity AS activity, r.length_km AS length_km, r.elev_gain_m AS elev_gain_m
       FROM outings o LEFT JOIN user_routes r ON r.id = o.route_id
       WHERE o.owner = @owner AND o.status = 'done' AND (${OUTING_VISIBLE_SQL})
       ORDER BY o.updated_at DESC LIMIT @n`,
    )
    .all({ owner, user: viewer, n: limit }) as { id: string; title: string; story: string; updated_at: number; activity: string | null; length_km: number | null; elev_gain_m: number | null }[];
  return rows.map((r) => {
    const story = r.story.replace(/\s+/g, " ").trim();
    return {
      id: r.id,
      title: r.title,
      subtitle: story.length > 120 ? `${story.slice(0, 119)}…` : story,
      at: r.updated_at,
      href: `/v2/gite/${r.id}`,
      sport: r.activity && isUserRouteActivity(r.activity) ? r.activity : "",
      distance_km: r.length_km,
      elev_gain_m: r.elev_gain_m,
    };
  });
}
