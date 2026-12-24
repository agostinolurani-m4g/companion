"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { PoiKindMeta } from "@/lib/categories";
import { matchSearchKinds } from "@/lib/categories";
import type { PlaceSearchKind } from "@/lib/geocoding";
import {
  dedupePlaces,
  distanceKm,
  formatDistance,
  loadRecentPlaces,
  parseCoordinates,
  placeDetail,
  placeTitle,
  saveRecentPlace,
  type LatLng,
} from "@/lib/place-search";
import Icon from "@/components/v2/ui/Icon";

export type PlaceSearchResult = {
  lat: number;
  lng: number;
  display_name: string;
  type: string | null;
  category: string | null;
};

type Props = {
  onSelect: (place: PlaceSearchResult, kind: PlaceSearchKind) => void;
  /** Senza questa callback le categorie ("rifugi nella mappa") non vengono proposte. */
  onCategorySearch?: (kind: PoiKindMeta) => void;
  /** Centro della mappa: orienta i risultati verso la zona inquadrata e mostra la distanza. */
  mapCenter?: LatLng;
  /** Alternativa a `mapCenter` quando il centro non è nello stato React (letto al momento della ricerca). */
  getMapCenter?: () => LatLng | undefined;
  viewportReady?: boolean;
  poiBusy?: boolean;
  onClear?: () => void;
  placeholder?: string;
  /** Stile "flottante" sopra la mappa: fondo pieno e ombra. */
  floating?: boolean;
};

const LOCAL_DEBOUNCE_MS = 110;
const REMOTE_DEBOUNCE_MS = 300;
const MAX_RESULTS = 10;

/* Cache di sessione: riscrivere o cancellare una lettera non rifà la richiesta. */
const localCache = new Map<string, PlaceSearchResult[]>();
const remoteCache = new Map<string, PlaceSearchResult[]>();

type LocalRow = { id: string; name: string; kindLabel: string; lat: number; lng: number };

