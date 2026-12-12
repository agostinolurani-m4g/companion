"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import EmptyState from "@/components/v2/ui/EmptyState";
import Icon, { type IconName } from "@/components/v2/ui/Icon";
import {
  SECTIONS,
  exploreHref,
  plannerHref,
  routeHref,
  sectionSports,
  type SectionId,
} from "@/lib/sections";
import { SPORTS, type UserRouteActivity } from "@/lib/sports";

type Props = { sectionId: Exclude<SectionId, "ski"> };

type SavedRoute = {
  id: string;
  name: string;
  activity: UserRouteActivity;
  length_km: number;
  elev_gain_m: number;
};

type SavedOuting = {
  id: string;
  title: string;
  route_name: string | null;
  outing_date: string;
  status: string;
  activity: UserRouteActivity;
};

const SECTION_ICON: Record<Props["sectionId"], IconName> = { bike: "bike", trek: "hike" };

function CardTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="ui-eyebrow mb-2 mt-6">{children}</h2>;
}

export default function V2SectionHome({ sectionId }: Props) {
  const section = SECTIONS[sectionId];
  const sports = useMemo(() => sectionSports(sectionId), [sectionId]);
  const [routes, setRoutes] = useState<SavedRoute[] | null>(null);
  const [outings, setOutings] = useState<SavedOuting[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const sportSet = new Set<string>(sports);
    void (async () => {
      try {
        const [r, o] = await Promise.all([
          fetch("/api/v2/routes?geometry=0", { cache: "no-store" }),
          fetch("/api/v2/outings?scope=mine", { cache: "no-store" }),
        ]);
        if (!r.ok) throw new Error("routes");
        const rj = (await r.json()) as { routes: SavedRoute[] };
        const oj = o.ok ? ((await o.json()) as { outings: SavedOuting[] }) : { outings: [] };
        if (cancelled) return;
        setRoutes(rj.routes.filter((x) => sportSet.has(x.activity)));
        setOutings(oj.outings.filter((x) => sportSet.has(x.activity)));
      } catch {
        if (!cancelled) {
          setLoadErr(true);
          setRoutes([]);
          setOutings([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sports]);

  const firstSport = section.primary[0];

  return (
    <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto p-4 pb-24">
      <header>
        <div className="flex items-center gap-2">
          <span className="text-[color:var(--hmr-muted)]">
            <Icon name={SECTION_ICON[sectionId]} size={24} />
          </span>
          <h1 className="text-xl font-semibold">{section.title}</h1>
        </div>
        <p className="mt-1 text-sm text-[color:var(--hmr-muted)]">{section.subtitle}</p>
      </header>

      <CardTitle>Pianifica</CardTitle>
      <div className="ui-card p-4">
        <p className="text-[12.5px] text-[color:var(--hmr-muted)]">Scegli il tipo di uscita: si apre il pianificatore già impostato.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {section.primary.map((s) => (
            <Link key={s} href={plannerHref(s, { section: sectionId })} className="ui-chip ui-btn-primary min-h-[44px]">
              {SPORTS[s].shortLabel}
            </Link>
          ))}
          {section.secondary.map((s) => (
            <Link key={s} href={plannerHref(s, { section: sectionId })} className="ui-chip min-h-[44px] opacity-80">
              {SPORTS[s].shortLabel}
            </Link>
          ))}
        </div>
      </div>

      <CardTitle>Su più giorni</CardTitle>
      <div className="ui-card p-4">
        <p className="text-sm">
          Nel pianificatore disegni il percorso e le tappe: dove dormire, quanto fare ogni giorno e il meteo di ogni tappa.
        </p>
        <Link href={plannerHref(firstSport, { section: sectionId, multiday: true })} className="ui-btn mt-3 min-h-[44px]">
          Pianifica su più giorni
        </Link>
      </div>

      <CardTitle>I tuoi percorsi</CardTitle>
      <div className="ui-card">
        {routes === null ? (
          <p className="p-4 text-sm text-[color:var(--hmr-muted)]">Caricamento…</p>
        ) : routes.length === 0 ? (
          <EmptyState
            icon="route"
            title={loadErr ? "Non riesco a caricare i percorsi" : "Nessun percorso salvato"}
            text={loadErr ? "Riprova tra poco." : "Disegna un percorso e salvalo: lo ritrovi qui."}
            ctaLabel="Pianifica un percorso"
            href={plannerHref(firstSport, { section: sectionId })}
          />
        ) : (
          <ul className="divide-y divide-[color:var(--hmr-border)]">
            {routes.map((r) => (
              <li key={r.id}>
                <Link href={routeHref(r.id)} className="flex min-h-[52px] items-center justify-between gap-3 px-4 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{r.name}</span>
                    <span className="block text-[12px] text-[color:var(--hmr-muted)]">
                      {SPORTS[r.activity].shortLabel} · {r.length_km.toFixed(0)} km · +{Math.round(r.elev_gain_m)} m
                    </span>
                  </span>
                  <Icon name="route" size={18} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {outings && outings.length > 0 ? (
        <>
          <CardTitle>Le tue gite</CardTitle>
          <ul className="ui-card divide-y divide-[color:var(--hmr-border)]">
            {outings.slice(0, 8).map((o) => (
              <li key={o.id}>
                <Link href={`/v2/gite/${encodeURIComponent(o.id)}`} className="flex min-h-[52px] items-center justify-between gap-3 px-4 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{o.title || o.route_name || "Gita"}</span>
                    <span className="block text-[12px] text-[color:var(--hmr-muted)]">
                      {o.outing_date} · {o.status === "planned" ? "in programma" : "fatta"}
                    </span>
                  </span>
                  <Icon name="flag" size={18} />
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {sectionId === "bike" ? (
        <>
          <CardTitle>Acqua e rifornimenti</CardTitle>
          <div className="ui-card p-4">
            <p className="text-sm">
              Nella scheda Gita del pianificatore vedi dove trovi acqua e cibo, cosa sarà aperto quando arrivi, i tratti scoperti
              (anche di notte o di domenica) e da dove abbandonare ogni tappa.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={plannerHref(firstSport, { section: sectionId, multiday: true })} className="ui-btn ui-btn-primary min-h-[44px]">
                Pianifica i rifornimenti
              </Link>
              <Link
                href={exploreHref(firstSport, { poi: ["drinking_water", "shop_supermarket", "bicycle_repair"] })}
                className="ui-btn min-h-[44px]"
              >
                Acqua e officine sulla mappa
              </Link>
            </div>
          </div>

          <CardTitle>Gara o evento</CardTitle>
          <div className="ui-card p-4">
            <p className="text-sm">
              Carichi la traccia della gara e hai &quot;qui e ora&quot;, rifornimenti, checkpoint e orari stimati mentre pedali.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href="/" className="ui-btn min-h-[44px]">
                Tracce e carica GPX
              </Link>
              <Link href="/race" className="ui-btn min-h-[44px]">
                Hellenic Mountain Race
              </Link>
            </div>
          </div>
        </>
      ) : (
        <>
          <CardTitle>Rifugi e bivacchi</CardTitle>
          <div className="ui-card p-4">
            <p className="text-sm">
              Nella scheda Gita del pianificatore trovi i rifugi vicino a fine tappa con l&apos;apertura stagionale, l&apos;acqua
              lungo il cammino e da dove scendere a valle in ogni tappa.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={plannerHref(firstSport, { section: sectionId, multiday: true })} className="ui-btn ui-btn-primary min-h-[44px]">
                Pianifica la traversata
              </Link>
              <Link href={exploreHref("hike", { poi: ["alpine_hut", "wilderness_hut"] })} className="ui-btn min-h-[44px]">
                Rifugi e bivacchi sulla mappa
              </Link>
            </div>
          </div>
        </>
      )}

      <CardTitle>In viaggio</CardTitle>
      <div className="ui-card p-4">
        <p className="text-sm">Ospedale, farmacia, acqua, riparo e stazione più vicini a te, quando ti servono. Funziona anche senza accesso.</p>
        <Link href="/v2/aiuto" className="ui-btn mt-3 min-h-[44px]">
          <Icon name="shield" size={18} /> Aiuto qui
        </Link>
      </div>

      <CardTitle>Sicurezza e rientro</CardTitle>
      <div className="ui-card p-4">
        <p className="text-sm">Imposta un check-in di rientro e i contatti da avvisare se non torni all&apos;ora prevista.</p>
        <Link href="/v2/sicurezza" className="ui-btn mt-3 min-h-[44px]">
          <Icon name="shield" size={18} /> Apri Sicurezza
        </Link>
      </div>
    </div>
  );
}
