/** Tipi del feed sociale usabili anche nel browser (nessun import server / SQLite). */

export type FeedItemType = "outing" | "highlight" | "segment_effort";
export const FEED_ITEM_TYPES: readonly FeedItemType[] = ["outing", "highlight", "segment_effort"];

export function isFeedItemType(raw: unknown): raw is FeedItemType {
  return typeof raw === "string" && (FEED_ITEM_TYPES as readonly string[]).includes(raw);
}

export type FeedFilter = "all" | "following" | "groups" | "me";
export const FEED_FILTERS: readonly FeedFilter[] = ["all", "following", "groups", "me"];

export function isFeedFilter(raw: unknown): raw is FeedFilter {
  return typeof raw === "string" && (FEED_FILTERS as readonly string[]).includes(raw);
}

export const COMMENT_MAX_LEN = 1000;

export type FeedPerson = { username: string; display_name: string; avatar_url: string | null };

export type KudosSummary = {
  count: number;
  /** Il visitatore ha già fatto i complimenti. */
  mine: boolean;
  /** Ultime persone (max 3), la più recente per prima. */
  recent: FeedPerson[];
};

export type CommentDto = {
  id: string;
  user: FeedPerson;
  body: string;
  created_at: number;
  can_delete: boolean;
  can_edit: boolean;
  edited: boolean;
};

export type FeedStat = { label: string; value: string };

export type FeedItem = {
  /** `${type}:${id}`, chiave stabile per ordinamento e cursore. */
  key: string;
  type: FeedItemType;
  id: string;
  /** Momento usato per l'ordinamento (ms). */
  at: number;
  owner: FeedPerson;
  /** Etichetta breve del tipo ("Gita fatta", "Nuovo record"…). */
  kind_label: string;
  title: string;
  subtitle: string;
  /** Sport / attività (chiave di UserRouteActivity) o "". */
  sport: string;
  distance_km: number | null;
  elev_gain_m: number | null;
  href: string;
  cover_url: string | null;
  /** Anteprima del tracciato: punti già proiettati in 0..100 (viewBox quadrato). */
  preview: [number, number][] | null;
  kudos: KudosSummary;
  comments_count: number;
  /** Ultimi commenti (max 3, in ordine cronologico). */
  comments_latest: CommentDto[];
};

export type FeedPage = { items: FeedItem[]; next_cursor: string | null };

export type SuggestedPerson = FeedPerson & { activity_count: number; last_at: number };
