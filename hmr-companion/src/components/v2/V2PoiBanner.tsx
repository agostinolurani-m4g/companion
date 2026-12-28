"use client";

import { useEffect, useMemo, useState } from "react";
import type { V2SearchPoi } from "@/app/api/v2/pois/search/route";
import type { V2MapPlacePick } from "@/components/v2/map/types";
import type { PoiCategory } from "@/lib/db";
import { resolvePoiKind } from "@/lib/categories";
import { googleMapsNameNearUrl, googleMapsPointUrl } from "@/lib/gmaps-url";
import { demElevations } from "@/lib/dem-sample";
import type { ReversePlace } from "@/lib/geocoding";
import { SPORTS, type UserRouteActivity } from "@/lib/sports";

/** Qualsiasi cosa cliccabile sulla mappa di cui mostrare info: POI di ricerca o etichetta della mappa base. */
export type PoiBannerTarget = {
  id: string;
  name: string | null;
  lat: number;
  lng: number;
  kindLabel: string;
  kindColor: string;
  /** Riga secondaria (es. sub_kind OSM). */
  subtitle?: string | null;
  category?: PoiCategory | null;
  sub_kind: string;
  ele?: number | null;
  image?: string | null;
  description?: string | null;
  phone?: string | null;
  website?: string | null;
  opening_hours?: string | null;
  wikidata?: string | null;
  wikipedia?: string | null;
  /** Raggio (m) per le foto georeferenziate: largo per vette e paesi. */
  photoRadiusM?: number;
  /** Punto qualunque della mappa: nome e quota si cercano all'apertura. */
  lookup?: boolean;
  /** Comune del punto (solo con `lookup`): ripiego per testo e foto. */
  areaName?: string | null;
};

/** Punto toccato dove la mappa non ha un'etichetta. */
export function targetFromMapPoint(p: { lng: number; lat: number }): PoiBannerTarget {
  return {
    id: `pt:${p.lat.toFixed(4)},${p.lng.toFixed(4)}`,
    name: null,
    lat: p.lat,
    lng: p.lng,
    kindLabel: "Punto sulla mappa",
    kindColor: "#64748b",
    category: null,
    sub_kind: "punto sulla mappa",
    photoRadiusM: 800,
    lookup: true,
  };
}

export function targetFromSearchPoi(poi: V2SearchPoi): PoiBannerTarget {
  const meta = resolvePoiKind(poi.category, poi.sub_kind);
  return {
    ...poi,
    kindLabel: meta.label,
    kindColor: meta.color,
    subtitle: poi.sub_kind,
    photoRadiusM: 250,
  };
}

const PLACE_COLOR: Record<string, string> = {
  Vetta: "#8b5e3c",
  "Passo / colle": "#8b5e3c",
  Cresta: "#8b5e3c",
  Vulcano: "#8b5e3c",
  Lago: "#3b82c4",
  Fiume: "#3b82c4",
  Torrente: "#3b82c4",
  Acque: "#3b82c4",
  Rifugio: "#c2410c",
  Bivacco: "#c2410c",
  "Parco / area protetta": "#3f8f5a",
};

export function targetFromMapPlace(place: V2MapPlacePick): PoiBannerTarget {
  const big = ["Vetta", "Città", "Lago", "Parco / area protetta", "Vulcano", "Cresta"].includes(place.kindLabel);
  return {
    id: place.id,
    name: place.name,
    lat: place.lat,
    lng: place.lng,
    kindLabel: place.kindLabel,
    kindColor: PLACE_COLOR[place.kindLabel] ?? "#64748b",
    category: null,
    sub_kind: place.kindLabel.toLowerCase(),
    ele: place.ele ?? null,
    wikidata: place.wikidata ?? null,
    photoRadiusM: big ? 3000 : 1200,
  };
}

