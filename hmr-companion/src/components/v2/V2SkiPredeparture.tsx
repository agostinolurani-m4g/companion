"use client";

import { useEffect, useMemo, useState } from "react";
import { SKI_PREDEPARTURE } from "@/lib/content/ski-safety-content";

const STORAGE_KEY = "hmr:ski-predeparture:v1";

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Checklist pre-partenza per lo scialpinismo. Le spunte valgono solo per la giornata
 * (se ne ricorda lo stato sul dispositivo): ogni uscita va ricontrollata da capo.
 */
export default function V2SkiPredeparture() {
  const [done, setDone] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { day?: string; done?: Record<string, boolean> };
      if (parsed.day === todayLocal() && parsed.done) setDone(parsed.done);
    } catch {
      /* storage non disponibile: la checklist funziona comunque */
    }
  }, []);

  const toggle = (id: string) => {
    setDone((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ day: todayLocal(), done: next }));
      } catch {
        /* ignora */
      }
      return next;
    });
  };

  const reset = () => {
    setDone({});
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignora */
    }
  };

  const { total, checked } = useMemo(() => {
    const ids = SKI_PREDEPARTURE.flatMap((g) => g.items.map((i) => i.id));
    return { total: ids.length, checked: ids.filter((id) => done[id]).length };
  }, [done]);

  return (
    <div>
      <p className="text-[12.5px] text-[color:var(--hmr-muted)]" aria-live="polite">
        {checked} di {total} controlli fatti. {checked === total ? "Tutti i controlli sono stati spuntati: resta valida solo la valutazione sul posto." : "Non partire con controlli aperti."}
      </p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {SKI_PREDEPARTURE.map((g) => (
          <fieldset key={g.id} className="min-w-0">
            <legend className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">{g.title}</legend>
            <ul className="mt-1 space-y-1">
              {g.items.map((it) => (
                <li key={it.id}>
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-1 py-2 hover:bg-[color:var(--hmr-elev)]">
                    <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[color:var(--hmr-accent)]" checked={!!done[it.id]} onChange={() => toggle(it.id)} />
                    <span className="min-w-0 text-[13px] leading-snug">
                      {it.text}
                      {it.hint ? <span className="mt-0.5 block text-[12px] text-[color:var(--hmr-muted)]">{it.hint}</span> : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        ))}
      </div>
      <button type="button" onClick={reset} className="ui-btn ui-btn-sm ui-btn-ghost mt-3">
        Azzera i controlli
      </button>
    </div>
  );
}
