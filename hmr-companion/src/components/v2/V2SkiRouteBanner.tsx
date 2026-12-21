"use client";

import type { RouteFacts } from "@/lib/route-facts";
import { ROUTE_SHAPE_LABEL } from "@/lib/route-shape";
import { c2cRouteIdFromUrl } from "@/lib/c2c-outings/types";
import V2RouteOutings from "@/components/v2/V2RouteOutings";
import V2RouteAccess from "@/components/v2/V2RouteAccess";
import V2SnowStations from "@/components/v2/V2SnowStations";
import V2AvalancheIncidents from "@/components/v2/V2AvalancheIncidents";
import V2Webcams from "@/components/v2/V2Webcams";
import { InfoButton } from "@/components/v2/ui/InfoSheet";
import V2MountainWeather from "@/components/v2/V2MountainWeather";

type Props = {
  name: string;
  lengthKm: number;
  elevGainM?: number;
  elevLossM?: number;
  owner?: string;
  source?: string | null;
  sourceUrl?: string | null;
  license?: string | null;
  /** Fatti normalizzati (difficoltà, tempo, testo…): opzionali, la scheda funziona anche senza. */
  facts?: RouteFacts | null;
  /** Confronto esposizioni percorso ↔ bollettino valanghe (solo sci). */
  avalancheNote?: { status: string; text: string } | null;
  /** Punto di partenza (per stazioni neve e incidenti storici nei dintorni). */
  start?: { lat: number; lng: number; ele?: number | null } | null;
  onOpen?: () => void;
  onRegisterOuting?: () => void;
  onDismiss?: () => void;
};

const SOURCE_LABELS: Record<string, string> = {
  camptocamp: "camptocamp.org",
  gulliver: "Gulliver",
  user: "Utente",
};

const DURATION_HINT = "Tempo in movimento stimato, senza soste";
const ELEV_DEM_HINT = "Quota dal modello del terreno";

