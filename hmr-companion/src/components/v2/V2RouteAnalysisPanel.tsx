"use client";

import { useState } from "react";
import {
  BIKE_LOAD_LABELS,
  TREK_PACK_LABELS,
  type BikeLoadProfile,
  type BikepackingDuration,
  type ClimbSummary,
  type HikeABikeSegment,
  type TrailScaleAnalysis,
  type TrekPackProfile,
  type TrekkingAnalysis,
} from "@/lib/route-analysis";
import { formatDuration } from "@/lib/route-time";

type Props = {
  isBike: boolean;
  isTrek: boolean;
  bikeLoad: BikeLoadProfile;
  onBikeLoadChange: (v: BikeLoadProfile) => void;
  trekPack: TrekPackProfile;
  onTrekPackChange: (v: TrekPackProfile) => void;
  climbs: ClimbSummary[];
  hikeABike: HikeABikeSegment[];
  trailScale?: TrailScaleAnalysis | null;
  bikeDuration: BikepackingDuration | null;
  trekAnalysis: TrekkingAnalysis | null;
  onFocusBounds: (bbox: [number, number, number, number]) => void;
  onHoverKm?: (km: number | null) => void;
  onOpenSupplyTab?: () => void;
};

const CAT_COLOR: Record<ClimbSummary["category"], string> = {
  HC: "#7e22ce",
  "1": "#dc2626",
  "2": "#ea580c",
  "3": "#d97706",
  "4": "#0284c7",
  Muro: "#be123c",
};

const CAI_COLOR = {
  T: "#16a34a",
  E: "#0284c7",
  EE: "#ea580c",
  EEA: "#dc2626",
} as const;

