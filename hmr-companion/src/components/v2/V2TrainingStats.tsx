"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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

// Token del tema (contrasto >= 3:1 su superficie in scuro e chiaro); le serie si
// distinguono anche per tratteggio.
const CTL_COLOR = "var(--hmr-accent)";
const ATL_COLOR = "var(--hmr-accent-2)";
const TSB_COLOR = "var(--hmr-text)";
const CTL_DASH: string | undefined = undefined;
const ATL_DASH = "6 3";
const TSB_DASH = "2 3";

/** Larghezza reale del contenitore: il viewBox usa 1 unita = 1px, cosi il testo SVG resta a dimensione reale. */
function useWidth(initial = 340) {
  const [w, setW] = useState(initial);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, Math.max(240, w)] as const;
}

function LineKey({ color, dash }: { color: string; dash?: string }) {
  return (
    <svg width={20} height={8} aria-hidden="true" className="inline-block shrink-0">
      <line x1={0} x2={20} y1={4} y2={4} stroke={color} strokeWidth={2} strokeDasharray={dash} />
    </svg>
  );
}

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
      {hint ? <p className="mt-0.5 text-[11px] leading-snug text-[color:var(--hmr-muted)]">{hint}</p> : null}
    </div>
  );
}

/* ------------------------------ Forma ------------------------------ */

