"use client";

import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import { CHECKIN_EVENT, type CheckinDto } from "@/components/v2/V2TripPlan";
import { formatTimeRome } from "@/lib/safety/trip-plan";

const POLL_MS = 60_000;

/** Banner del check-in di rientro, da montare nella shell. Invisibile se non c'è un check-in attivo. */
export default function V2CheckinBanner() {
  const [c, setC] = useState<CheckinDto | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/v2/safety/checkins", { cache: "no-store" });
      if (!r.ok) return;
      setC(((await r.json()) as { active: CheckinDto | null }).active);
      setNow(Date.now());
    } catch {
      /* offline: si tiene l'ultimo stato noto */
    }
  }, []);

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      if (!timer) timer = setInterval(() => void load(), POLL_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
    };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void load();
        start();
      } else stop();
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener(CHECKIN_EVENT, load);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener(CHECKIN_EVENT, load);
    };
  }, [load]);

  // Tick locale per far scattare il colore danger alla scadenza senza chiamare il server.
  useEffect(() => {
    if (!c) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [c]);

  async function act(action: "done" | "extend") {
    if (!c) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/v2/safety/checkins/${c.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "extend" ? { action, minutes: 30 } : { action }),
      });
      if (!r.ok) setErr("Operazione non riuscita");
      window.dispatchEvent(new Event(CHECKIN_EVENT));
    } catch {
      setErr("Nessuna rete: conferma appena puoi");
    } finally {
      setBusy(false);
    }
  }

  if (!c) return null;
  const late = c.status === "overdue" || now >= c.due_at;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
      style={{
        borderColor: late ? "var(--hmr-danger)" : "var(--hmr-border)",
        background: late ? "color-mix(in srgb, var(--hmr-danger) 14%, var(--hmr-surface))" : "var(--hmr-glass)",
        color: "var(--hmr-text)",
      }}
    >
      <Icon name={late ? "alert" : "clock"} size={18} />
      <span className="min-w-0 flex-1 text-[13px] font-semibold">
        {c.status === "overdue"
          ? "Contatti avvisati: conferma di essere rientrato"
          : late
            ? `Rientro previsto ${formatTimeRome(c.due_at)}: sei rientrato?`
            : `Rientro previsto ${formatTimeRome(c.due_at)}`}
        {err ? <span className="block text-[12px] font-normal" style={{ color: "var(--hmr-danger)" }}>{err}</span> : null}
      </span>
      <button type="button" className="ui-btn ui-btn-primary min-h-11" disabled={busy} onClick={() => void act("done")}>
        Sono rientrato
      </button>
      <button type="button" className="ui-btn min-h-11" disabled={busy} onClick={() => void act("extend")}>
        +30 min
      </button>
    </div>
  );
}
