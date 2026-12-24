"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { V2Waypoint } from "@/components/v2/V2PlanMap";
import Icon from "@/components/v2/ui/Icon";

type Props = {
  waypoints: V2Waypoint[];
  onReorder: (next: V2Waypoint[]) => void;
  onRemove: (index: number) => void;
  onSelect: (index: number) => void;
  selectedIndex: number | null;
};

function waypointRole(index: number, total: number): "start" | "end" | "via" | "single" {
  if (total === 1) return "single";
  if (index === 0) return "start";
  if (index === total - 1) return "end";
  return "via";
}

const ROLE_LABEL = { start: "Partenza", end: "Arrivo", via: "Tappa", single: "Partenza" } as const;

function fmtCoord(wp: V2Waypoint) {
  return `${wp.lat.toFixed(4)}, ${wp.lng.toFixed(4)}`;
}

type DragState = { from: number; dy: number; target: number };

function findScroller(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight) return n;
  }
  return null;
}

export default function V2WaypointList({ waypoints, onReorder, onRemove, onSelect, selectedIndex }: Props) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const listRef = useRef<HTMLOListElement | null>(null);
  const rowRefs = useRef<(HTMLLIElement | null)[]>([]);
  // Stato mutabile del trascinamento (non serve renderizzare a ogni movimento).
  const ds = useRef<{ from: number; startY: number; startScroll: number; y: number; scroller: HTMLElement | null } | null>(null);
  const dragging = drag != null;

  const recompute = useCallback(() => {
    const d = ds.current;
    if (!d) return;
    const scrolled = d.scroller ? d.scroller.scrollTop - d.startScroll : 0;
    let target = 0;
    rowRefs.current.forEach((row, i) => {
      if (!row || i === d.from) return;
      const r = row.getBoundingClientRect();
      if (r.top + r.height / 2 < d.y) target += 1;
    });
    setDrag({ from: d.from, dy: d.y - d.startY + scrolled, target });
  }, []);

  // Auto-scroll del contenitore quando il dito è vicino ai bordi.
  useEffect(() => {
    if (!dragging) return;
    let raf = 0;
    const tick = () => {
      const d = ds.current;
      if (d?.scroller) {
        const r = d.scroller.getBoundingClientRect();
        const zone = 56;
        let step = 0;
        if (d.y < r.top + zone) step = -Math.ceil(((r.top + zone - d.y) / zone) * 12);
        else if (d.y > r.bottom - zone) step = Math.ceil(((d.y - (r.bottom - zone)) / zone) * 12);
        if (step) {
          const before = d.scroller.scrollTop;
          d.scroller.scrollTop += step;
          if (d.scroller.scrollTop !== before) recompute();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [dragging, recompute]);

  if (waypoints.length === 0) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-dashed border-[color:var(--hmr-border)] px-3 py-3.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[color:var(--hmr-accent-dim)] text-[color:var(--hmr-accent)]">
          <Icon name="pin" size={18} />
        </span>
        <div className="text-[12.5px] leading-snug">
          <p className="font-semibold">Tocca la mappa per iniziare</p>
          <p className="text-[color:var(--hmr-muted)]">Il primo punto è la partenza, poi aggiungi tappe e arrivo.</p>
        </div>
      </div>
    );
  }

  const move = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= waypoints.length || to >= waypoints.length) return;
    const next = [...waypoints];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onReorder(next);
  };

  const endDrag = (commit: boolean) => {
    const d = ds.current;
    const cur = drag;
    ds.current = null;
    setDrag(null);
    if (commit && d && cur) move(d.from, cur.target);
  };

  const onHandleDown = (e: React.PointerEvent<HTMLButtonElement>, i: number) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const scroller = findScroller(listRef.current);
    ds.current = { from: i, startY: e.clientY, startScroll: scroller?.scrollTop ?? 0, y: e.clientY, scroller };
    setDrag({ from: i, dy: 0, target: i });
  };

  const onHandleMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!ds.current) return;
    ds.current.y = e.clientY;
    recompute();
  };

  return (
    <ol ref={listRef} className="relative">
      {waypoints.length > 1 ? (
        <span
          aria-hidden
          className="absolute bottom-5 left-[67px] top-5 w-[2px] rounded bg-gradient-to-b from-[#3f8f86] via-[color:var(--hmr-border)] to-[#7d6bc4]"
        />
      ) : null}
      {waypoints.map((wp, i) => {
        const role = waypointRole(i, waypoints.length);
        const selected = selectedIndex === i;
        const isDragged = drag?.from === i;
        const showLine = drag != null && drag.target !== drag.from && drag.target === i;
        const lineAtBottom = drag != null && drag.target > drag.from;
        return (
          <li
            key={`${i}-${wp.lng.toFixed(5)}-${wp.lat.toFixed(5)}`}
            ref={(el) => {
              rowRefs.current[i] = el;
            }}
            style={isDragged ? { transform: `translateY(${drag.dy}px)` } : undefined}
            className={`group relative flex items-center gap-2 rounded-xl py-1 pr-1 motion-reduce:transition-none ${
              isDragged
                ? "z-20 bg-[color:var(--hmr-elev)] shadow-[var(--hmr-shadow)]"
                : `transition-colors ${selected ? "bg-[color:var(--hmr-accent-dim)]" : "hover:bg-[color:var(--hmr-elev)]/70"}`
            }`}
          >
            {showLine ? (
              <span
                aria-hidden
                className={`pointer-events-none absolute inset-x-1 z-30 h-[3px] rounded bg-[color:var(--hmr-accent)] ${
                  lineAtBottom ? "-bottom-[2px]" : "-top-[2px]"
                }`}
              />
            ) : null}
            <button
              type="button"
              aria-label={`Trascina per riordinare tappa ${i + 1}`}
              onPointerDown={(e) => onHandleDown(e, i)}
              onPointerMove={onHandleMove}
              onPointerUp={() => endDrag(true)}
              onPointerCancel={() => endDrag(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && ds.current) endDrag(false);
              }}
              style={{ touchAction: "none" }}
              className={`grid h-11 w-11 shrink-0 select-none place-items-center rounded-lg text-[color:var(--hmr-faint)] ${
                isDragged ? "cursor-grabbing text-[color:var(--hmr-accent)]" : "cursor-grab"
              }`}
            >
              <Icon name="grip" size={18} />
            </button>
            <span
              className={`relative z-10 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
                role === "via"
                  ? "border-2 border-[color:var(--hmr-text)] bg-[color:var(--hmr-surface)] text-[color:var(--hmr-text)]"
                  : "text-white"
              }`}
              style={role === "start" || role === "single" ? { background: "#3f8f86" } : role === "end" ? { background: "#7d6bc4" } : undefined}
            >
              {i + 1}
            </span>
            <button type="button" className="min-h-[44px] min-w-0 flex-1 py-1 text-left" onClick={() => onSelect(i)}>
              <span className="block truncate text-[13px] font-semibold">{wp.label || ROLE_LABEL[role]}</span>
              <span className="block truncate text-[11px] text-[color:var(--hmr-faint)]">
                {wp.label ? ROLE_LABEL[role] : fmtCoord(wp)}
              </span>
            </button>
            <div className="flex shrink-0 items-center opacity-100 transition-opacity lg:opacity-60 lg:group-hover:opacity-100">
              <button
                type="button"
                onClick={() => move(i, i - 1)}
                disabled={i === 0}
                className="ui-icon-btn !rounded-lg"
                aria-label={`Sposta su tappa ${i + 1}`}
              >
                <Icon name="chevronUp" size={15} />
              </button>
              <button
                type="button"
                onClick={() => move(i, i + 1)}
                disabled={i === waypoints.length - 1}
                className="ui-icon-btn !rounded-lg"
                aria-label={`Sposta giù tappa ${i + 1}`}
              >
                <Icon name="chevronDown" size={15} />
              </button>
              <button
                type="button"
                onClick={() => onRemove(i)}
                className="ui-icon-btn !rounded-lg hover:!text-[color:var(--hmr-danger)] active:!text-[color:var(--hmr-danger)]"
                aria-label={`Elimina tappa ${i + 1}`}
              >
                <Icon name="x" size={15} />
              </button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