function FitnessChart({ stats }: { stats: TrainingStats }) {
  const days = stats.fitness.days;
  const [sel, setSel] = useState<number | null>(null);
  const [wrapRef, W] = useWidth();
  const FS = 11;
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
  }, [days, W]);

  const cur = sel != null ? days[sel] : days[n - 1];
  const zone = stats.fitness.zones.find(
    (z) => (z.min == null || cur.tsb >= z.min) && (z.max == null || cur.tsb < z.max),
  );

  const idxFromEvent = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    return Math.min(n - 1, Math.max(0, Math.round(((px - PADL) / (W - PADL - PADR)) * (n - 1))));
  };

  const MIN_TICK = 36;
  const monthTicks = days
    .map((d, i) => ({ d, i }))
    .filter(({ d }, k, arr) => d.d.slice(8) === "01" && k > 0 && arr.length - k > 8)
    .reduce<{ d: (typeof days)[number]; i: number }[]>((kept, t, k, all) => {
      const last = kept[kept.length - 1];
      if (!last || x(t.i) - x(last.i) >= MIN_TICK) kept.push(t);
      else if (k === all.length - 1) {
        kept.pop(); // tieni l'ultimo, scarta quello che lo copre
        const prev = kept[kept.length - 1];
        if (!prev || x(t.i) - x(prev.i) >= MIN_TICK) kept.push(t);
      }
      return kept;
    }, []);
  const tsbLabels: number[] = [];
  for (const v of [0, 20, -25, -10]) {
    if (tsbLabels.every((o) => Math.abs(g.y2(o) - g.y2(v)) >= 14)) tsbLabels.push(v);
  }

  const totalH = H1 + GAP + H2 + 20;
  return (
    <div>
      <Sub hint="Fitness = carico medio a 42 giorni, Fatica = a 7 giorni, Forma = Fitness − Fatica. Il carico viene dal cardio se c'è, altrimenti è stimato da durata, ritmo e dislivello.">
        Forma e fatica
      </Sub>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
        <span className="text-[color:var(--hmr-muted)]">{fmtDate(cur.d)}</span>
        <span className="inline-flex items-center gap-1.5" style={{ color: CTL_COLOR }}>
          <LineKey color={CTL_COLOR} dash={CTL_DASH} />
          Fitness {cur.ctl}
        </span>
        <span className="inline-flex items-center gap-1.5" style={{ color: ATL_COLOR }}>
          <LineKey color={ATL_COLOR} dash={ATL_DASH} />
          Fatica {cur.atl}
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: zone?.color }}>
          <LineKey color={TSB_COLOR} dash={TSB_DASH} />
          Forma {cur.tsb > 0 ? "+" : ""}
          {cur.tsb} · {zone?.label}
        </span>
        {cur.load > 0 ? <span className="text-[color:var(--hmr-muted)]">carico del giorno {Math.round(cur.load)}</span> : null}
      </div>
      <div ref={wrapRef}>
      <svg
        viewBox={`0 0 ${W} ${totalH}`}
        width={W}
        height={totalH}
        className="block touch-pan-y select-none"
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
            <text x={PADL - 4} y={g.y1(g.top * f) + 4} textAnchor="end" fontSize={FS} fill="var(--hmr-faint)">
              {Math.round(g.top * f)}
            </text>
          </g>
        ))}
        {tsbLabels.map((v) => (
          <text key={v} x={PADL - 4} y={g.y2(v) + 4} textAnchor="end" fontSize={FS} fill="var(--hmr-faint)">
            {v}
          </text>
        ))}
        <line x1={PADL} x2={W - PADR} y1={g.y2(0)} y2={g.y2(0)} stroke="var(--hmr-faint)" strokeWidth={0.6} strokeDasharray="3 3" />
        <path d={g.ctl} fill="none" stroke={CTL_COLOR} strokeWidth={2} strokeDasharray={CTL_DASH} strokeLinejoin="round" />
        <path d={g.atl} fill="none" stroke={ATL_COLOR} strokeWidth={2} strokeDasharray={ATL_DASH} strokeLinejoin="round" />
        <path d={g.tsb} fill="none" stroke={TSB_COLOR} strokeWidth={2} strokeDasharray={TSB_DASH} strokeLinecap="round" strokeLinejoin="round" />
        {monthTicks.map(({ d, i }) => (
          <text key={d.d} x={x(i)} y={totalH - 5} textAnchor="middle" fontSize={FS} fill="var(--hmr-faint)">
            {new Date(`${d.d}T00:00:00Z`).toLocaleDateString("it-IT", { month: "short", timeZone: "UTC" })}
          </text>
        ))}
        {sel != null ? (
          <g pointerEvents="none">
            <line x1={x(sel)} x2={x(sel)} y1={0} y2={H1 + GAP + H2} stroke="var(--hmr-text)" strokeWidth={0.8} opacity={0.6} />
            <circle cx={x(sel)} cy={g.y1(days[sel].ctl)} r={4} fill={CTL_COLOR} />
            <circle cx={x(sel)} cy={g.y1(days[sel].atl)} r={4} fill={ATL_COLOR} />
            <circle cx={x(sel)} cy={g.y2(days[sel].tsb)} r={4} fill={TSB_COLOR} />
          </g>
        ) : null}
      </svg>
      </div>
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
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);
  const CELL = 12;
  const GAP = 3;
  const STEP = CELL + GAP;
  const LEFT = 22;
  const TOP = 16;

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

  const downRef = useRef<{ x: number; y: number; id: number } | null>(null);
  const activeDays = useMemo(() => g.cells.filter((c) => c.load > 0), [g]);
  const selCell = open ? activeDays.find((c) => c.d === open) : undefined;
  const selIdx = open ? activeDays.findIndex((c) => c.d === open) : -1;
  // Giorno con attività più vicino al punto toccato (entro ~2 celle): non serve centrare il quadratino.
  const nearest = (e: React.PointerEvent<SVGSVGElement>): string | null => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return null;
    const k = W / r.width;
    const px = (e.clientX - r.left) * k;
    const py = (e.clientY - r.top) * k;
    let best: string | null = null;
    let bd = (STEP * 2) ** 2;
    for (const c of activeDays) {
      const dx = LEFT + c.col * STEP + CELL / 2 - px;
      const dy = TOP + c.row * STEP + CELL / 2 - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < bd) {
        bd = d2;
        best = c.d;
      }
    }
    return best;
  };
  const step = (dir: 1 | -1) => {
    const i = selIdx < 0 ? (dir === 1 ? 0 : activeDays.length - 1) : selIdx + dir;
    const t = activeDays[i];
    if (t) setOpen(t.d);
  };

  return (
    <div>
      <Sub hint={`${total} attività nell'ultimo anno. La dimensione del quadratino segue il carico del giorno.`}>
        Calendario
      </Sub>
      <div ref={scrollRef} className="overflow-x-auto overscroll-x-contain pb-1">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full min-w-[800px]"
          style={{ touchAction: "pan-x pan-y" }}
          role="group"
          aria-label="Calendario degli allenamenti, ultime 52 settimane"
          onPointerDown={(e) => {
            downRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          }}
          onPointerCancel={() => {
            downRef.current = null;
          }}
          onPointerUp={(e) => {
            const s = downRef.current;
            downRef.current = null;
            // Tocco = dito fermo entro 8px; altrimenti era uno scroll (il browser invia pointercancel).
            if (!s || s.id !== e.pointerId || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) return;
            const hit = nearest(e);
            if (hit) setOpen((cur) => (cur === hit && e.pointerType === "mouse" ? null : hit));
          }}
        >
          {g.months.map((m) => (
            <text key={m.col} x={LEFT + m.col * STEP} y={11} fontSize={11} fill="var(--hmr-faint)">
              {m.label}
            </text>
          ))}
          {["L", "M", "M", "G", "V", "S", "D"].map((l, i) => (
            <text key={i} x={0} y={TOP + i * STEP + 10} fontSize={11} fill="var(--hmr-faint)">
              {l}
            </text>
          ))}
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
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setOpen(selected ? null : c.d);
                    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                      e.preventDefault();
                      step(e.key === "ArrowRight" ? 1 : -1);
                    }
                  }}
                >
                  <title>{`${fmtDate(c.d)} · carico ${act.load}`}</title>
                </rect>
              </g>
            );
          })}
          {selCell ? (
            <rect
              x={LEFT + selCell.col * STEP - 1.5}
              y={TOP + selCell.row * STEP - 1.5}
              width={CELL + 3}
              height={CELL + 3}
              rx={3}
              fill="none"
              stroke="var(--hmr-text)"
              strokeWidth={2}
              pointerEvents="none"
            />
          ) : null}
        </svg>
      </div>
      {day ? (
        <div className="mt-2 rounded-md border border-[color:var(--hmr-border)] p-2.5 text-[12px]" aria-live="polite">
          <div className="mb-1 flex items-center justify-between gap-2">
            <button
              type="button"
              className="ui-icon-btn h-11 w-11"
              aria-label="Giorno precedente con attività"
              disabled={selIdx <= 0}
              onClick={() => step(-1)}
            >
              <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <div className="min-w-0 text-center text-[13px] font-medium">{fmtDate(day.d)}</div>
            <button
              type="button"
              className="ui-icon-btn h-11 w-11"
              aria-label="Giorno successivo con attività"
              disabled={selIdx < 0 || selIdx >= activeDays.length - 1}
              onClick={() => step(1)}
            >
              <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          </div>
          <ul className="space-y-1">
            {day.activities.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-x-3">
                <span className="min-w-0 truncate">
                  {a.name || SPORT_LABEL[a.sport] || a.sport}
                  <span className="text-[color:var(--hmr-muted)]"> · {SPORT_LABEL[a.sport] ?? a.sport}</span>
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
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="w-full min-w-[420px] text-left text-xs">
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
                        <span className="ml-1.5 rounded bg-[color:var(--hmr-accent)] px-1 py-px text-[11px] font-bold text-[color:var(--hmr-accent-ink)]">
                          PR
                        </span>
                      ) : null}
                      <div className="text-[11px] text-[color:var(--hmr-muted)]">
                        {fmtTs(e.best.start_time)} · <span className="break-words">{e.best.name || "Attività"}</span>
                      </div>
                    </>
                  ) : (
                    <span className="text-[color:var(--hmr-muted)]">—</span>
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
        <p className="mt-1.5 text-[11px] leading-snug text-[color:var(--hmr-muted)]">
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
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="w-full min-w-[420px] text-left text-xs">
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
        <p className="mb-1 text-[11px] text-[color:var(--hmr-muted)]">Carico settimanale, ultime 26 settimane</p>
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