export default function V2RouteAnalysisPanel({
  isBike,
  isTrek,
  bikeLoad,
  onBikeLoadChange,
  trekPack,
  onTrekPackChange,
  climbs,
  hikeABike,
  trailScale = null,
  bikeDuration,
  trekAnalysis,
  onFocusBounds,
  onHoverKm,
  onOpenSupplyTab,
}: Props) {
  const [openSection, setOpenSection] = useState<"climbs" | "push" | "trek" | "sts" | null>(null);

  if (!isBike && !isTrek) return null;

  const totalPushKm = hikeABike.reduce((s, h) => s + h.lengthM / 1000, 0);
  const topCat = climbs[0]?.category ?? null;

  return (
    <section className="mt-3 space-y-2.5 rounded-lg border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-elev)]/50 p-2.5 text-[12px]">
      {/* Selettore carico bici o peso zaino + durata calibrata */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-wide text-[color:var(--hmr-faint)]">
          {isBike ? "Assetto bici & analisi" : "Zaino & analisi tecnica"}
        </span>
        {isBike ? (
          <div className="flex gap-1" role="group" aria-label="Carico bici">
            {(["light", "loaded", "ultra"] as BikeLoadProfile[]).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={bikeLoad === p}
                onClick={() => onBikeLoadChange(p)}
                className={`rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${
                  bikeLoad === p
                    ? "border-[color:var(--hmr-accent)] bg-[color:var(--hmr-accent-dim)] text-[color:var(--hmr-accent)]"
                    : "border-[color:var(--hmr-border)] text-[color:var(--hmr-muted)]"
                }`}
              >
                {p === "loaded" ? "Carica" : BIKE_LOAD_LABELS[p]}
              </button>
            ))}
          </div>
        ) : (
          <select
            aria-label="Peso zaino"
            value={trekPack}
            onChange={(e) => onTrekPackChange(e.target.value as TrekPackProfile)}
            className="rounded-md border border-[color:var(--hmr-border)] bg-[color:var(--hmr-bg)] px-1.5 py-0.5 text-[11px]"
          >
            {(Object.keys(TREK_PACK_LABELS) as TrekPackProfile[]).map((p) => (
              <option key={p} value={p}>
                {TREK_PACK_LABELS[p]}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Riga tempo stimato realistico + grado CAI */}
      {isBike && bikeDuration && bikeDuration.movingMin > 0 ? (
        <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
          Stima in movimento: <strong className="text-[color:var(--hmr-text)]">{formatDuration(bikeDuration.movingMin)}</strong>
          {bikeDuration.hikeMin > 0 ? (
            <span className="ml-1 text-[color:var(--hmr-warn)]">
              (di cui ~{formatDuration(bikeDuration.hikeMin)} a spinta)
            </span>
          ) : null}
          {" · "}con soste ≈ {formatDuration(bikeDuration.elapsedMin)}
        </p>
      ) : null}

      {isTrek && trekAnalysis && trekAnalysis.durationMin > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[color:var(--hmr-muted)]">
          <span
            className="rounded-md px-1.5 py-0.5 text-[10.5px] font-bold text-white"
            style={{ background: CAI_COLOR[trekAnalysis.caiGrade] }}
            title={trekAnalysis.caiLabel}
          >
            CAI {trekAnalysis.caiGrade}
          </span>
          <span>
            Stima passo zaino: <strong className="text-[color:var(--hmr-text)]">{formatDuration(trekAnalysis.durationMin)}</strong>
          </span>
        </div>
      ) : null}

      {/* KPI Chips cliccabili */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setOpenSection((s) => (s === "climbs" ? null : "climbs"))}
          className={`ui-chip !text-[11px] ${openSection === "climbs" ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
        >
          Salite: {climbs.length}
          {topCat ? ` · Cat ${topCat}` : ""}
        </button>

        {isBike ? (
          <button
            type="button"
            onClick={() => setOpenSection((s) => (s === "push" ? null : "push"))}
            className={`ui-chip !text-[11px] ${
              hikeABike.length > 0 ? "!border-[color:var(--hmr-warn)]/70 !text-[color:var(--hmr-warn)]" : ""
            } ${openSection === "push" ? "bg-[color:var(--hmr-warn)]/15" : ""}`}
          >
            A spinta: {hikeABike.length > 0 ? `${totalPushKm.toFixed(1)} km (${hikeABike.length})` : "0"}
          </button>
        ) : null}

        {isTrek && trekAnalysis ? (
          <button
            type="button"
            onClick={() => setOpenSection((s) => (s === "trek" ? null : "trek"))}
            className={`ui-chip !text-[11px] ${
              trekAnalysis.segments.length > 0 ? "!border-[color:var(--hmr-warn)]/70 !text-[color:var(--hmr-warn)]" : ""
            } ${openSection === "trek" ? "bg-[color:var(--hmr-warn)]/15" : ""}`}
          >
            Tratti tecnici / ripidi: {trekAnalysis.segments.length}
          </button>
        ) : null}

        {trailScale && trailScale.maxClass ? (
          <button
            type="button"
            onClick={() => setOpenSection((s) => (s === "sts" ? null : "sts"))}
            className={`ui-chip !text-[11px] ${openSection === "sts" ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
          >
            Sentieri: max {trailScale.maxClass}
          </button>
        ) : null}

        {onOpenSupplyTab ? (
          <button type="button" onClick={onOpenSupplyTab} className="ui-chip !text-[11px]">
            Tappe &amp; rifornimenti →
          </button>
        ) : null}
      </div>

      {/* Elenco Salite */}
      {openSection === "climbs" ? (
        climbs.length === 0 ? (
          <p className="text-[11.5px] text-[color:var(--hmr-muted)]">Nessuna salita significativa rilevata (D+ &lt; 150 m).</p>
        ) : (
          <ul className="space-y-1">
            {climbs.map((c, idx) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onFocusBounds(c.bounds)}
                  onMouseEnter={() => onHoverKm?.(c.toKm)}
                  onMouseLeave={() => onHoverKm?.(null)}
                  className="flex w-full items-center gap-2 rounded-md border border-[color:var(--hmr-border)]/60 bg-[color:var(--hmr-bg)]/70 px-2 py-1.5 text-left hover:border-[color:var(--hmr-accent)]"
                >
                  <span
                    className="grid h-6 min-w-8 shrink-0 place-items-center rounded px-1 text-[10px] font-bold text-white"
                    style={{ background: CAT_COLOR[c.category] }}
                  >
                    {c.category}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">
                      Salita {idx + 1} · {c.lengthKm.toFixed(1)} km · +{c.gainM} m
                    </span>
                    <span className="block text-[10.5px] text-[color:var(--hmr-muted)]">
                      km {c.fromKm.toFixed(1)}–{c.toKm.toFixed(1)} · media {c.avgGradePct}% (max {c.maxGradePct}%) · cima {c.summitEleM} m
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {/* Elenco Hike-a-Bike */}
      {openSection === "push" && isBike ? (
        hikeABike.length === 0 ? (
          <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
            Nessun tratto a spinta rilevato con assetto «{BIKE_LOAD_LABELS[bikeLoad]}».
          </p>
        ) : (
          <ul className="space-y-1">
            {hikeABike.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => onFocusBounds(h.bounds)}
                  onMouseEnter={() => onHoverKm?.(h.fromKm)}
                  onMouseLeave={() => onHoverKm?.(null)}
                  className="flex w-full items-center justify-between gap-2 rounded-md border border-[color:var(--hmr-warn)]/40 bg-[color:var(--hmr-bg)]/70 px-2 py-1.5 text-left hover:border-[color:var(--hmr-warn)]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-[color:var(--hmr-warn)]">{h.reasonLabel}</span>
                    <span className="block text-[10.5px] text-[color:var(--hmr-muted)]">
                      km {h.fromKm.toFixed(2)}–{h.toKm.toFixed(2)} · {h.lengthM} m · max {h.maxGradePct}%
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {/* Classi sentieri STS S0–S5 */}
      {openSection === "sts" && trailScale ? (
        <div className="space-y-1.5">
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-[color:var(--hmr-bg)]">
            {trailScale.breakdown.map((b) => (
              <div
                key={b.cls}
                style={{ width: `${Math.max(4, b.pct)}%`, background: b.color }}
                title={`${b.label}: ${b.km.toFixed(1)} km (${b.pct}%)`}
              />
            ))}
          </div>
          <ul className="space-y-1">
            {trailScale.breakdown.map((b) => (
              <li key={b.cls} className="rounded-md border border-[color:var(--hmr-border)]/60 bg-[color:var(--hmr-bg)]/70 px-2 py-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: b.color }} />
                    {b.label}
                    {b.hikeLikely ? (
                      <span className="rounded bg-[color:var(--hmr-warn)]/15 px-1.5 py-px text-[9.5px] font-bold text-[color:var(--hmr-warn)]">
                        Hike-a-bike
                      </span>
                    ) : null}
                  </span>
                  <span className="tabular-nums text-[11px] text-[color:var(--hmr-muted)]">
                    {b.km.toFixed(1)} km ({b.pct}%)
                  </span>
                </div>
                <p className="mt-0.5 text-[10.5px] text-[color:var(--hmr-muted)]">{b.techHint}</p>
              </li>
            ))}
          </ul>
          {trailScale.estimated ? (
            <p className="text-[10px] text-[color:var(--hmr-faint)]">
              Classi stimate da pendenza e fondo (nessun tag esplicito mtb:scale/sac_scale su OSM in questo tratto).
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Elenco Tratti tecnici / discese ripide Trekking */}
      {openSection === "trek" && isTrek && trekAnalysis ? (
        trekAnalysis.segments.length === 0 ? (
          <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
            Nessun tratto tecnico (T3+) o discesa spacca-ginocchia (≤ −18%) rilevato.
          </p>
        ) : (
          <ul className="space-y-1">
            {trekAnalysis.segments.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => onFocusBounds(t.bounds)}
                  onMouseEnter={() => onHoverKm?.(t.fromKm)}
                  onMouseLeave={() => onHoverKm?.(null)}
                  className="flex w-full items-center justify-between gap-2 rounded-md border border-[color:var(--hmr-warn)]/40 bg-[color:var(--hmr-bg)]/70 px-2 py-1.5 text-left hover:border-[color:var(--hmr-warn)]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{t.label}</span>
                    <span className="block text-[10.5px] text-[color:var(--hmr-muted)]">
                      km {t.fromKm.toFixed(2)}–{t.toKm.toFixed(2)} · {t.lengthM} m · {t.elevDeltaM > 0 ? `+${t.elevDeltaM}` : t.elevDeltaM} m ({t.avgGradePct}%)
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