type Props = {
  target: PoiBannerTarget;
  /** Sport attivo: orienta il riassunto e la ricerca. */
  sport?: UserRouteActivity | null;
  onClose: () => void;
  onInsertInRoute?: () => void;
  onSetDestination?: () => void;
  /** Aggiunge il luogo come sosta della gita (non modifica la traccia). */
  onAddToOuting?: () => void;
  /** Azioni rapide per la gita: pernotto o ristoro senza modificare la traccia. */
  onSleepHere?: () => void;
  onEatHere?: () => void;
  /** Testo del pulsante destinazione (es. "Parti da qui" senza tappe). */
  destinationLabel?: string;
};

type DetailsState = {
  photos: string[];
  extract: string | null;
  wiki_url: string | null;
  photosNearby?: boolean;
  extractAbout?: string | null;
};

type SummaryState = {
  text_it: string;
  source: "template" | "llm";
};

function googleSearchUrl(q: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}

export default function V2PoiBanner({
  target: rawTarget,
  sport,
  onClose,
  onInsertInRoute,
  onSetDestination,
  onAddToOuting,
  onSleepHere,
  onEatHere,
  destinationLabel = "Imposta destinazione",
}: Props) {
  const [details, setDetails] = useState<DetailsState | null>(null);
  const [summary, setSummary] = useState<SummaryState | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState<string | null>(null);

  const [place, setPlace] = useState<{ id: string; value: ReversePlace | null } | null>(null);
  const [pointEle, setPointEle] = useState<{ id: string; ele: number | null } | null>(null);

  // Punto senza etichetta: prima il nome, poi (con quello) foto e testo.
  useEffect(() => {
    if (!rawTarget.lookup) return;
    const ac = new AbortController();
    void fetch(`/api/v2/places/reverse?lat=${rawTarget.lat.toFixed(5)}&lng=${rawTarget.lng.toFixed(5)}`, { signal: ac.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as { place: ReversePlace | null }).place : null))
      .catch(() => null)
      .then((value) => {
        if (!ac.signal.aborted) setPlace({ id: rawTarget.id, value });
      });
    void demElevations([[rawTarget.lng, rawTarget.lat]])
      .catch(() => null)
      .then((z) => {
        if (!ac.signal.aborted) setPointEle({ id: rawTarget.id, ele: z?.[0] ?? null });
      });
    return () => ac.abort();
  }, [rawTarget]);

  const placeReady = !rawTarget.lookup || place?.id === rawTarget.id;
  const target = useMemo<PoiBannerTarget>(() => {
    const p = rawTarget.lookup && place?.id === rawTarget.id ? place.value : null;
    if (!p) return rawTarget;
    return {
      ...rawTarget,
      // Per una via o un campo la voce utile è quella del paese.
      name: (p.isRoad ? null : p.name) ?? p.locality,
      areaName: p.locality,
      subtitle: p.isRoad && p.name ? `${p.name} · ${p.area ?? ""}` : p.area,
      kindLabel: !p.isRoad && p.name ? "Luogo" : "Nei pressi di",
    };
  }, [rawTarget, place]);
  const ele = target.ele ?? (pointEle?.id === target.id ? pointEle.ele : null);

  const title = target.name ?? (target.lookup ? "Punto sulla mappa" : target.sub_kind) ?? "Luogo";
  const sportLabel = sport ? SPORTS[sport]?.label ?? null : null;
  // Il link principale va alle coordinate (sempre giuste); la ricerca per nome resta vicino al punto.
  const googleMapsUrl = googleMapsPointUrl(target.lat, target.lng);
  const googleMapsNameUrl = target.name?.trim() ? googleMapsNameNearUrl(target.lat, target.lng, target.name) : null;
  const searchName = target.name ? `${target.name}${target.category ? "" : ` ${target.kindLabel.toLowerCase()}`}` : null;

  useEffect(() => {
    const ac = new AbortController();
    setDetails(null);
    setSummary(null);
    setLoadingDetails(true);
    setLoadingSummary(true);
    setError(null);
    setZoomed(null);

    if (!placeReady) return;

    const poiId = encodeURIComponent(target.id);
    const signal = ac.signal;

    void (async () => {
      let extract: string | null = null;

      try {
        const res = await fetch(`/api/v2/pois/${poiId}/details`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lat: target.lat,
            lng: target.lng,
            name: target.name,
            photoRadiusM: target.photoRadiusM,
            image: target.image ?? null,
            wikidata: target.wikidata ?? null,
            wikipedia: target.wikipedia ?? null,
            ...(target.lookup ? { areaName: target.areaName ?? null } : {}),
          }),
          signal,
        });
        const data = (await res.json()) as DetailsState & { error?: string };
        if (!res.ok) throw new Error(data.error ?? "Dettagli non disponibili");
        if (!signal.aborted) {
          setDetails(data);
          extract = data.extract && data.extractAbout ? `${data.extractAbout}: ${data.extract}` : data.extract;
        }
      } catch (e) {
        if (!signal.aborted) {
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (!signal.aborted) setLoadingDetails(false);
      }

      try {
        const res = await fetch(`/api/v2/pois/${poiId}/summary`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: target.name,
            category: target.category ?? null,
            kind_label: target.kindLabel,
            sub_kind: target.sub_kind,
            ele: target.ele ?? null,
            sport: sportLabel,
            description: target.description ?? null,
            extract,
            opening_hours: target.opening_hours ?? null,
            phone: target.phone ?? null,
            website: target.website ?? null,
            // Un punto qualunque non è un luogo noto: niente testo generato, solo dati trovati.
            useLlm: !target.lookup,
          }),
          signal,
        });
        const data = (await res.json()) as SummaryState & { error?: string };
        if (!res.ok) throw new Error(data.error ?? "Riassunto non disponibile");
        if (!signal.aborted) setSummary(data);
      } catch {
        if (!signal.aborted) {
          setSummary({
            text_it: extract ?? target.description ?? "Nessuna descrizione disponibile.",
            source: "template",
          });
        }
      } finally {
        if (!signal.aborted) setLoadingSummary(false);
      }
    })();

    return () => ac.abort();
  }, [target, placeReady, sportLabel]);

  const photos = useMemo(() => {
    const list: string[] = [];
    const add = (u: string | null | undefined) => {
      if (u && !list.includes(u)) list.push(u);
    };
    add(target.image);
    for (const p of details?.photos ?? []) add(p);
    return list;
  }, [target.image, details?.photos]);

  const descriptionText = details?.extract?.trim() || target.description?.trim() || null;
  // Il riassunto AI di solito riprende l'estratto: mostra l'estratto solo se il riassunto non è AI.
  const showExtract = descriptionText && summary?.source !== "llm";

  const linkCls =
    "inline-flex min-h-[40px] items-center gap-1 rounded-md border border-[color:var(--hmr-border)] px-2.5 py-1 text-[12px] text-[color:var(--hmr-accent)] hover:bg-[color:var(--hmr-elev)] active:bg-[color:var(--hmr-elev)]";

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center p-2 sm:p-3"
      role="dialog"
      aria-label={`Dettagli ${title}`}
    >
      <div className="pointer-events-auto ui-glass v2-anim-in flex max-h-[min(52dvh,26rem)] w-full max-w-lg flex-col overflow-hidden rounded-lg">
        {zoomed ? (
          <button
            type="button"
            onClick={() => setZoomed(null)}
            className="relative block min-h-[44px] shrink-0 bg-black"
            aria-label="Chiudi foto"
          >
            <img src={zoomed} alt="" className="mx-auto max-h-[45dvh] w-full object-contain" />
            <span className="absolute right-2 top-2 rounded-md bg-black/60 px-2 py-0.5 text-[11px] text-white">
              Chiudi
            </span>
          </button>
        ) : photos.length > 0 ? (
          <div className="relative shrink-0 border-b border-[color:var(--hmr-border)]/60 bg-[color:var(--hmr-elev)]">
            <div className="flex snap-x gap-1.5 overflow-x-auto p-2 pb-1.5">
              {photos.map((url, i) => (
                <button
                  key={`${url}-${i}`}
                  type="button"
                  onClick={() => setZoomed(url)}
                  className="shrink-0 snap-start"
                  aria-label={`Foto ${i + 1}`}
                >
                  <img
                    src={url}
                    alt=""
                    className={`${i === 0 ? "h-24 w-40" : "h-24 w-32"} rounded-lg border border-[color:var(--hmr-border)] object-cover`}
                    loading="lazy"
                    onError={(e) => {
                      (e.currentTarget.parentElement as HTMLElement).style.display = "none";
                    }}
                  />
                </button>
              ))}
            </div>
            {details?.photosNearby ? (
              <p className="px-3 pb-1.5 text-[11px] text-[color:var(--hmr-muted)]">Foto della zona (entro 5 km), non di questo punto</p>
            ) : null}
            {loadingDetails ? (
              <div className="absolute right-3 top-3 rounded-md bg-black/50 px-2 py-0.5 text-[11px] text-white/90">
                Foto…
              </div>
            ) : null}
          </div>
        ) : loadingDetails ? (
          <div className="shrink-0 border-b border-[color:var(--hmr-border)]/60 bg-[color:var(--hmr-elev)] px-3 py-8 text-center text-xs text-[color:var(--hmr-muted)]">
            Cerco foto e informazioni…
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="mb-1 flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: target.kindColor }} />
                <span className="text-[11px] font-medium uppercase tracking-wide text-[color:var(--hmr-muted)]">
                  {target.kindLabel}
                  {ele != null ? ` · ${Math.round(ele)} m` : null}
                </span>
              </div>
              <h3 className="text-base font-semibold leading-snug">{title}</h3>
              <p className="mt-0.5 break-words text-[11px] tabular-nums text-[color:var(--hmr-faint)]">
                {target.subtitle ? `${target.subtitle} · ` : null}
                {target.lat.toFixed(5)}, {target.lng.toFixed(5)}
              </p>
            </div>
            <button type="button" onClick={onClose} className="hmr-btn hmr-tap shrink-0 text-xs" aria-label="Chiudi">
              Chiudi
            </button>
          </div>

          {(target.phone || target.website || target.opening_hours) && (
            <div className="mb-3 flex flex-col gap-1.5 text-xs">
              {target.phone ? (
                <a href={`tel:${target.phone.replace(/\s/g, "")}`} className="text-[color:var(--hmr-accent)] hover:underline">
                  Tel. {target.phone}
                </a>
              ) : null}
              {target.website ? (
                <a
                  href={target.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="truncate text-[color:var(--hmr-accent)] hover:underline"
                >
                  {target.website.replace(/^https?:\/\//i, "")}
                </a>
              ) : null}
              {target.opening_hours ? <p className="text-[color:var(--hmr-muted)]">Orari: {target.opening_hours}</p> : null}
            </div>
          )}

          <section className="mb-3 rounded-lg border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-elev)]/60 p-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--hmr-faint)]">
                {sportLabel ? `In breve · ${sportLabel}` : "In breve"}
              </h4>
              {summary?.source === "llm" ? (
                <span className="rounded border border-[color:var(--hmr-accent-2)]/40 bg-[color:var(--hmr-accent-2)]/15 px-1.5 py-0.5 text-[11px] font-medium text-[color:var(--hmr-accent-2)]">
                  AI
                </span>
              ) : summary ? (
                <span className="text-[11px] text-[color:var(--hmr-faint)]">automatico</span>
              ) : null}
            </div>
            {loadingSummary ? (
              <p className="text-xs text-[color:var(--hmr-muted)]">Preparo il riassunto…</p>
            ) : (
              <p className="text-xs leading-relaxed text-[color:var(--hmr-text)]">
                {summary?.text_it ?? "Nessun riassunto disponibile."}
              </p>
            )}
          </section>

          {showExtract ? (
            <p className="mb-3 text-xs leading-relaxed text-[color:var(--hmr-muted)]">{descriptionText}</p>
          ) : null}

          <div className="mb-3 flex flex-wrap gap-1.5">
            {searchName ? (
              <a href={googleSearchUrl(searchName)} target="_blank" rel="noopener noreferrer" className={linkCls}>
                Cerca su Google
              </a>
            ) : null}
            {target.name && sportLabel ? (
              <a
                href={googleSearchUrl(`${target.name} ${sportLabel.toLowerCase()}`)}
                target="_blank"
                rel="noopener noreferrer"
                className={linkCls}
              >
                Google: {sportLabel.toLowerCase()}
              </a>
            ) : null}
            {target.name ? (
              <a
                href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(searchName ?? target.name)}`}
                target="_blank"
                rel="noopener noreferrer"
                className={linkCls}
              >
                Altre foto
              </a>
            ) : null}
            {details?.wiki_url ? (
              <a href={details.wiki_url} target="_blank" rel="noopener noreferrer" className={linkCls}>
                Wikipedia
              </a>
            ) : null}
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={linkCls}
              title="Apre Google Maps sulle coordinate esatte del punto"
            >
              Google Maps (punto esatto)
            </a>
            {googleMapsNameUrl ? (
              <a
                href={googleMapsNameUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={linkCls}
                title="Cerca il nome in Google Maps restando nei dintorni del punto (scheda, recensioni, orari)"
              >
                Scheda su Maps
              </a>
            ) : null}
          </div>

          {error ? <p className="mb-3 text-xs text-[color:var(--hmr-danger)]">{error}</p> : null}

          {onInsertInRoute || onSetDestination || onAddToOuting || onSleepHere || onEatHere ? (
            // Sempre visibile in fondo al pannello, anche con testo e foto lunghi (prima finiva fuori vista).
            <div className="sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t border-[color:var(--hmr-border)]/60 bg-[color:var(--hmr-surface)] px-4 py-3">
              {onInsertInRoute ? (
                <button
                  type="button"
                  onClick={onInsertInRoute}
                  className="min-h-[44px] rounded-lg bg-[color:var(--hmr-accent)] px-3 py-2 text-xs font-semibold text-[color:var(--hmr-accent-ink)] active:opacity-80"
                >
                  Inserisci nel percorso
                </button>
              ) : null}
              {onSetDestination ? (
                <button
                  type="button"
                  onClick={onSetDestination}
                  className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] px-3 py-2 text-xs active:bg-[color:var(--hmr-elev)]"
                >
                  {destinationLabel}
                </button>
              ) : null}
              {onSleepHere ? (
                <button
                  type="button"
                  onClick={onSleepHere}
                  className="rounded-lg min-h-[44px] border border-[color:var(--hmr-warn)]/60 bg-[color:var(--hmr-warn)]/10 px-3 py-2 text-xs font-medium text-[color:var(--hmr-warn)]"
                >
                  🌙 Dormo qui
                </button>
              ) : null}
              {onEatHere ? (
                <button
                  type="button"
                  onClick={onEatHere}
                  className="rounded-lg min-h-[44px] border border-[color:var(--hmr-safe)]/60 bg-[color:var(--hmr-safe)]/10 px-3 py-2 text-xs font-medium text-[color:var(--hmr-safe)]"
                >
                  🍽 Mangio qui
                </button>
              ) : null}
              {onAddToOuting ? (
                <button
                  type="button"
                  onClick={onAddToOuting}
                  className="min-h-[44px] rounded-lg border border-[color:var(--hmr-accent)]/60 px-3 py-2 text-xs text-[color:var(--hmr-accent)]"
                >
                  + Sosta gita
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
