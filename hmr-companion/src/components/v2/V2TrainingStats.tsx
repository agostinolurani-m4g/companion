"use client";

import { useEffect, useMemo, useState } from "react";
import type { TrainingStats, Totals } from "@/lib/activities/stats";

type Zone = TrainingStats["fitness"]["zones"][number];

const SPORT_LABEL: Record<string, string> = {
  run: "Corsa",
  trail_run: "Trail running",
  walk: "Camminata",
  hike: "Escursione",
  road: "Bici da strada",
  gravel: "Gravel",
  mtb: "MTB",
  ebike: "E-bike",
  bikepacking: "Bikepacking",
  ski: "Scialpinismo",
  nordic: "Sci nordico",
  snowshoe: "Ciaspole",
  alpinism: "Alpinismo",
  ferrata: "Ferrata",
};

const CTL_COLOR = "#38bdf8";
const ATL_COLOR = "#f472b6";

function fmtDur(s: number, long = false): string {
  const v = Math.round(s);
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const sec = v % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return long ? `${m} min` : `${m}:${String(sec).padStart(2, "0")}`;
}
const fmtHours = (s: number) => `${Math.round(s / 360) / 10} h`;
const fmtKm = (m: number) => `${Math.round(m / 100) / 10} km`;
const fmtDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtTs = (ms: number) => fmtDate(new Date(ms).toISOString().slice(0, 10));

function delta(a: number, b: number): { text: string; tone: string } {
  if (b <= 0) return { text: a > 0 ? "nuovo" : "—", tone: "var(--hmr-muted)" };
  const p = Math.round(((a - b) / b) * 100);
  if (p === 0) return { text: "=", tone: "var(--hmr-muted)" };
  return { text: `${p > 0 ? "+" : ""}${p}%`, tone: p > 0 ? "var(--hmr-safe)" : "var(--hmr-warn)" };
}