async function fetchLocal(q: string, signal: AbortSignal): Promise<PlaceSearchResult[]> {
  const res = await fetch(`/api/v2/features/search?q=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: LocalRow[] };
  return (data.results ?? []).map((r) => ({
    lat: r.lat,
    lng: r.lng,
    display_name: `${r.name} · ${r.kindLabel}`,
    type: "outdoor",
    category: r.id,
  }));
}

async function fetchRemote(q: string, center: LatLng | undefined, signal: AbortSignal): Promise<PlaceSearchResult[]> {
  const params = new URLSearchParams({ q, kind: "all" });
  if (center) {
    params.set("lat", center.lat.toFixed(2));
    params.set("lng", center.lng.toFixed(2));
  }
  const res = await fetch(`/api/v2/places/search?${params.toString()}`, { signal });
  const data = (await res.json()) as { error?: string; results?: PlaceSearchResult[] };
  if (!res.ok) throw new Error(data.error ?? "Ricerca fallita");
  return data.results ?? [];
}

export default function V2PlaceSearch({
  onSelect,
  onCategorySearch,
  mapCenter,
  getMapCenter,
  viewportReady = true,
  poiBusy = false,
  onClear,
  placeholder,
  floating = false,
}: Props) {
  const [query, setQuery] = useState("");
  const [local, setLocal] = useState<PlaceSearchResult[]>([]);
  const [remote, setRemote] = useState<PlaceSearchResult[]>([]);
  const [recent, setRecent] = useState<PlaceSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  /* Il centro mappa cambia a ogni spostamento: letto al momento della ricerca, non la rilancia. */
  const readCenter = useEffectEvent(() => getMapCenter?.() ?? mapCenter);
  /* Centro usato per le distanze in elenco: aggiornato quando si apre o si scrive. */
  const [center, setCenter] = useState<LatLng | undefined>(undefined);

  const q = query.trim();
  const coords = useMemo(() => parseCoordinates(q), [q]);
  const categoryMatches = useMemo(() => (onCategorySearch && !coords ? matchSearchKinds(q) : []), [q, coords, onCategorySearch]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    /* "/" porta il cursore nella ricerca (se non si sta già scrivendo altrove). */
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  /* Ricerca: archivio locale (rapido) e geocoder in parallelo, ognuno mostra i suoi risultati appena arrivano. */
  useEffect(() => {
    setErr(null);
    setSearched(false);
    if (q.length < 2 || coords) {
      setLocal([]);
      setRemote([]);
      return;
    }
    const key = q.toLowerCase();
    const ctrl = new AbortController();
    const timers: ReturnType<typeof setTimeout>[] = [];
    const run = (
      cache: Map<string, PlaceSearchResult[]>,
      cacheKey: string,
      delay: number,
      load: () => Promise<PlaceSearchResult[]>,
      apply: (rows: PlaceSearchResult[]) => void,
      last: boolean,
    ) => {
      const hit = cache.get(cacheKey);
      if (hit) {
        apply(hit);
        if (last) setSearched(true);
        return;
      }
      timers.push(
        setTimeout(() => {
          setPending((n) => n + 1);
          load()
            .then((rows) => {
              cache.set(cacheKey, rows);
              if (!ctrl.signal.aborted) apply(rows);
            })
            .catch((e: unknown) => {
              if (ctrl.signal.aborted) return;
              apply([]);
              if (last) setErr(e instanceof Error ? e.message : String(e));
            })
            .finally(() => {
              setPending((n) => n - 1);
              if (last && !ctrl.signal.aborted) setSearched(true);
            });
        }, delay),
      );
    };
    const c = readCenter();
    const area = c ? `${c.lat.toFixed(0)},${c.lng.toFixed(0)}` : "";
    run(localCache, key, LOCAL_DEBOUNCE_MS, () => fetchLocal(q, ctrl.signal), setLocal, false);
    run(remoteCache, `${key}|${area}`, REMOTE_DEBOUNCE_MS, () => fetchRemote(q, c, ctrl.signal), setRemote, true);
    return () => {
      ctrl.abort();
      timers.forEach(clearTimeout);
    };
  }, [q, coords]);

  const results = useMemo<PlaceSearchResult[]>(() => {
    if (coords) {
      return [{ ...coords, display_name: `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`, type: "coordinates", category: null }];
    }
    if (q.length < 2) return [];
    return dedupePlaces([...local, ...remote]).slice(0, MAX_RESULTS);
  }, [coords, q, local, remote]);

  const showRecent = open && q.length === 0 && recent.length > 0;
  const places = showRecent ? recent : results;
  const cats = showRecent ? [] : categoryMatches;
  const busy = pending > 0;
  const empty = open && q.length >= 2 && !coords && searched && !busy && results.length === 0 && cats.length === 0;
  const hasDropdown = open && (cats.length > 0 || places.length > 0);
  const showEmpty = empty && !err;

  /* Nel foglio inferiore (mobile) il foglio taglia l'elenco e la tastiera copre lo spazio sotto il campo:
     l'elenco si apre verso l'alto, in posizione fissa, ancorato al campo. */
  const [flyStyle, setFlyStyle] = useState<React.CSSProperties | null>(null);
  useEffect(() => {
    if (floating || !(hasDropdown || showEmpty)) {
      setFlyStyle(null);
      return;
    }
    const place = () => {
      const el = wrapRef.current;
      if (!el || window.innerWidth >= 1024) {
        setFlyStyle(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const bottom = Math.max(0, vh - rect.top + 6);
      setFlyStyle({
        position: "fixed",
        left: rect.left,
        right: window.innerWidth - rect.right,
        top: "auto",
        bottom,
        marginTop: 0,
        maxHeight: Math.max(120, Math.min(352, rect.top - 56)),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [floating, hasDropdown, showEmpty, query]);
  const total = cats.length + places.length;

  const pickPlace = (place: PlaceSearchResult) => {
    saveRecentPlace(place);
    onSelect(place, "all");
    setOpen(false);
    setQuery(placeTitle(place));
    inputRef.current?.blur();
  };

  const pickCategory = (kind: PoiKindMeta) => {
    onCategorySearch?.(kind);
    setOpen(false);
    setQuery(kind.label);
  };

  const clear = () => {
    setQuery("");
    setLocal([]);
    setRemote([]);
    setActiveIdx(-1);
    onClear?.();
    inputRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (!hasDropdown) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % total);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (i <= 0 ? total - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const i = activeIdx >= 0 ? activeIdx : 0;
      if (i < cats.length) {
        if (viewportReady && !poiBusy) pickCategory(cats[i]);
      } else if (places[i - cats.length]) pickPlace(places[i - cats.length]);
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <Icon
          name="search"
          size={18}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color:var(--hmr-faint)]"
        />
        <input
          ref={inputRef}
          type="search"
          inputMode="search"
          enterKeyHint="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCenter(getMapCenter?.() ?? mapCenter);
            setOpen(true);
            setActiveIdx(-1);
          }}
          onFocus={() => {
            setRecent(loadRecentPlaces());
            setCenter(getMapCenter?.() ?? mapCenter);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder ?? (onCategorySearch ? "Cerca luogo, rifugio, vetta, categoria…" : "Cerca luogo, rifugio, vetta…")}
          aria-label="Cerca un luogo"
          role="combobox"
          aria-expanded={hasDropdown}
          aria-controls="v2-place-search-list"
          aria-autocomplete="list"
          className={`ui-input !min-h-[44px] !rounded-xl !pl-10 !pr-10 [&::-webkit-search-cancel-button]:hidden ${
            floating ? "!border-[color:var(--hmr-border)] !bg-[color:var(--hmr-surface)] shadow-[var(--hmr-shadow)]" : ""
          }`}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
        {busy || poiBusy ? (
          <span className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin rounded-full border-2 border-[color:var(--hmr-accent)]/25 border-t-[color:var(--hmr-accent)]" />
        ) : query ? (
          <button
            type="button"
            onClick={clear}
            className="absolute right-0.5 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full text-[color:var(--hmr-faint)] hover:text-[color:var(--hmr-text)]"
            aria-label="Cancella ricerca"
          >
            <Icon name="x" size={16} />
          </button>
        ) : null}
      </div>
      {err && results.length === 0 ? (
        <p className={`mt-1 text-[11px] text-[color:var(--hmr-danger)] ${floating ? "ui-glass rounded-lg px-2.5 py-1.5" : ""}`}>{err}</p>
      ) : null}
      {!viewportReady && q.length >= 2 && cats.length > 0 ? (
        <p className="mt-1 text-[11px] text-[color:var(--hmr-muted)]">
          Attendi il caricamento della mappa per cercare categorie nell&apos;area visibile.
        </p>
      ) : null}
      {showEmpty ? (
        <div style={flyStyle ?? undefined} className="absolute left-0 right-0 z-40 mt-1.5 rounded-xl border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-surface)] px-3 py-2.5 text-[12.5px] text-[color:var(--hmr-muted)] shadow-[var(--hmr-shadow)]">
          Nessun risultato per «{q}». Prova un altro nome o incolla le coordinate (es. 46.32, 9.40).
        </div>
      ) : null}
      {hasDropdown ? (
        <div
          id="v2-place-search-list"
          role="listbox"
          style={flyStyle ?? undefined}
          className="ui-scroll absolute left-0 right-0 z-40 mt-1.5 max-h-[min(22rem,50dvh)] overflow-y-auto overscroll-contain rounded-xl border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-surface)] py-1 shadow-[var(--hmr-shadow)]"
        >
          {cats.length > 0 ? (
            <div>
              <p className="ui-eyebrow px-3 pb-1 pt-1.5">Categorie nell&apos;area visibile</p>
              <ul>
                {cats.map((k, idx) => (
                  <li key={k.id} role="option" aria-selected={activeIdx === idx}>
                    <button
                      type="button"
                      disabled={!viewportReady || poiBusy}
                      onClick={() => pickCategory(k)}
                      onMouseEnter={() => setActiveIdx(idx)}
                      className={`flex min-h-[44px] w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] disabled:opacity-50 ${
                        activeIdx === idx ? "bg-[color:var(--hmr-elev)]" : ""
                      }`}
                    >
                      <span
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-full"
                        style={{ background: `${k.color}26`, color: k.color }}
                      >
                        <Icon name="search" size={14} strokeWidth={2.2} />
                      </span>
                      <span className="font-semibold">{k.label}</span>
                      <span className="text-[color:var(--hmr-faint)]">nella mappa</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {places.length > 0 ? (
            <div>
              <p className="ui-eyebrow px-3 pb-1 pt-1.5">{showRecent ? "Ricerche recenti" : coords ? "Coordinate" : "Luoghi"}</p>
              <ul>
                {places.map((r, i) => {
                  const idx = cats.length + i;
                  const outdoor = r.type === "outdoor";
                  const dist = center && r.type !== "coordinates" ? formatDistance(distanceKm(center, r)) : null;
                  return (
                    <li key={`${r.lat}-${r.lng}-${i}`} role="option" aria-selected={activeIdx === idx}>
                      <button
                        type="button"
                        onClick={() => pickPlace(r)}
                        onMouseEnter={() => setActiveIdx(idx)}
                        className={`flex min-h-[44px] w-full items-center gap-2.5 px-3 py-2 text-left ${
                          activeIdx === idx ? "bg-[color:var(--hmr-elev)]" : ""
                        }`}
                      >
                        <span
                          className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${
                            outdoor
                              ? "bg-[color:var(--hmr-accent-dim)] text-[color:var(--hmr-accent)]"
                              : "bg-[color:var(--hmr-elev)] text-[color:var(--hmr-muted)]"
                          }`}
                        >
                          <Icon name={showRecent ? "clock" : outdoor ? "mountain" : "pin"} size={15} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold">{placeTitle(r)}</span>
                          <span className="block truncate text-[11.5px] text-[color:var(--hmr-muted)]">{placeDetail(r)}</span>
                        </span>
                        {dist ? <span className="shrink-0 text-[11px] tabular-nums text-[color:var(--hmr-faint)]">{dist}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