export default function V2SkiRouteBanner({
  name,
  lengthKm,
  elevGainM,
  elevLossM,
  owner,
  source,
  sourceUrl,
  license,
  facts,
  avalancheNote,
  start,
  onOpen,
  onRegisterOuting,
  onDismiss,
}: Props) {
  const text = facts?.summary ?? facts?.description ?? null;
  const generated = !facts?.summary && !!facts?.description?.generated;
  const wm = facts?.waymark;
  const c2cRouteId = source === "camptocamp" ? c2cRouteIdFromUrl(sourceUrl) : null;
  return (
    <div className="ui-glass v2-anim-in pointer-events-auto relative w-full rounded-lg p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-[color:var(--hmr-text)]">{name}</h2>
          <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-[color:var(--hmr-muted)]">
            <span>{lengthKm.toFixed(1)} km</span>
            {elevGainM != null && elevGainM > 0 ? <span>D+ {Math.round(elevGainM)} m</span> : null}
            {elevLossM != null && elevLossM > 0 ? <span>D− {Math.round(elevLossM)} m</span> : null}
            {facts?.durationLabel ? <span title={DURATION_HINT}>≈ {facts.durationLabel}</span> : null}
            {facts?.daysLabel ? <span>· {facts.daysLabel}</span> : null}
            {facts?.elevation.max != null ? (
              <span title={facts.elevation.source === "dem" ? ELEV_DEM_HINT : undefined}>
                max {Math.round(facts.elevation.max)} m
              </span>
            ) : null}
            {facts?.routeType ? <span>· {ROUTE_SHAPE_LABEL[facts.routeType]}</span> : null}
            {owner ? <span>· {owner}</span> : null}
          </p>
          {facts && (facts.difficulty.length > 0 || facts.orientations.length > 0 || wm || facts.from || facts.to) ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              {facts.difficulty.map((d) => (
                <span
                  key={`${d.scale}-${d.value}`}
                  title={`${d.scaleName}: ${d.label}. ${d.explanation}`}
                  className="rounded-full bg-[color:var(--hmr-elev)] px-2 py-0.5 text-[color:var(--hmr-text)]"
                >
                  {d.value} · {d.label}
                </span>
              ))}
              {facts.orientations.length ? (
                <span className="text-[color:var(--hmr-muted)]">Esposizione {facts.orientations.join(", ")}</span>
              ) : null}
              {wm?.ref || wm?.operator ? (
                <span className="text-[color:var(--hmr-muted)]">
                  Segnavia {[wm.ref, wm.operator].filter(Boolean).join(" · ")}
                </span>
              ) : null}
              {facts.from || facts.to ? (
                <span className="text-[color:var(--hmr-muted)]">
                  {facts.from ?? "…"} → {facts.to ?? "…"}
                </span>
              ) : null}
            </div>
          ) : null}
          {text ? (
            <p className="mt-1.5 line-clamp-2 whitespace-pre-line text-[11px] text-[color:var(--hmr-muted)]" title={text.text}>
              {text.text}
              {text.lang && text.lang !== "it" ? <span className="ml-1 uppercase">({text.lang})</span> : null}
            </p>
          ) : null}
          {avalancheNote?.text ? (
            <p
              title={avalancheNote.text}
              className={`mt-1 line-clamp-1 text-[11px] ${avalancheNote.status === "match" ? "text-[color:var(--hmr-warn)]" : "text-[color:var(--hmr-muted)]"}`}
            >
              {avalancheNote.text}
            </p>
          ) : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {source ? (
              <span className="rounded-full bg-[color:var(--hmr-accent-2)]/15 px-2 py-0.5 text-[11px] text-[color:var(--hmr-accent-2)]">
                {SOURCE_LABELS[source] ?? source}
                {license ? ` · ${license}` : null}
              </span>
            ) : null}
            {facts && (facts.difficulty.length > 0 || facts.durationLabel || facts.elevation.source === "dem") ? (
              <InfoButton label="Legenda" title="Come leggere i dati" className="ui-chip !text-[11px]">
                <dl className="space-y-3">
                  {facts.difficulty.map((d) => (
                    <div key={`${d.scale}-${d.value}`}>
                      <dt className="font-medium">
                        {d.scaleName}: {d.value} · {d.label}
                      </dt>
                      <dd className="mt-0.5 text-[12px] text-[color:var(--hmr-muted)]">{d.explanation}</dd>
                    </div>
                  ))}
                  {facts.durationLabel ? (
                    <div>
                      <dt className="font-medium">≈ {facts.durationLabel}</dt>
                      <dd className="mt-0.5 text-[12px] text-[color:var(--hmr-muted)]">{DURATION_HINT}</dd>
                    </div>
                  ) : null}
                  {facts.elevation.source === "dem" && facts.elevation.max != null ? (
                    <div>
                      <dt className="font-medium">max {Math.round(facts.elevation.max)} m</dt>
                      <dd className="mt-0.5 text-[12px] text-[color:var(--hmr-muted)]">{ELEV_DEM_HINT}</dd>
                    </div>
                  ) : null}
                </dl>
              </InfoButton>
            ) : null}
            {c2cRouteId || start || text || avalancheNote?.text || sourceUrl ? (
              <InfoButton
                label="Dettagli"
                title={name}
                subtitle={source ? `${SOURCE_LABELS[source] ?? source}${license ? ` · ${license}` : ""}` : undefined}
                className="ui-chip !text-[11px]"
                wide
              >
                <div className="space-y-3">
                  {text ? (
                    <div>
                      <p className="whitespace-pre-line text-[13px]">
                        {text.text}
                        {text.lang && text.lang !== "it" ? <span className="ml-1 uppercase">({text.lang})</span> : null}
                      </p>
                      {generated ? (
                        <p className="mt-0.5 text-[11px] italic text-[color:var(--hmr-muted)]">Testo generato automaticamente dai dati del percorso.</p>
                      ) : null}
                    </div>
                  ) : null}
                  {avalancheNote?.text ? (
                    <p className={`text-[12.5px] ${avalancheNote.status === "match" ? "font-medium text-[color:var(--hmr-warn)]" : "text-[color:var(--hmr-muted)]"}`}>
                      {avalancheNote.text}
                    </p>
                  ) : null}
                  {source || sourceUrl ? (
                    <p className="text-[12px] text-[color:var(--hmr-muted)]">
                      Fonte: {source ? (SOURCE_LABELS[source] ?? source) : "—"}
                      {license ? ` · licenza ${license}` : ""}
                      {sourceUrl ? (
                        <>
                          {" · "}
                          <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="text-[color:var(--hmr-accent-2)] underline">
                            apri la fonte
                          </a>
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  {c2cRouteId ? <V2RouteAccess c2cRouteId={c2cRouteId} /> : null}
                  {start ? <V2MountainWeather lat={start.lat} lng={start.lng} /> : null}
                  {c2cRouteId ? <V2RouteOutings c2cRouteId={c2cRouteId} /> : null}
                  {start ? <V2SnowStations lat={start.lat} lng={start.lng} refElevationM={start.ele ?? null} /> : null}
                  {start ? <V2Webcams lat={start.lat} lng={start.lng} /> : null}
                  {start ? <V2AvalancheIncidents lat={start.lat} lng={start.lng} radiusKm={8} /> : null}
                </div>
              </InfoButton>
            ) : null}
            <span className="inline-flex items-center gap-2 text-[11px] text-[color:var(--hmr-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-[#22c55e]" />
                Partenza
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-[#eab308]" />
                Vetta
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-[#ef4444]" />
                Arrivo
              </span>
            </span>
          </div>
        </div>
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-xs text-[color:var(--hmr-muted)] hover:bg-[color:var(--hmr-elev)] hover:text-[color:var(--hmr-text)]"
            aria-label="Chiudi"
          >
            ✕
          </button>
        ) : null}
      </div>
      {onOpen || onRegisterOuting ? (
        <div className="mt-2.5 flex gap-2">
          {onOpen ? (
            <button
              type="button"
              onClick={onOpen}
              className="flex-1 rounded-lg bg-[color:var(--hmr-accent)] px-3 py-1.5 text-xs font-medium text-[color:var(--hmr-bg)]"
            >
              Apri percorso
            </button>
          ) : null}
          {onRegisterOuting ? (
            <button
              type="button"
              onClick={onRegisterOuting}
              className="flex-1 rounded-lg border border-[color:var(--hmr-accent)]/60 px-3 py-1.5 text-xs font-medium text-[color:var(--hmr-accent)]"
            >
              Pianifica gita
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
