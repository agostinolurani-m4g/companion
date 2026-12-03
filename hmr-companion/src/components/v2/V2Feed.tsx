"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import V2KudosBar from "@/components/v2/V2KudosBar";
import { fetchJson } from "@/lib/fetch-json";
import { timeAgoIt } from "@/lib/feed/pure";
import type { FeedFilter, FeedItem, FeedPage } from "@/lib/feed/types";
import { activityLabel, isUserRouteActivity, SPORTS, USER_ROUTE_ACTIVITIES } from "@/lib/sports";

const FILTERS: { id: FeedFilter; label: string }[] = [
  { id: "all", label: "Tutti" },
  { id: "following", label: "Seguiti" },
  { id: "me", label: "Io" },
];

const EMPTY: Record<FeedFilter, string> = {
  all: "Ancora niente da vedere. Quando tu, chi segui o i tuoi gruppi completate una gita con resoconto, aggiungete punti consigliati o record sui segmenti, li trovi qui.",
  following: "Nessuna novità da chi segui. Cerca altre persone dai gruppi o dai profili e seguile.",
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
          <Link href={`/v2/u/${encodeURIComponent(item.owner.username)}`} className="text-[13px] font-semibold hover:underline">
            {item.owner.display_name}
          </Link>
          <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
            {item.kind_label}
            {isUserRouteActivity(item.sport) ? ` · ${activityLabel(item.sport)}` : ""} · {timeAgoIt(item.at)}
          </p>
        </div>
      </div>

      <Link href={item.href} className="mt-2 block px-3.5">
        <h2 className="text-[16px] font-bold leading-snug tracking-tight">{item.title}</h2>
        {stats.length ? <p className="mt-0.5 text-[12.5px] font-medium" style={{ color: sportColor }}>{stats.join(" · ")}</p> : null}
        {item.subtitle ? <p className="mt-1 line-clamp-3 text-[13px] text-[color:var(--hmr-muted)]">{item.subtitle}</p> : null}
      </Link>

      {item.cover_url ? (
        <Link href={item.href} className="mt-2.5 block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.cover_url} alt="" loading="lazy" className="h-48 w-full object-cover" />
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

/** Feed delle attività: gite fatte, punti consigliati e record sui segmenti di te, di chi segui e dei tuoi gruppi. */
export default function V2Feed() {
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [sport, setSport] = useState("");
  const [items, setItems] = useState<FeedItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const reqId = useRef(0);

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

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[620px] px-4 py-5">
        <h1 className="text-[20px] font-bold tracking-tight">Attività</h1>
        <p className="mt-0.5 text-[12.5px] text-[color:var(--hmr-muted)]">Le uscite di chi segui e dei tuoi gruppi.</p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border border-[color:var(--hmr-border)]" role="group" aria-label="Chi mostrare">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`px-3 py-1.5 text-[12.5px] font-medium ${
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
            className="rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] px-2.5 py-1.5 text-[12.5px]"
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
            <p className="ui-card p-4 text-[13px] text-[color:var(--hmr-muted)]">{EMPTY[filter]}</p>
          ) : null}
          {err ? <p className="text-[13px] text-[color:var(--hmr-danger)]">{err}</p> : null}
          {loading ? <p className="text-center text-[12.5px] text-[color:var(--hmr-muted)]">Carico…</p> : null}
          {!loading && cursor ? (
            <button type="button" className="ui-btn mx-auto flex" onClick={() => void load(cursor)}>
              Carica altri
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