export default function V2TrainingStats() {
  const [data, setData] = useState<TrainingStats | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");

  useEffect(() => {
    let alive = true;
    fetch("/api/v2/activities/stats")
      .then((r) => (r.ok ? (r.json() as Promise<TrainingStats>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (!alive) return;
        setData(d);
        setState("ok");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section className="hmr-panel rounded-lg border border-[color:var(--hmr-border)]/80 p-4" aria-labelledby="training-title">
      <h2 id="training-title" className="text-sm font-medium">
        Allenamento
      </h2>
      {state === "loading" ? (
        <p className="mt-2 text-xs text-[color:var(--hmr-muted)]">Calcolo in corso…</p>
      ) : state === "error" || !data ? (
        <p className="mt-2 text-xs text-[color:var(--hmr-muted)]">Statistiche non disponibili al momento.</p>
      ) : data.activities_count === 0 ? (
        <p className="mt-2 text-xs text-[color:var(--hmr-muted)]">
          Importa attività da Strava o file GPX/FIT per vedere la tua forma.
        </p>
      ) : (
        <div className="mt-3 space-y-6">
          <FitnessChart stats={data} />
          <Calendar stats={data} />
          <Efforts stats={data} />
          <TotalsTable stats={data} />
        </div>
      )}
    </section>
  );
}

function Sub({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="mb-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--hmr-muted)]">{children}</h3>
      {hint ? <p className="mt-0.5 text-[11px] leading-snug text-[color:var(--hmr-faint)]">{hint}</p> : null}
    </div>
  );
}

/* ------------------------------ Forma ------------------------------ */

function FitnessChart({ stats }: { stats: TrainingStats }) {
  const days = stats.fitness.days;
  const [sel, setSel] = useState<number | null>(null);
  const W = 640;
  const PADL = 30;
  const PADR = 8;
  const H1 = 130;
  const H2 = 80;
  const GAP = 18;
  const n = days.length;
  const x = (i: number) => PADL + (i / Math.max(1, n - 1)) * (W - PADL - PADR);

  const g = useMemo(() => {
    const top = Math.max(20, ...days.map((d) => Math.max(d.ctl, d.atl))) * 1.1;
    const tsbMin = Math.min(-30, ...days.map((d) => d.tsb)) - 5;
    const tsbMax = Math.max(25, ...days.map((d) => d.tsb)) + 5;
    const y1 = (v: number) => 6 + (1 - v / top) * (H1 - 12);
    const y2 = (v: number) => H1 + GAP + (1 - (v - tsbMin) / (tsbMax - tsbMin)) * H2;
    const path = (f: (d: (typeof days)[number]) => number, y: (v: number) => number) =>
      days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(f(d)).toFixed(1)}`).join("");
    return { top, tsbMin, tsbMax, y1, y2, ctl: path((d) => d.ctl, y1), atl: path((d) => d.atl, y1), tsb: path((d) => d.tsb, y2) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const cur = sel != null ? days[sel] : days[n - 1];
  const zone = stats.fitness.zones.find(
    (z) => (z.min == null || cur.tsb >= z.min) && (z.max == null || cur.tsb < z.max),
  );

  const idxFromEvent = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    return Math.min(n - 1, Math.max(0, Math.round(((px - PADL) / (W - PADL - PADR)) * (n - 1))));
  };

  const monthTicks = days
    .map((d, i) => ({ d, i }))
    .filter(({ d }, k, arr) => d.d.slice(8) === "01" && k > 0 && arr.length - k > 8);

  const totalH = H1 + GAP + H2 + 16;
  return (
    <div>
      <Sub hint="Fitness = carico medio a 42 giorni, Fatica = a 7 giorni, Forma = Fitness − Fatica. Il carico viene dal cardio se c'è, altrimenti è stimato da durata, ritmo e dislivello.">
        Forma e fatica
      </Sub>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
        <span className="text-[color:var(--hmr-muted)]">{fmtDate(cur.d)}</span>
        <span style={{ color: CTL_COLOR }}>Fitness {cur.ctl}</span>
        <span style={{ color: ATL_COLOR }}>Fatica {cur.atl}</span>
        <span className="font-medium" style={{ color: zone?.color }}>
          Forma {cur.tsb > 0 ? "+" : ""}
          {cur.tsb} · {zone?.label}
        </span>
        {cur.load > 0 ? <span className="text-[color:var(--hmr-faint)]">carico del giorno {Math.round(cur.load)}</span> : null}
      </div>
      <svg
        viewBox={`0 0 ${W} ${totalH}`}
        className="h-auto w-full touch-pan-y select-none"
        role="img"
        aria-label={`Grafico di fitness, fatica e forma. Oggi: fitness ${days[n - 1].ctl}, fatica ${days[n - 1].atl}, forma ${days[n - 1].tsb}. Usa le frecce per scorrere i giorni.`}
        tabIndex={0}
        onPointerMove={(e) => setSel(idxFromEvent(e))}
        onPointerDown={(e) => setSel(idxFromEvent(e))}
        onPointerLeave={(e) => e.pointerType === "mouse" && setSel(null)}
        onBlur={() => setSel(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setSel(Math.max(0, (sel ?? n - 1) - (e.shiftKey ? 7 : 1)));
          else if (e.key === "ArrowRight") setSel(Math.min(n - 1, (sel ?? n - 1) + (e.shiftKey ? 7 : 1)));
          else if (e.key === "Home") setSel(0);
          else if (e.key === "End") setSel(n - 1);
          else if (e.key === "Escape") setSel(null);
          else return;
          e.preventDefault();
        }}
      >
        {/* fasce di forma */}
        {stats.fitness.zones.map((z: Zone) => {
          const lo = Math.max(z.min ?? g.tsbMin, g.tsbMin);
          const hi = Math.min(z.max ?? g.tsbMax, g.tsbMax);
          if (hi <= lo) return null;
          return (
            <rect key={z.zone + lo} x={PADL} width={W - PADL - PADR} y={g.y2(hi)} height={g.y2(lo) - g.y2(hi)} fill={z.color} opacity={0.16} />
          );
        })}
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PADL} x2={W - PADR} y1={g.y1(g.top * f)} y2={g.y1(g.top * f)} stroke="var(--hmr-border)" strokeWidth={0.5} />
            <text x={PADL - 4} y={g.y1(g.top * f) + 3} textAnchor="end" fontSize={9} fill="var(--hmr-faint)">
              {Math.round(g.top * f)}
            </text>
          </g>
        ))}
        {[-25, -10, 0, 20].map((v) => (
          <text key={v} x={PADL - 4} y={g.y2(v) + 3} textAnchor="end" fontSize={9} fill="var(--hmr-faint)">
            {v}
          </text>
        ))}
        <line x1={PADL} x2={W - PADR} y1={g.y2(0)} y2={g.y2(0)} stroke="var(--hmr-faint)" strokeWidth={0.6} strokeDasharray="3 3" />
        <path d={g.ctl} fill="none" stroke={CTL_COLOR} strokeWidth={2} strokeLinejoin="round" />
        <path d={g.atl} fill="none" stroke={ATL_COLOR} strokeWidth={1.5} strokeLinejoin="round" />
        <path d={g.tsb} fill="none" stroke="var(--hmr-text)" strokeWidth={1.5} strokeLinejoin="round" />
        {monthTicks.map(({ d, i }) => (
          <text key={d.d} x={x(i)} y={totalH - 3} textAnchor="middle" fontSize={9} fill="var(--hmr-faint)">
            {new Date(`${d.d}T00:00:00Z`).toLocaleDateString("it-IT", { month: "short", timeZone: "UTC" })}
          </text>
        ))}
        {sel != null ? (
          <g pointerEvents="none">
            <line x1={x(sel)} x2={x(sel)} y1={0} y2={H1 + GAP + H2} stroke="var(--hmr-text)" strokeWidth={0.8} opacity={0.6} />
            <circle cx={x(sel)} cy={g.y1(days[sel].ctl)} r={3} fill={CTL_COLOR} />
            <circle cx={x(sel)} cy={g.y1(days[sel].atl)} r={3} fill={ATL_COLOR} />
            <circle cx={x(sel)} cy={g.y2(days[sel].tsb)} r={3} fill="var(--hmr-text)" />
          </g>
        ) : null}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[color:var(--hmr-muted)]">
        {stats.fitness.zones
          .filter((z, i, a) => a.findIndex((o) => o.label === z.label) === i)
          .reverse()
          .map((z) => (
            <span key={z.zone} className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: z.color, opacity: 0.7 }} />
              {z.label}
            </span>
          ))}
      </div>
    </div>
  );
}

/* ------------------------------ Calendario ------------------------------ */

function Calendar({ stats }: { stats: TrainingStats }) {
  const [open, setOpen] = useState<string | null>(null);
  const CELL = 12;
  const GAP = 3;
  const STEP = CELL + GAP;
  const LEFT = 20;
  const TOP = 14;

  const g = useMemo(() => {
    const byDay = new Map(stats.calendar.map((c) => [c.d, c]));
    const max = Math.max(1, ...stats.calendar.map((c) => c.load));
    const today = new Date(stats.generated_at);
    const todayMs = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    const dow = (today.getUTCDay() + 6) % 7;
    const startMs = todayMs - dow * 86_400_000 - 51 * 7 * 86_400_000;
    const cells: { d: string; col: number; row: number; load: number }[] = [];
    const months: { col: number; label: string }[] = [];
    for (let col = 0; col < 52; col++) {
      for (let row = 0; row < 7; row++) {
        const ms = startMs + (col * 7 + row) * 86_400_000;
        if (ms > todayMs) continue;
        const d = new Date(ms).toISOString().slice(0, 10);
        cells.push({ d, col, row, load: byDay.get(d)?.load ?? 0 });
        if (row === 0 && d.slice(8) <= "07") {
          months.push({ col, label: new Date(ms).toLocaleDateString("it-IT", { month: "short", timeZone: "UTC" }) });
        }
      }
    }
    return { byDay, max, cells, months };
  }, [stats]);

  const day = open ? g.byDay.get(open) : null;
  const W = LEFT + 52 * STEP;
  const H = TOP + 7 * STEP;
  const total = stats.calendar.reduce((s, c) => s + c.activities.length, 0);

  return (
    <div>
      <Sub hint={`${total} attività nell'ultimo anno. La dimensione del quadratino segue il carico del giorno.`}>
        Calendario
      </Sub>
      <div className="overflow-x-auto pb-1">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full min-w-[520px]" role="group" aria-label="Calendario degli allenamenti, ultime 52 settimane">
          {g.months.map((m) => (
            <text key={m.col} x={LEFT + m.col * STEP} y={9} fontSize={9} fill="var(--hmr-faint)">
              {m.label}
            </text>
          ))}
          {["L", "M", "M", "G", "V", "S", "D"].map((l, i) =>
            i % 2 === 0 ? (
              <text key={i} x={0} y={TOP + i * STEP + 9} fontSize={9} fill="var(--hmr-faint)">
                {l}
              </text>
            ) : null,
          )}
          {g.cells.map((c) => {
            const cx = LEFT + c.col * STEP + CELL / 2;
            const cy = TOP + c.row * STEP + CELL / 2;
            if (c.load <= 0) {
              return <rect key={c.d} x={cx - 1.5} y={cy - 1.5} width={3} height={3} rx={1} fill="var(--hmr-border)" />;
            }
            const size = 4 + 8 * Math.sqrt(c.load / g.max);
            const selected = open === c.d;
            const act = g.byDay.get(c.d)!;
            return (
              <g key={c.d}>
                <rect
                  x={cx - size / 2}
                  y={cy - size / 2}
                  width={size}
                  height={size}
                  rx={2}
                  fill="var(--hmr-accent)"
                  opacity={0.35 + 0.65 * Math.sqrt(c.load / g.max)}
                  stroke={selected ? "var(--hmr-text)" : "none"}
                  strokeWidth={1.5}
                />
                <rect
                  x={cx - CELL / 2 - 1}
                  y={cy - CELL / 2 - 1}
                  width={CELL + 2}
                  height={CELL + 2}
                  fill="transparent"
                  role="button"
                  tabIndex={0}
                  aria-label={`${fmtDate(c.d)}: ${act.activities.length} attività, carico ${act.load}`}
                  className="cursor-pointer focus:outline-none focus-visible:stroke-[color:var(--hmr-text)]"
                  strokeWidth={1.5}
                  onClick={() => setOpen(selected ? null : c.d)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setOpen(selected ? null : c.d);
                    }
                  }}
                >
                  <title>{`${fmtDate(c.d)} · carico ${act.load}`}</title>
                </rect>
              </g>
            );
          })}
        </svg>
      </div>
      {day ? (
        <div className="mt-2 rounded-md border border-[color:var(--hmr-border)] p-2 text-xs" aria-live="polite">
          <div className="mb-1 font-medium">{fmtDate(day.d)}</div>
          <ul className="space-y-1">
            {day.activities.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-x-3">
                <span className="min-w-0 truncate">
                  {a.name || SPORT_LABEL[a.sport] || a.sport}
                  <span className="text-[color:var(--hmr-faint)]"> · {SPORT_LABEL[a.sport] ?? a.sport}</span>
                </span>
                <span className="text-[color:var(--hmr-muted)]">
                  {fmtKm(a.distance_m)} · +{a.elev_gain_m} m
                  {a.moving_time_s ? ` · ${fmtHours(a.moving_time_s)}` : ""} · carico {a.load}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------ Record ------------------------------ */

function Efforts({ stats }: { stats: TrainingStats }) {
  const missing = stats.coverage.total - stats.coverage.with_times;
  const fmtVal = (e: TrainingStats["efforts"][number], v: number) =>
    e.kind === "time" ? fmtDur(v) : `${Math.round(v)} m`;
  return (
    <div>
      <Sub hint="Calcolati sulle tracce salvate con una finestra mobile su distanza e tempo; i buchi GPS non contano.">
        Migliori prestazioni
      </Sub>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-[color:var(--hmr-muted)]">
            <tr>
              <th className="py-1 pr-2 font-normal">Prova</th>
              <th className="py-1 pr-2 font-normal">Record</th>
              <th className="py-1 font-normal">Quest&apos;anno</th>
            </tr>
          </thead>
          <tbody>
            {stats.efforts.map((e) => (
              <tr key={e.key} className="border-t border-[color:var(--hmr-border)]/60">
                <td className="py-1.5 pr-2">{e.label}</td>
                <td className="py-1.5 pr-2">
                  {e.best ? (
                    <>
                      <span className="font-medium tabular-nums">{fmtVal(e, e.best.value)}</span>
                      {e.is_pr_this_year ? (
                        <span className="ml-1.5 rounded bg-[color:var(--hmr-accent)] px-1 py-px text-[10px] font-bold text-[color:var(--hmr-accent-ink)]">
                          PR
                        </span>
                      ) : null}
                      <div className="text-[11px] text-[color:var(--hmr-faint)]">
                        {fmtTs(e.best.start_time)} · <span className="break-words">{e.best.name || "Attività"}</span>
                      </div>
                    </>
                  ) : (
                    <span className="text-[color:var(--hmr-faint)]">—</span>
                  )}
                </td>
                <td className="py-1.5 tabular-nums">
                  {e.best_year && !e.is_pr_this_year ? fmtVal(e, e.best_year.value) : e.is_pr_this_year ? "record" : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {missing > 0 ? (
        <p className="mt-1.5 text-[11px] leading-snug text-[color:var(--hmr-faint)]">
          Le prove a tempo servono tracce con orari (GPX/FIT): {missing} attività su {stats.coverage.total} non li hanno e
          vengono saltate. La salita singola funziona con la sola quota.
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------ Totali ------------------------------ */

function TotalsTable({ stats }: { stats: TrainingStats }) {
  const t = stats.totals;
  const rows: { key: string; label: string; cur: Totals; prev: Totals; prevFull: Totals }[] = [
    { key: "all", label: "Totale", cur: t.this_year, prev: t.last_year_same_period, prevFull: t.last_year },
    ...t.by_family.map((f) => ({ key: f.family, label: f.label, cur: f.this_year, prev: f.last_year_same_period, prevFull: f.last_year })),
  ];
  const weeks = stats.weekly;
  const maxLoad = Math.max(1, ...weeks.map((w) => w.load));
  return (
    <div>
      <Sub hint={`${t.year} fino a oggi, con variazione rispetto allo stesso periodo del ${t.year - 1}.`}>Totali per sport</Sub>
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[color:var(--hmr-muted)]">
        <span>
          Serie attuale: <b className="text-[color:var(--hmr-text)]">{stats.streak.current}</b> settimane
        </span>
        <span>
          Serie più lunga: <b className="text-[color:var(--hmr-text)]">{stats.streak.longest}</b>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-[color:var(--hmr-muted)]">
            <tr>
              <th className="py-1 pr-2 font-normal">Sport</th>
              <th className="py-1 pr-2 font-normal">Uscite</th>
              <th className="py-1 pr-2 font-normal">Distanza</th>
              <th className="py-1 pr-2 font-normal">Dislivello</th>
              <th className="py-1 pr-2 font-normal">Tempo</th>
              <th className="py-1 font-normal">vs {t.year - 1}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const dd = delta(r.cur.distance_m, r.prev.distance_m);
              return (
                <tr key={r.key} className={`border-t border-[color:var(--hmr-border)]/60 ${r.key === "all" ? "font-medium" : ""}`}>
                  <td className="py-1.5 pr-2">{r.label}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{r.cur.n}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{Math.round(r.cur.distance_m / 1000)} km</td>
                  <td className="py-1.5 pr-2 tabular-nums">{Math.round(r.cur.elev_gain_m).toLocaleString("it-IT")} m</td>
                  <td className="py-1.5 pr-2 tabular-nums">{fmtHours(r.cur.moving_time_s)}</td>
                  <td className="py-1.5 tabular-nums" style={{ color: dd.tone }} title={`${t.year - 1} intero: ${Math.round(r.prevFull.distance_m / 1000)} km`}>
                    {dd.text}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-4">
        <p className="mb-1 text-[11px] text-[color:var(--hmr-faint)]">Carico settimanale, ultime 26 settimane</p>
        <svg viewBox={`0 0 ${weeks.length * 10} 40`} className="h-12 w-full" role="img" aria-label="Carico settimanale">
          {weeks.map((w, i) => (
            <rect
              key={w.week}
              x={i * 10 + 1}
              width={8}
              y={40 - (w.load / maxLoad) * 38}
              height={Math.max(1, (w.load / maxLoad) * 38)}
              rx={1.5}
              fill="var(--hmr-accent)"
              opacity={w.load > 0 ? 0.85 : 0.2}
            >
              <title>{`Settimana del ${fmtDate(w.week)}: ${w.n} uscite, ${fmtKm(w.distance_m)}, carico ${w.load}`}</title>
            </rect>
          ))}
        </svg>
      </div>
    </div>
  );
}
