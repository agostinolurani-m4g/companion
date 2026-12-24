"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import { SPORTS, USER_ROUTE_ACTIVITIES } from "@/lib/sports";
import {
  MARGIN_OPTIONS,
  buildPlanMessage,
  formatWhenRome,
  parseLocalInput,
  parseTripPrefill,
  smsHref,
  toLocalInput,
  whatsappHref,
  type TripPlan,
} from "@/lib/safety/trip-plan";

export const CHECKIN_EVENT = "hmr:checkin";

export type TripContact = { name: string; phone?: string | null };

export type CheckinDto = {
  id: string;
  itinerary: string;
  sport: string;
  depart_at: number | null;
  due_at: number;
  overdue_at: number;
  margin_min: number;
  status: "active" | "overdue" | "done" | "cancelled";
  notified_at: number | null;
  email_sent: number;
  email_skipped: number;
};

type SavedRoute = { id: string; name: string; activity: string };

type Props = {
  /** Contatti di emergenza (solo quelli con telefono servono per l'SMS). */
  contacts?: TripContact[];
  /** Nome mostrato nel messaggio ("Ago: piano di uscita..."). */
  userName?: string;
  className?: string;
};

const inputCls =
  "w-full min-h-11 rounded-lg border border-[var(--hmr-border)] bg-[var(--hmr-surface)] px-3 text-[16px] text-[var(--hmr-text)] outline-none focus:border-[var(--hmr-accent)]";
const labelCls = "mb-1 block text-[13px] font-semibold text-[var(--hmr-muted)]";
const btn = "ui-btn min-h-11";

function isIos(): boolean {
  return typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent);
}

