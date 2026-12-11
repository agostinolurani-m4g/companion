"use client";

import { Fragment, useMemo, useState } from "react";
import { openPillClass } from "@/lib/help-ui";
import type { ProfilePoint } from "@/lib/multiday";
import { formatDuration } from "@/lib/route-time";
import type { UserRouteActivity } from "@/lib/sports";
import type { PlannedStop, SupplyCandidate, SupplyCategory, SupplyGap } from "@/lib/supply-types";
import { useSupplyPlan } from "@/lib/use-supply-plan";
import { filterSupplyStops, pickInlineStops, SUPPLY_INLINE_MAX } from "@/lib/supply-select";
import { InfoButton } from "@/components/v2/ui/InfoSheet";

type Props = {
  routeCoords: [number, number][] | null;
  profile: readonly ProfilePoint[] | null;
  activity: UserRouteActivity;
  startDate?: string | null;
  startTime?: string | null;
  overnightKms?: number[];
  onFocus?: (lng: number, lat: number) => void;
  onAddStop?: (c: SupplyCandidate) => void;
  compact?: boolean;
};

const PACES = [
  { id: "slow", label: "Tranquillo", sub: "×1,2", factor: 1.2 },
  { id: "mid", label: "Medio", sub: "×1", factor: 1 },
  { id: "fast", label: "Veloce", sub: "×0,85", factor: 0.85 },
] as const;

const FILTERS: { id: SupplyCategory; label: string }[] = [
  { id: "water", label: "Acqua" },
  { id: "food", label: "Cibo" },
  { id: "sleep", label: "Dormire" },
  { id: "bike", label: "Bici" },
];

const COMPACT_ROWS = 8;
const PAGE_SIZE = 50;

const km1 = (n: number) => (Math.round(n * 10) / 10).toString().replace(".", ",");
const kmRound = (n: number) => Math.round(n).toString();

function offRouteLabel(m: number): string {
  return m >= 1000 ? `deviazione ${(m / 1000).toFixed(1).replace(".", ",")} km` : `deviazione ${Math.round(m / 10) * 10} m`;
}

function titleOf(c: SupplyCandidate): string {
  return c.name?.trim() || c.kindLabel;
}

function phoneHref(p: string): string {
  return `tel:${p.replace(/[^\d+]/g, "")}`;
}

