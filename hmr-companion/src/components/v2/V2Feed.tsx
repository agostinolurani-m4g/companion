"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import V2KudosBar from "@/components/v2/V2KudosBar";
import V2CertBadge from "@/components/v2/V2CertBadge";
import { fetchJson } from "@/lib/fetch-json";
import { timeAgoIt } from "@/lib/feed/pure";
import type { FeedFilter, FeedItem, FeedPage, SuggestedPerson } from "@/lib/feed/types";
import { activityLabel, isUserRouteActivity, SPORTS, USER_ROUTE_ACTIVITIES } from "@/lib/sports";

const FILTERS: { id: FeedFilter; label: string }[] = [
  { id: "all", label: "Tutti" },
  { id: "following", label: "Seguiti" },
  { id: "groups", label: "Gruppi" },
  { id: "me", label: "Io" },
];

const EMPTY: Record<FeedFilter, string> = {
  all: "Ancora niente da vedere. Quando tu, chi segui o i tuoi gruppi completate una gita con resoconto, aggiungete punti consigliati, li trovi qui.",
  following: "Nessuna novità da chi segui. Cerca altre persone dai gruppi o dai profili e seguile.",
  groups: "Nessuna novità dai tuoi gruppi. Crea un gruppo o unisciti a uno per vedere qui le uscite condivise.",
  me: "Non hai ancora pubblicato niente. Segna una gita come fatta e aggiungi un resoconto.",
};

function RoutePreview({ points, color }: { points: [number, number][]; color: string }) {
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" role="img" aria-label="Anteprima del tracciato" preserveAspectRatio="xMidYMid meet">
      <polyline
        points={points.map((p) => `${p[0]},${p[1]}`).join(" ")}
        fill="none"
        stroke={color}
        strokeWidth={2.4}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={points[0][0]} cy={points[0][1]} r={2.4} fill="#22c55e" />
      <circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r={2.4} fill="#ef4444" />
    </svg>
  );
}

function FeedCard({ item }: { item: FeedItem }) {
  const sportColor = isUserRouteActivity(item.sport) ? SPORTS[item.sport].color : "var(--hmr-accent)";
  const stats: string[] = [];
  if (item.distance_km != null && item.distance_km > 0) stats.push(`${item.distance_km.toFixed(1)} km`);
  if (item.elev_gain_m != null && item.elev_gain_m > 0) stats.push(`${Math.round(item.elev_gain_m)} m D+`);
  const initial = (item.owner.display_name || item.owner.username).slice(0, 1).toUpperCase();

  return (
    <article className="ui-card overflow-hidden">
      <div className="flex items-center gap-2.5 px-3.5 pt-3">
        {item.owner.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.owner.avatar_url} alt="" className="h-9 w-9 rounded-full object-cover" />
        ) : (
          <span className="grid h-9 w-9 place-items-center rounded-full bg-[color:var(--hmr-elev)] text-[13px] font-semibold" aria-hidden>
            {initial}
          </span>
        )}
        <div className="min-w-0 flex-1 leading-tight">
          <Link href={`/v2/u/${encodeURIComponent(item.owner.username)}`} className="-my-2 block truncate py-2 text-[13px] font-semibold hover:underline active:underline">
            {item.owner.display_name} <V2CertBadge username={item.owner.username} />
          </Link>
          <p className="truncate text-[12px] text-[color:var(--hmr-muted)]">
            {item.kind_label}
            {isUserRouteActivity(item.sport) ? ` · ${activityLabel(item.sport)}` : ""} · {timeAgoIt(item.at)}
          </p>
        </div>
      </div>

      <Link href={item.href} className="mt-2 block px-3.5">
        <h2 className="break-words text-[16px] font-bold leading-snug tracking-tight">{item.title}</h2>
        {stats.length ? <p className="mt-0.5 text-[12.5px] font-medium tabular-nums" style={{ color: sportColor }}>{stats.join(" · ")}</p> : null}
        {item.subtitle ? <p className="mt-1 line-clamp-3 text-[13px] text-[color:var(--hmr-muted)]">{item.subtitle}</p> : null}
      </Link>

      {item.cover_url ? (
        <Link href={item.href} className="mt-2.5 block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.cover_url} alt="" loading="lazy" className="aspect-[16/9] w-full bg-[color:var(--hmr-elev)] object-cover" />
        </Link>
      ) : item.preview ? (
        <Link href={item.href} className="mt-2.5 block bg-[color:var(--hmr-elev)] p-3" aria-label={`Apri ${item.title}`}>
          <div className="mx-auto h-36 w-36">
            <RoutePreview points={item.preview} color={sportColor} />
          </div>
        </Link>
      ) : null}

      <div className="px-3.5 pb-3 pt-2.5">
        <V2KudosBar
          itemType={item.type}
          itemId={item.id}
          initial={{ kudos: item.kudos, comments_count: item.comments_count, comments_latest: item.comments_latest }}
        />
      </div>
    </article>
  );
}