export default function V2TripPlan({ contacts = [], userName, className }: Props) {
  const [itinerary, setItinerary] = useState("");
  const [sport, setSport] = useState("");
  const [departLocal, setDepartLocal] = useState("");
  const [returnLocal, setReturnLocal] = useState("");
  const [companions, setCompanions] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [gear, setGear] = useState("");
  const [margin, setMargin] = useState<number>(60);
  const [routes, setRoutes] = useState<SavedRoute[]>([]);
  const [routeId, setRouteId] = useState("");
  const [active, setActive] = useState<CheckinDto | null>(null);
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/v2/safety/checkins", { cache: "no-store" });
      if (!r.ok) return;
      const j = (await r.json()) as { active: CheckinDto | null; email_configured: boolean };
      setActive(j.active);
      setEmailConfigured(j.email_configured);
    } catch {
      /* offline: il piano da inviare dal dispositivo funziona comunque */
    }
  }, []);

  // Arrivo da una gita ("Avvisa a casa"): piano già compilato con percorso, partenza e rientro stimato.
  useEffect(() => {
    const pre = parseTripPrefill(window.location.search);
    if (!pre) return;
    setItinerary(pre.itinerary);
    if (pre.sport) setSport(pre.sport);
    if (pre.routeId) setRouteId(pre.routeId);
    if (pre.departAt != null) setDepartLocal(toLocalInput(pre.departAt));
    if (pre.returnAt != null) setReturnLocal(toLocalInput(pre.returnAt));
    setTimeout(() => document.getElementById("piano-uscita")?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
  }, []);

  useEffect(() => {
    void refresh();
    fetch("/api/v2/routes?geometry=0", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { routes?: SavedRoute[] } | null) => setRoutes((j?.routes ?? []).slice(0, 100)))
      .catch(() => undefined);
    const on = () => void refresh();
    window.addEventListener(CHECKIN_EVENT, on);
    return () => window.removeEventListener(CHECKIN_EVENT, on);
  }, [refresh]);

  const returnAt = parseLocalInput(returnLocal);
  const departAt = parseLocalInput(departLocal);

  const plan: TripPlan | null = useMemo(() => {
    if (!itinerary.trim() || returnAt == null) return null;
    return { itinerary: itinerary.trim(), sport, departAt, returnAt, companions: companions.trim(), vehicle: vehicle.trim(), gear: gear.trim() };
  }, [itinerary, sport, departAt, returnAt, companions, vehicle, gear]);

  const message = plan ? buildPlanMessage(plan, { name: userName, marginMin: margin, now: Date.now() }) : "";
  const phones = contacts.map((c) => c.phone).filter((p): p is string => Boolean(p));

  function pickRoute(id: string) {
    setRouteId(id);
    const r = routes.find((x) => x.id === id);
    if (r) {
      setItinerary(r.name);
      if (r.activity in SPORTS) setSport(SPORTS[r.activity as keyof typeof SPORTS].label);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setMsg({ kind: "ok", text: "Messaggio copiato" });
    } catch {
      setMsg({ kind: "err", text: "Copia non riuscita: seleziona il testo qui sotto" });
    }
  }

  async function share() {
    try {
      if (navigator.share) await navigator.share({ text: message });
      else await copy();
    } catch {
      /* annullato dall'utente */
    }
  }

  async function arm() {
    if (returnAt == null) return setMsg({ kind: "err", text: "Indica il rientro previsto" });
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/v2/safety/checkins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itinerary, sport, departAt, returnAt, companions, vehicle, gear, marginMin: margin, routeId: routeId || undefined }),
      });
      const j = (await r.json()) as { error?: string };
      if (!r.ok) return setMsg({ kind: "err", text: j.error ?? "Impossibile creare il check-in" });
      setMsg({ kind: "ok", text: "Check-in attivo. Ricordati di confermare il rientro." });
      window.dispatchEvent(new Event(CHECKIN_EVENT));
      await refresh();
    } catch {
      setMsg({ kind: "err", text: "Serve la rete per attivare il check-in. Intanto puoi inviare il piano dal telefono." });
    } finally {
      setBusy(false);
    }
  }

  async function act(action: "done" | "extend" | "cancel", minutes?: number) {
    if (!active) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch(`/api/v2/safety/checkins/${active.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, minutes }),
      });
      const j = (await r.json()) as { error?: string };
      if (!r.ok) return setMsg({ kind: "err", text: j.error ?? "Operazione non riuscita" });
      window.dispatchEvent(new Event(CHECKIN_EVENT));
      await refresh();
      setMsg({ kind: "ok", text: action === "done" ? "Bentornato! Check-in chiuso." : action === "cancel" ? "Check-in annullato." : "Scadenza prorogata." });
    } catch {
      setMsg({ kind: "err", text: "Nessuna rete: riprova appena hai campo. Se non confermi, i contatti verranno avvisati." });
    } finally {
      setBusy(false);
    }
  }

  const now = Date.now();
  return (
    <section id="piano-uscita" className={`scroll-mt-4 ${className ?? ""}`} aria-label="Piano di uscita">
      <h2 className="text-[16px] font-semibold text-[var(--hmr-text)]">Lascia detto dove vai</h2>

      {active ? (
        <div
          className="mt-3 rounded-xl border p-3"
          style={{
            borderColor: active.status === "overdue" ? "var(--hmr-danger)" : "var(--hmr-border)",
            background: "var(--hmr-surface)",
          }}
        >
          <p className="flex items-center gap-2 text-[14px] font-semibold text-[var(--hmr-text)]">
            <Icon name={active.status === "overdue" ? "alert" : "clock"} size={18} />
            {active.status === "overdue" ? "Contatti avvisati: conferma di essere rientrato" : `Check-in attivo: rientro previsto ${formatWhenRome(active.due_at, now)}`}
          </p>
          <p className="mt-1 text-[13px] text-[var(--hmr-muted)]">
            {active.itinerary}. I contatti vengono avvisati alle {formatWhenRome(active.overdue_at, now)} se non confermi.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" className={`${btn} ui-btn-primary col-span-2 !min-h-[52px]`} disabled={busy} onClick={() => void act("done")}>
              Sono rientrato
            </button>
            <button type="button" className={btn} disabled={busy} onClick={() => void act("extend", 30)}>
              +30 min
            </button>
            <button type="button" className={btn} disabled={busy} onClick={() => void act("extend", 60)}>
              +1 h
            </button>
            <button type="button" className={`${btn} ui-btn-danger col-span-2 mt-2`} disabled={busy} onClick={() => void act("cancel")}>
              Annulla
            </button>
          </div>
        </div>
      ) : null}

      <div className="mt-3 grid gap-3">
        {routes.length > 0 ? (
          <div>
            <label className={labelCls} htmlFor="tp-route">Percorso salvato (opzionale)</label>
            <select id="tp-route" className={inputCls} value={routeId} onChange={(e) => pickRoute(e.target.value)}>
              <option value="">Scrivi a mano…</option>
              {routes.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
        ) : null}
        <div>
          <label className={labelCls} htmlFor="tp-itin">Itinerario</label>
          <textarea id="tp-itin" rows={2} maxLength={300} className={`${inputCls} py-2`} value={itinerary} onChange={(e) => setItinerary(e.target.value)} placeholder="Es. Grigna Settentrionale da Piani Resinelli, salita per la cresta" />
        </div>
        <div>
          <label className={labelCls} htmlFor="tp-sport">Sport</label>
          <select id="tp-sport" className={inputCls} value={sport} onChange={(e) => setSport(e.target.value)}>
            <option value="">—</option>
            {USER_ROUTE_ACTIVITIES.map((a) => (
              <option key={a} value={SPORTS[a].label}>{SPORTS[a].label}</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="tp-dep">Partenza</label>
            <input id="tp-dep" type="datetime-local" className={inputCls} value={departLocal} onChange={(e) => setDepartLocal(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="tp-ret">Rientro previsto</label>
            <input id="tp-ret" type="datetime-local" className={inputCls} value={returnLocal} min={toLocalInput(now)} onChange={(e) => setReturnLocal(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="tp-comp">Compagni</label>
          <input id="tp-comp" maxLength={200} className={inputCls} value={companions} onChange={(e) => setCompanions(e.target.value)} placeholder="Nomi e telefoni, se utili" />
        </div>
        <div>
          <label className={labelCls} htmlFor="tp-veh">Auto, targa, parcheggio (opzionale)</label>
          <input id="tp-veh" maxLength={200} className={inputCls} value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="tp-gear">Attrezzatura e note</label>
          <textarea id="tp-gear" rows={2} maxLength={500} className={`${inputCls} py-2`} value={gear} onChange={(e) => setGear(e.target.value)} placeholder="Colore giacca, ARTVA, bivacco previsto…" />
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-[var(--hmr-border)] p-3">
        <h3 className="text-[14px] font-semibold text-[var(--hmr-text)]">Invia il piano ai contatti</h3>
        <p className="mt-1 text-[12px] text-[var(--hmr-muted)]">Parte dal tuo telefono e funziona anche senza server.</p>
        {plan ? (
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--hmr-elev)] p-2 text-[12px] text-[var(--hmr-text)]">{message}</pre>
        ) : (
          <p className="mt-2 text-[12px] text-[var(--hmr-muted)]">Compila itinerario e rientro previsto per generare il messaggio.</p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <a
            className={`${btn} ${plan ? "" : "pointer-events-none opacity-40"}`}
            aria-disabled={!plan}
            href={plan ? smsHref(phones, message, isIos() ? "ios" : "android") : undefined}
          >
            SMS
          </a>
          <a
            className={`${btn} ${plan ? "" : "pointer-events-none opacity-40"}`}
            aria-disabled={!plan}
            href={plan ? whatsappHref(message, phones.length === 1 ? phones[0] : undefined) : undefined}
            target="_blank"
            rel="noopener noreferrer"
          >
            WhatsApp
          </a>
          <button type="button" className={btn} disabled={!plan} onClick={() => void share()}>Condividi</button>
          <button type="button" className={btn} disabled={!plan} onClick={() => void copy()}>Copia</button>
        </div>
      </div>

      {!active ? (
        <div className="mt-4 rounded-xl border border-[var(--hmr-border)] p-3">
          <h3 className="text-[14px] font-semibold text-[var(--hmr-text)]">Avvisami se non rientro</h3>
          <label className={`${labelCls} mt-2`} htmlFor="tp-margin">Margine dopo il rientro previsto</label>
          <select id="tp-margin" className={inputCls} value={margin} onChange={(e) => setMargin(Number(e.target.value))}>
            {MARGIN_OPTIONS.map((m) => (
              <option key={m} value={m}>{m === 60 ? "1 ora" : m === 120 ? "2 ore" : `${m} minuti`}</option>
            ))}
          </select>
          <button type="button" className={`${btn} ui-btn-primary mt-3 w-full`} disabled={busy || !plan} onClick={() => void arm()}>
            Attiva il check-in
          </button>
        </div>
      ) : null}

      {msg ? (
        <p role="status" className="mt-3 text-[13px]" style={{ color: msg.kind === "err" ? "var(--hmr-danger)" : "var(--hmr-accent)" }}>{msg.text}</p>
      ) : null}

      <ul className="mt-4 list-disc space-y-1 pl-5 text-[12px] text-[var(--hmr-muted)]">
        <li>Non è un servizio di soccorso: se non confermi il rientro avvisiamo i tuoi contatti, non i soccorritori. In emergenza chiama il 112.</li>
        <li>Per confermare il rientro serve la rete. Se rientri senza campo, conferma appena puoi: altrimenti i contatti verranno avvisati (meglio un falso allarme che nessun allarme).</li>
        <li>
          Le email partono solo se il server ha l&apos;email configurata
          {emailConfigured === false ? ": al momento NON lo è, quindi vengono avvisati solo i contatti che usano l'app." : emailConfigured ? " (configurata)." : "."}
        </li>
      </ul>
    </section>
  );
}