function OpenPill({ s }: { s: PlannedStop }) {
  const label = s.open.label || (s.open.state === "unknown" ? "Orari ignoti" : s.open.state === "open" ? "Aperto" : "Chiuso");
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${openPillClass(s.open.state)}`}
      title={s.candidate.openingHours ?? undefined}
    >
      {label}
    </span>
  );
}

function Skeleton() {
  return (
    <div className="space-y-2" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-11 animate-pulse rounded-lg bg-[color:var(--hmr-elev)]" />
      ))}
    </div>
  );
}

function GapCard({ gap, onFocus }: { gap: SupplyGap; onFocus?: (lng: number, lat: number) => void }) {
  const danger = gap.severity === "danger";
  const color = danger ? "var(--hmr-danger)" : "var(--hmr-warn)";
  return (
    <li className="ui-card p-3" style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)` }}>
      <p className="text-[13px] font-semibold" style={{ color }}>
        {gap.category === "water" ? "Acqua" : "Cibo"}: km {kmRound(gap.fromKm)}–{kmRound(gap.toKm)}
        <span className="font-normal text-[color:var(--hmr-text)]">
          {" "}
          · {kmRound(gap.toKm - gap.fromKm)} km, circa {formatDuration(Math.round(gap.hours * 60))}
        </span>
      </p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        <span className="rounded-full bg-[color:var(--hmr-elev)] px-2 py-0.5 text-[11px] font-semibold" style={{ color }}>
          {danger ? "Tratto lungo" : "Attenzione"}
        </span>
        {gap.night ? <span className="rounded-full bg-[color:var(--hmr-elev)] px-2 py-0.5 text-[11px] text-[color:var(--hmr-muted)]">di notte</span> : null}
        {gap.holiday ? (
          <span className="rounded-full bg-[color:var(--hmr-elev)] px-2 py-0.5 text-[11px] text-[color:var(--hmr-muted)]">domenica/festivo</span>
        ) : null}
      </div>
      {gap.planB.length ? (
        <div className="mt-2">
          <p className="text-[11.5px] font-semibold text-[color:var(--hmr-muted)]">Piano B:</p>
          <ul className="mt-0.5">
            {gap.planB.map((s) => (
              <li key={`${s.candidate.category}-${s.candidate.id}`}>
                <button
                  type="button"
                  onClick={() => onFocus?.(s.candidate.lng, s.candidate.lat)}
                  className="flex min-h-[40px] w-full flex-wrap items-center gap-x-2 gap-y-0.5 text-left text-[12.5px]"
                >
                  <span className="w-12 shrink-0 text-right font-bold tabular-nums text-[color:var(--hmr-accent)]">km {kmRound(s.candidate.alongKm)}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{titleOf(s.candidate)}</span>
                  <OpenPill s={s} />
                  {!s.onRoute ? <span className="text-[11px] text-[color:var(--hmr-muted)]">{offRouteLabel(s.candidate.offRouteM)}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-2 text-[12px] text-[color:var(--hmr-muted)]">Nessuna alternativa nota nel tratto: parti con scorta extra.</p>
      )}
    </li>
  );
}

function StopRow({
  s,
  multiDay,
  onFocus,
  onAddStop,
}: {
  s: PlannedStop;
  multiDay: boolean;
  onFocus?: (lng: number, lat: number) => void;
  onAddStop?: (c: SupplyCandidate) => void;
}) {
  const c = s.candidate;
  return (
    <li className="flex items-stretch gap-1 border-b border-[color:var(--hmr-border)]/50 last:border-0">
      <button
        type="button"
        onClick={() => onFocus?.(c.lng, c.lat)}
        className="flex min-h-[48px] min-w-0 flex-1 items-start gap-2 py-1.5 text-left"
        title="Mostra sulla mappa"
      >
        <span className="w-12 shrink-0 pt-0.5 text-right text-[12px] font-bold tabular-nums text-[color:var(--hmr-accent)]">
          {km1(c.alongKm)}
          <span className="ml-0.5 text-[10px] font-semibold text-[color:var(--hmr-faint)]">km</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[13px] font-semibold">{titleOf(c)}</span>
            <OpenPill s={s} />
          </span>
          <span className="block text-[11.5px] text-[color:var(--hmr-muted)]">
            {multiDay ? `G${s.day} · ` : ""}
            {s.etaLabel}
            {c.name ? ` · ${c.kindLabel}` : ""}
            {!s.onRoute ? ` · ${offRouteLabel(c.offRouteM)}` : ""}
          </span>
          <span className="block text-[11px] text-[color:var(--hmr-faint)]">{s.reliabilityLabel}</span>
          {c.waterCaveat ? <span className="block text-[11px] text-[color:var(--hmr-faint)]">{c.waterCaveat}</span> : null}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-1">
        {c.phone ? (
          <a href={phoneHref(c.phone)} className="ui-btn ui-btn-sm !min-h-[40px]" aria-label={`Chiama ${titleOf(c)}`}>
            Chiama
          </a>
        ) : null}
        {onAddStop ? (
          <button type="button" className="ui-btn ui-btn-sm !min-h-[40px]" onClick={() => onAddStop(c)} aria-label={`Aggiungi ${titleOf(c)} alla gita`}>
            + Gita
          </button>
        ) : null}
      </div>
    </li>
  );
}

export default function V2SupplyPlan({
  routeCoords,
  profile,
  activity,
  startDate,
  startTime,
  overnightKms,
  onFocus,
  onAddStop,
  compact = false,
}: Props) {
  const [pace, setPace] = useState<(typeof PACES)[number]["id"]>("mid");
  const [cats, setCats] = useState<Set<SupplyCategory>>(() => new Set<SupplyCategory>(["water", "food"]));
  const [query, setQuery] = useState("");
  const [pageCount, setPageCount] = useState(1);
  /** Mostra anche i punti che richiedono una deviazione (di base solo quelli sul percorso). */
  const [detours, setDetours] = useState(false);
  const paceFactor = PACES.find((p) => p.id === pace)?.factor ?? 1;

  const { plan, loading, enriching, error, fromCache } = useSupplyPlan({
    routeCoords,
    profile,
    activity,
    startDate,
    startTime,
    overnightKms,
    paceFactor,
  });

  const inCats = useMemo(() => (plan ? plan.stops.filter((s) => cats.has(s.candidate.category)) : []), [plan, cats]);
  const detourCount = useMemo(() => inCats.filter((s) => !s.onRoute).length, [inCats]);
  const filtered = useMemo(() => (detours ? inCats : inCats.filter((s) => s.onRoute)), [inCats, detours]);
  /** In linea solo il sottoinsieme utile (per fascia/categoria); tutto il resto sta nel popup. */
  const visible = useMemo(
    () => (plan ? pickInlineStops(filtered, plan.gaps, { max: compact ? COMPACT_ROWS : SUPPLY_INLINE_MAX }) : []),
    [plan, filtered, compact],
  );
  const searched = useMemo(() => filterSupplyStops(filtered, { cats, detours: true, query }), [filtered, cats, query]);
  const multiDay = !!plan && plan.stops.some((s) => s.day > 1);

  const toggleCat = (c: SupplyCategory) =>
    setCats((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });

  if (!plan) {
    if (error) return <p className="text-[12.5px] text-[color:var(--hmr-danger)]">Non riesco a cercare i rifornimenti: {error}</p>;
    if (loading) return <Skeleton />;
    return <p className="text-[12px] text-[color:var(--hmr-muted)]">Serve una traccia con profilo altimetrico per stimare i rifornimenti.</p>;
  }

  const fmt = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("it-IT", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-[12.5px]">
          Partenza <b>{fmt(plan.start.iso)}</b> · arrivo stimato <b>{fmt(plan.finish.iso)}</b>
        </p>
        {plan.start.assumed ? (
          <p className="text-[11.5px] text-[color:var(--hmr-muted)]">Ipotesi: imposta data e ora della gita per sapere cosa trovi aperto.</p>
        ) : null}
        <div className="flex gap-1.5" role="group" aria-label="Ritmo">
          {PACES.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={pace === p.id}
              onClick={() => setPace(p.id)}
              className={`ui-chip !min-h-[40px] flex-1 justify-center !text-[12px] ${pace === p.id ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
            >
              {p.label} <span className="ml-1 text-[10.5px] text-[color:var(--hmr-faint)]">{p.sub}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[color:var(--hmr-muted)]">
          {enriching ? <span>Completo con OpenStreetMap…</span> : null}
          {fromCache ? <span className="rounded-full bg-[color:var(--hmr-elev)] px-2 py-0.5 font-semibold">Dati salvati sul telefono</span> : null}
        </div>
      </div>

      <section>
        <h4 className="ui-eyebrow mb-2">Tratti scoperti</h4>
        {plan.gaps.length ? (
          <ul className="space-y-2">
            {plan.gaps.map((g) => (
              <GapCard key={`${g.category}-${g.fromKm}`} gap={g} onFocus={onFocus} />
            ))}
          </ul>
        ) : (
          <p className="text-[12.5px] text-[color:var(--hmr-safe)]">
            Nessun tratto oltre {formatDuration(Math.round(plan.thresholds.waterHours * 60))} senza acqua sicura né oltre{" "}
            {formatDuration(Math.round(plan.thresholds.foodHours * 60))} senza cibo.
          </p>
        )}
        <p className="mt-1.5 text-[11px] text-[color:var(--hmr-faint)]">
          Soglie: acqua ogni {formatDuration(Math.round(plan.thresholds.waterHours * 60))}, cibo ogni{" "}
          {formatDuration(Math.round(plan.thresholds.foodHours * 60))} (in movimento)
        </p>
      </section>

      <section>
        <h4 className="ui-eyebrow mb-2">Lungo il percorso</h4>
        {!compact ? (
          <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Filtra">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={cats.has(f.id)}
                onClick={() => toggleCat(f.id)}
                className={`ui-chip !min-h-[40px] !text-[12px] ${cats.has(f.id) ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
              >
                {f.label}
              </button>
            ))}
            {detourCount > 0 ? (
              <button
                type="button"
                aria-pressed={detours}
                onClick={() => setDetours((v) => !v)}
                className={`ui-chip !min-h-[40px] !text-[12px] ${detours ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
              >
                Con deviazione ({detourCount})
              </button>
            ) : null}
          </div>
        ) : null}
        {visible.length ? (
          <ul>
            {visible.map((st, i) => {
              const newDay = multiDay && (i === 0 || visible[i - 1].day !== st.day);
              return (
                <Fragment key={`${st.candidate.category}-${st.candidate.id}`}>
                  {newDay ? (
                    <li className="ui-eyebrow mb-0.5 mt-2 list-none" aria-hidden>
                      Giorno {st.day}
                    </li>
                  ) : null}
                  <StopRow s={st} multiDay={multiDay} onFocus={onFocus} onAddStop={onAddStop} />
                </Fragment>
              );
            })}
          </ul>
        ) : (
          <p className="text-[12px] text-[color:var(--hmr-muted)]">
            {detourCount > 0 && !detours
              ? "Nessun punto direttamente sul percorso: guarda quelli con deviazione."
              : "Nessun punto trovato con questi filtri lungo la traccia."}
          </p>
        )}
        {filtered.length > visible.length ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-[11.5px] text-[color:var(--hmr-muted)]">
              Ne mostro {visible.length} su {filtered.length}: i più utili ogni ~10 km.
            </span>
            <InfoButton
              label={`Vedi tutti (${filtered.length})`}
              title="Tutti i punti lungo il percorso"
              subtitle={`${filtered.length} punti con i filtri attuali`}
              icon="search"
              wide
            >
              <div className="space-y-2">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPageCount(1);
                  }}
                  placeholder="Cerca per nome o tipo"
                  className="ui-input w-full"
                  aria-label="Cerca punti"
                />
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtra">
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={cats.has(f.id)}
                      onClick={() => {
                        toggleCat(f.id);
                        setPageCount(1);
                      }}
                      className={`ui-chip !min-h-[40px] !text-[12px] ${cats.has(f.id) ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
                    >
                      {f.label}
                    </button>
                  ))}
                  {detourCount > 0 ? (
                    <button
                      type="button"
                      aria-pressed={detours}
                      onClick={() => {
                        setDetours((v) => !v);
                        setPageCount(1);
                      }}
                      className={`ui-chip !min-h-[40px] !text-[12px] ${detours ? "!border-[color:var(--hmr-accent)] !text-[color:var(--hmr-accent)]" : ""}`}
                    >
                      Con deviazione ({detourCount})
                    </button>
                  ) : null}
                </div>
                <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
                  {searched.length} risultati{searched.length > pageCount * PAGE_SIZE ? `, ne mostro ${pageCount * PAGE_SIZE}` : ""}
                </p>
                <ul>
                  {searched.slice(0, pageCount * PAGE_SIZE).map((st) => (
                    <StopRow key={`${st.candidate.category}-${st.candidate.id}`} s={st} multiDay={multiDay} onFocus={onFocus} onAddStop={onAddStop} />
                  ))}
                </ul>
                {searched.length > pageCount * PAGE_SIZE ? (
                  <button type="button" className="ui-btn ui-btn-sm !min-h-[40px]" onClick={() => setPageCount((n) => n + 1)}>
                    Mostra altri {PAGE_SIZE}
                  </button>
                ) : null}
              </div>
            </InfoButton>
          </div>
        ) : null}
      </section>

      {plan.bailouts.length ? (
        <section>
          <h4 className="ui-eyebrow mb-2">Vie d&apos;uscita per tappa</h4>
          <ul className="space-y-2">
            {plan.bailouts.map((b) => {
              const none = !b.train && !b.bus && !b.lift;
              return (
                <li key={b.day} className="ui-card p-3 text-[12.5px]">
                  <p className="font-semibold">
                    Giorno {b.day} <span className="font-normal text-[color:var(--hmr-muted)]">(km {kmRound(b.fromKm)}–{kmRound(b.toKm)})</span>
                  </p>
                  {none ? <p className="mt-1 text-[12px] text-[color:var(--hmr-muted)]">Nessuna stazione vicina in questa tappa.</p> : null}
                  {b.train ? (
                    <BailRow label="Treno" stop={b.train} note={`a ${offRouteShort(b.train.candidate.offRouteM)} dal percorso`} onFocus={onFocus} />
                  ) : null}
                  {b.bus ? <BailRow label="Bus" stop={b.bus} note="verifica gli orari" onFocus={onFocus} /> : null}
                  {b.lift ? <BailRow label="Impianto" stop={b.lift} note="impianto: stagionale" onFocus={onFocus} /> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {!compact && plan.sleepNearStageEnd.length ? (
        <section>
          <h4 className="ui-eyebrow mb-2">Dove dormire</h4>
          <div className="space-y-2">
            {plan.sleepNearStageEnd.map((e) => (
              <div key={e.day} className="ui-card p-3">
                <p className="text-[12.5px] font-semibold">
                  Fine giorno {e.day} <span className="font-normal text-[color:var(--hmr-muted)]">(km {kmRound(e.km)})</span>
                </p>
                {e.options.length ? (
                  <ul className="mt-1">
                    {e.options.map((s) => (
                      <StopRow key={`${s.candidate.category}-${s.candidate.id}`} s={s} multiDay={false} onFocus={onFocus} onAddStop={onAddStop} />
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-[12px] text-[color:var(--hmr-muted)]">Nessun posto letto noto vicino: valuta il bivacco o la tenda.</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {!compact ? (
        <p className="text-[11px] text-[color:var(--hmr-faint)]">
          Orari da OpenStreetMap: verifica sempre prima di partire. Le fontane in quota possono essere chiuse fuori stagione.
        </p>
      ) : null}
    </div>
  );
}

function offRouteShort(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(m / 10) * 10} m`;
}

function BailRow({
  label,
  stop,
  note,
  onFocus,
}: {
  label: string;
  stop: PlannedStop;
  note: string;
  onFocus?: (lng: number, lat: number) => void;
}) {
  const c = stop.candidate;
  return (
    <button
      type="button"
      onClick={() => onFocus?.(c.lng, c.lat)}
      className="mt-0.5 flex min-h-[40px] w-full items-center gap-2 text-left"
    >
      <span className="w-16 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--hmr-faint)]">{label}</span>
      <span className="min-w-0 flex-1">
        <span className="font-medium">{titleOf(c)}</span>
        <span className="text-[color:var(--hmr-muted)]"> · km {km1(c.alongKm)} · {note}</span>
      </span>
    </button>
  );
}