function Skeleton() {
  return (
    <div className="ui-card animate-pulse space-y-3 p-3.5" aria-hidden>
      <div className="flex items-center gap-2.5">
        <span className="h-9 w-9 rounded-full bg-[color:var(--hmr-elev)]" />
        <span className="space-y-1.5">
          <span className="block h-3 w-28 rounded bg-[color:var(--hmr-elev)]" />
          <span className="block h-2.5 w-40 rounded bg-[color:var(--hmr-elev)]" />
        </span>
      </div>
      <span className="block h-4 w-3/4 rounded bg-[color:var(--hmr-elev)]" />
      <span className="block h-32 w-full rounded bg-[color:var(--hmr-elev)]" />
    </div>
  );
}

function Suggestions() {
  const [people, setPeople] = useState<SuggestedPerson[] | null>(null);
  const [followed, setFollowed] = useState<Set<string>>(new Set());
  useEffect(() => {
    let alive = true;
    void fetchJson<{ people: SuggestedPerson[] }>("/api/v2/feed/suggestions")
      .then((d) => alive && setPeople(d.people))
      .catch(() => alive && setPeople([]));
    return () => {
      alive = false;
    };
  }, []);
  const follow = async (u: string) => {
    setFollowed((s) => new Set(s).add(u));
    try {
      await fetchJson(`/api/v2/follow/${encodeURIComponent(u)}`, { method: "POST" });
    } catch {
      setFollowed((s) => {
        const n = new Set(s);
        n.delete(u);
        return n;
      });
    }
  };
  if (!people?.length) return null;
  return (
    <section className="ui-card p-3.5" aria-label="Persone da seguire">
      <h2 className="text-[14px] font-semibold">Persone da seguire</h2>
      <p className="mt-0.5 text-[12px] text-[color:var(--hmr-muted)]">Attive di recente con uscite e punti pubblici.</p>
      <ul className="mt-2 divide-y divide-[color:var(--hmr-border)]">
        {people.map((p) => (
          <li key={p.username} className="flex items-center gap-2.5 py-2">
            <Link href={`/v2/u/${encodeURIComponent(p.username)}`} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5">
              {p.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.avatar_url} alt="" className="h-9 w-9 rounded-full object-cover" />
              ) : (
                <span className="grid h-9 w-9 place-items-center rounded-full bg-[color:var(--hmr-elev)] text-[13px] font-semibold" aria-hidden>
                  {(p.display_name || p.username).slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[13px] font-semibold">{p.display_name}</span>
                <span className="block truncate text-[12px] text-[color:var(--hmr-muted)]">
                  {p.activity_count} attività · {timeAgoIt(p.last_at)}
                </span>
              </span>
            </Link>
            <button
              type="button"
              disabled={followed.has(p.username)}
              onClick={() => void follow(p.username)}
              className={`ui-btn ui-btn-sm min-h-[44px] ${followed.has(p.username) ? "" : "ui-btn-primary"}`}
            >
              {followed.has(p.username) ? "Segui già" : "Segui"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Feed delle attività: gite fatte, punti consigliati di te, di chi segui e dei tuoi gruppi. */
export default function V2Feed() {
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [sport, setSport] = useState("");
  const [items, setItems] = useState<FeedItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const reqId = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (after: string | null) => {
      const id = ++reqId.current;
      setLoading(true);
      setErr(null);
      try {
        const q = new URLSearchParams({ filter });
        if (sport) q.set("sport", sport);
        if (after) q.set("cursor", after);
        const d = await fetchJson<FeedPage>(`/api/v2/feed?${q}`);
        if (id !== reqId.current) return;
        setItems((prev) => (after ? [...prev, ...d.items.filter((n) => !prev.some((p) => p.key === n.key))] : d.items));
        setCursor(d.next_cursor);
      } catch (e) {
        if (id === reqId.current) setErr(e instanceof Error ? e.message : String(e));
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [filter, sport],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  // Caricamento progressivo: quando il fondo entra in vista.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !cursor || loading) return;
    const io = new IntersectionObserver(
      (e) => {
        if (e[0]?.isIntersecting) void load(cursor);
      },
      { root: scroller.current, rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [cursor, loading, load]);

  return (
    <div ref={scroller} className="h-full overflow-y-auto overscroll-contain">
      <div className="mx-auto w-full max-w-[620px] px-4 py-5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-[20px] font-bold tracking-tight">Attività</h1>
            <p className="mt-0.5 text-[12.5px] text-[color:var(--hmr-muted)]">Le uscite di chi segui e dei tuoi gruppi.</p>
          </div>
          <button type="button" onClick={() => void load(null)} disabled={loading} className="ui-btn ui-btn-sm min-h-[44px]" aria-label="Aggiorna il feed">
            Aggiorna
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border border-[color:var(--hmr-border)]" role="group" aria-label="Chi mostrare">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`min-h-[44px] px-3 text-[12.5px] font-medium ${
                  filter === f.id
                    ? "bg-[color:var(--hmr-accent)] text-[color:var(--hmr-accent-ink)]"
                    : "text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-text)]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <select
            value={sport}
            onChange={(e) => setSport(e.target.value)}
            aria-label="Sport"
            className="min-h-[44px] min-w-0 max-w-full rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] px-2.5 text-[16px] sm:text-[12.5px]"
          >
            <option value="">Tutti gli sport</option>
            {USER_ROUTE_ACTIVITIES.map((a) => (
              <option key={a} value={a}>
                {activityLabel(a)}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-4 space-y-4">
          {items.map((it) => (
            <FeedCard key={it.key} item={it} />
          ))}
          {!loading && !items.length && !err ? (
            <>
              <p className="ui-card p-4 text-[13px] text-[color:var(--hmr-muted)]">{EMPTY[filter]}</p>
              {filter !== "me" ? <Suggestions /> : null}
            </>
          ) : null}
          {err ? (
            <p className="text-[13px] text-[color:var(--hmr-danger)]">
              {err}{" "}
              <button type="button" className="inline-flex min-h-[44px] items-center underline" onClick={() => void load(null)}>
                Riprova
              </button>
            </p>
          ) : null}
          {loading && !items.length ? (
            <>
              <Skeleton />
              <Skeleton />
            </>
          ) : null}
          {loading && items.length ? <p className="text-center text-[12.5px] text-[color:var(--hmr-muted)]">Carico…</p> : null}
          {!loading && cursor ? (
            <>
              <div ref={sentinel} aria-hidden className="h-px" />
              <button type="button" className="ui-btn mx-auto flex min-h-[44px]" onClick={() => void load(cursor)}>
                Carica altri
              </button>
            </>
          ) : null}
          {!loading && !cursor && items.length > 3 && filter !== "me" ? <Suggestions /> : null}
        </div>
      </div>
    </div>
  );
}
