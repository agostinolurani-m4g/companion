"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { FIELD_REPORT_KINDS, REPORT_KIND_LABELS, type FieldReportKind } from "@/lib/field-reports";
import { fetchJson } from "@/lib/fetch-json";
import Icon from "@/components/v2/ui/Icon";
import {
  AVALANCHE_DANGER_SCALE,
  AVALANCHE_SCALE_NOTE,
  CALL_SCRIPT,
  checklistForSport,
  EMERGENCY_NUMBERS,
  RESCUE_TIPS,
  SAFETY_SOURCES,
} from "@/lib/content/safety";
import { SKI_AVALANCHE_RESCUE, SKI_AVALANCHE_RESCUE_INTRO } from "@/lib/content/ski-safety-content";
import { AVALANCHE_LEGEND } from "@/lib/ski-overlays";
import { SKI_SAFETY_DISCLAIMER } from "@/lib/ski-safety";
import V2SkiPredeparture from "@/components/v2/V2SkiPredeparture";
import V2EmergencyContacts from "@/components/v2/V2EmergencyContacts";
import V2TripPlan from "@/components/v2/V2TripPlan";
import { readCachedContacts, toDMSPair, type CachedContact } from "@/lib/emergency";
import { PLANNER_ACTIVITIES, SPORTS, type UserRouteActivity } from "@/lib/sports";

type Props = {
  isAdmin?: boolean;
  username?: string;
};

type ReportRow = {
  id: string;
  kind: FieldReportKind;
  kind_label: string;
  description: string;
  status: string;
  verified: boolean;
  confirmation_count: number;
  created_at: number;
};

type Fix = { lat: number; lng: number; acc: number; alt: number | null };

function relTime(ms: number): string {
  const diff = Date.now() - ms;
  const min = Math.round(diff / 60_000);
  if (min < 1) return "adesso";
  if (min < 60) return `${min} min fa`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h fa`;
  const d = Math.round(h / 24);
  return d === 1 ? "ieri" : `${d} giorni fa`;
}

function EmergencyCard() {
  const [fix, setFix] = useState<Fix | null>(null);
  const [state, setState] = useState<"idle" | "locating" | "error">("idle");
  const [copied, setCopied] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const locate = () => {
    if (!("geolocation" in navigator)) {
      setState("error");
      return;
    }
    setState("locating");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setFix({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), alt: p.coords.altitude });
        setState("idle");
      },
      () => setState("error"),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 },
    );
  };

  const text = fix
    ? `Posizione: ${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)} (${toDMSPair(fix.lat, fix.lng)})` +
      `${fix.alt != null ? ` · quota ${Math.round(fix.alt)} m` : ""} · precisione ±${fix.acc} m`
    : "";

  const copy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard non disponibile */
    }
  };

  const mapLink = fix ? `https://www.openstreetmap.org/?mlat=${fix.lat.toFixed(5)}&mlon=${fix.lng.toFixed(5)}#map=16/${fix.lat.toFixed(5)}/${fix.lng.toFixed(5)}` : "";

  const share = async () => {
    if (!fix) return;
    const message = `${text}
${mapLink}`;
    setShareNote(null);
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: "La mia posizione", text: message });
        return;
      }
    } catch (e) {
      // L'utente ha annullato la condivisione: niente da fare.
      if (e instanceof DOMException && e.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(message);
      setShareNote("Condivisione non disponibile: posizione e link copiati.");
    } catch {
      setShareNote("Impossibile condividere: leggi le coordinate qui sopra e comunicale a voce.");
    }
  };

  return (
    <section className="overflow-hidden rounded-lg border border-[color:var(--hmr-border)] border-l-4 border-l-[color:var(--hmr-accent)] bg-[color:var(--hmr-surface)]">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">Emergenza in montagna</p>
          <p className="text-[13px] text-[color:var(--hmr-muted)]">
            Numero unico europeo 112: chiedi del Soccorso Alpino e comunica la tua posizione. Mostra le coordinate prima di chiamare: senza campo,
            spostati più in alto o in un punto aperto e prova comunque a chiamare. L&apos;app non chiama i soccorsi al posto tuo.
          </p>
        </div>
        <div className="grid w-full grid-cols-2 gap-2">
          <a href="tel:112" className="ui-btn !min-h-[52px] !border-[#c62828] !bg-[#c62828] !text-white">
            Chiama 112
          </a>
          <Link href="/v2/sos" className="ui-btn !min-h-[52px]">
            Pagina SOS completa
          </Link>
        </div>
      </div>
      <div className="border-t border-[color:var(--hmr-border)] px-4 py-3">
        {fix ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="break-words font-mono text-[16px] font-semibold tabular-nums">
                {fix.lat.toFixed(5)}, {fix.lng.toFixed(5)}
              </p>
              <p className="text-[12px] text-[color:var(--hmr-muted)]">
                {toDMSPair(fix.lat, fix.lng)}
                {fix.alt != null ? ` · ${Math.round(fix.alt)} m` : ""} · ±{fix.acc} m
              </p>
            </div>
            <button type="button" onClick={() => void share()} className="ui-btn">
              Condividi posizione
            </button>
            <button type="button" onClick={() => void copy()} className="ui-btn">
              {copied ? "Copiata ✓" : "Copia posizione"}
            </button>
            <button type="button" onClick={locate} className="ui-btn ui-btn-sm ui-btn-ghost" aria-label="Aggiorna posizione">
              <Icon name="locate" size={15} />
            </button>
            {shareNote ? (
              <p className="w-full text-[12px] text-[color:var(--hmr-muted)]" role="status">
                {shareNote}
              </p>
            ) : null}
          </div>
        ) : (
          <button type="button" onClick={locate} className="ui-btn ui-btn-sm" disabled={state === "locating"}>
            <Icon name="locate" size={15} className={state === "locating" ? "animate-pulse" : ""} />
            {state === "locating" ? "Rilevo la posizione…" : state === "error" ? "Posizione non disponibile · riprova" : "Mostra le mie coordinate"}
          </button>
        )}
      </div>
    </section>
  );
}

function InfoSection({ title, children, defaultOpen = false }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="ui-card group p-0" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-[15px] font-semibold">
        {title}
        <span className="text-[color:var(--hmr-muted)] transition-transform group-open:rotate-180">⌄</span>
      </summary>
      <div className="border-t border-[color:var(--hmr-border)] px-4 py-3 text-[13px]">{children}</div>
    </details>
  );
}

function CallGuide() {
  return (
    <InfoSection title="Come chiamare i soccorsi e cosa dire">
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {EMERGENCY_NUMBERS.map((n) => (
          <li key={`${n.number}-${n.where}`} className="flex gap-2.5">
            <a href={`tel:${n.number}`} className="inline-flex min-h-[44px] min-w-[56px] items-center font-mono text-[16px] font-bold text-[color:var(--hmr-accent)]">
              {n.number}
            </a>
            <span className="min-w-0">
              <span className="font-medium">{n.label}</span>
              <span className="text-[color:var(--hmr-muted)]"> · {n.where}</span>
              {n.note ? <span className="block text-[12px] text-[color:var(--hmr-muted)]">{n.note}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">Cosa dire</p>
      <ol className="mt-1.5 grid gap-1.5">
        {CALL_SCRIPT.map((c, i) => (
          <li key={c.title} className="flex gap-2.5">
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color:var(--hmr-accent-dim)] text-[11px] font-bold text-[color:var(--hmr-accent)]">
              {i + 1}
            </span>
            <span>
              <b>{c.title}.</b> <span className="text-[color:var(--hmr-muted)]">{c.detail}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">Da sapere</p>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[color:var(--hmr-muted)]">
        {RESCUE_TIPS.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </InfoSection>
  );
}

const CHECKLIST_SPORTS: UserRouteActivity[] = ["ski", ...PLANNER_ACTIVITIES];

function GearChecklist() {
  const [sport, setSport] = useState<UserRouteActivity>("hike");
  const groups = checklistForSport(sport);
  return (
    <InfoSection title="Checklist materiale">
      <div className="ui-no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1">
        {CHECKLIST_SPORTS.map((id) => (
          <button key={id} type="button" className="ui-chip" aria-pressed={sport === id} onClick={() => setSport(id)}>
            {SPORTS[id].shortLabel}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {groups.map((g) => (
          <div key={g.id}>
            <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--hmr-muted)]">{g.title}</p>
            <ul className="mt-1 space-y-1">
              {g.items.map((it) => (
                <li key={it} className="flex gap-2">
                  <span className="text-[color:var(--hmr-accent)]">✓</span>
                  <span>{it}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </InfoSection>
  );
}

function DangerScale() {
  return (
    <InfoSection title="Scala europea del pericolo valanghe">
      <ul className="grid gap-2">
        {AVALANCHE_DANGER_SCALE.map((d) => {
          const color = AVALANCHE_LEGEND.find((l) => l.level === d.level)?.color ?? "transparent";
          return (
            <li key={d.level} className="flex gap-3">
              <span
                className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-black/20 text-[14px] font-bold text-white"
                style={{ background: color }}
              >
                {d.level}
              </span>
              <span className="min-w-0">
                <b>{d.name}</b>
                <span className="block text-[12.5px] text-[color:var(--hmr-muted)]">
                  {d.snowpack} {d.triggering}
                </span>
                <span className="block text-[13px]">{d.advice}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[12px] text-[color:var(--hmr-muted)]">{AVALANCHE_SCALE_NOTE}</p>
    </InfoSection>
  );
}

function SkiSafetySection() {
  return (
    <>
      <InfoSection title="Scialpinismo: prima di partire" defaultOpen>
        <V2SkiPredeparture />
        <p className="mt-3 text-[12px] text-[color:var(--hmr-muted)]">{SKI_SAFETY_DISCLAIMER}</p>
      </InfoSection>
      <InfoSection title="Valanga: ricerca di un compagno sepolto">
        <p className="text-[color:var(--hmr-muted)]">{SKI_AVALANCHE_RESCUE_INTRO}</p>
        <ol className="mt-2 grid gap-1.5">
          {SKI_AVALANCHE_RESCUE.map((c, i) => (
            <li key={c.title} className="flex gap-2.5">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color:var(--hmr-accent-dim)] text-[11px] font-bold text-[color:var(--hmr-accent)]">
                {i + 1}
              </span>
              <span>
                <b>{c.title}.</b> <span className="text-[color:var(--hmr-muted)]">{c.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      </InfoSection>
    </>
  );
}

function SafetyInfo() {
  return (
    <div className="mt-4 grid gap-2">
      <SkiSafetySection />
      <CallGuide />
      <GearChecklist />
      <DangerScale />
      <p className="text-[12px] text-[color:var(--hmr-muted)]">
        Indicazioni generali, non sostituiscono formazione e bollettini ufficiali. Fonti:{" "}
        {SAFETY_SOURCES.map((src, i) => (
          <span key={src.url}>
            {i > 0 ? " · " : ""}
            <a href={src.url} target="_blank" rel="noreferrer" className="underline">
              {src.label}
            </a>
          </span>
        ))}
      </p>
    </div>
  );
}

export default function V2Safety(_props: Props) {
  const [mine, setMine] = useState<ReportRow[]>([]);
  const [kindFilter, setKindFilter] = useState<FieldReportKind | "all">("all");
  const [loading, setLoading] = useState(true);
  const [contacts, setContacts] = useState<CachedContact[]>([]);

  // Contatti per l'SMS del piano di uscita: cache locale subito, poi aggiornati da V2EmergencyContacts (API).
  useEffect(() => {
    setContacts(readCachedContacts());
  }, []);
  const tripContacts = contacts.filter((c) => c.phone).map((c) => ({ name: c.name, phone: c.phone }));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchJson<{ reports: ReportRow[] }>("/api/v2/reports");
      setMine(data.reports);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = mine.filter((r) => kindFilter === "all" || r.kind === kindFilter);
  const kindsPresent = new Set(mine.map((r) => r.kind));

  return (
    <div className="v2-page">
      <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-6 lg:pt-10">
        <p className="ui-eyebrow">Sicurezza</p>
        <h1 className="mt-1 text-[26px] font-bold tracking-tight">In montagna, informati</h1>
        <p className="mt-1 text-[14px] text-[color:var(--hmr-muted)]">
          Segnalazioni della community con scadenza e conferme. Segnala pericoli direttamente dalla mappa.
        </p>

        <div className="mt-6">
          <EmergencyCard />
        </div>

        <div className="mt-4">
          <V2EmergencyContacts onChange={setContacts} />
        </div>

        <section className="mt-6" aria-labelledby="trip-plan-title">
          <h2 id="trip-plan-title" className="text-[16px] font-bold">
            Prima di partire: lascia detto dove vai
          </h2>
          <p className="mt-1 text-[13px] text-[color:var(--hmr-muted)]">
            Scrivi il piano di uscita e, se vuoi, fatti avvisare i contatti se non rientri entro l&apos;orario.
          </p>
          <V2TripPlan className="mt-3" contacts={tripContacts} />
        </section>

        <SafetyInfo />

        <div className="mt-8 flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold">Le tue segnalazioni</h2>
          <Link href="/v2/plan?mode=explore" className="ui-btn ui-btn-sm shrink-0">
            <Icon name="alert" size={15} />
            Segnala sulla mappa
          </Link>
        </div>

        <div className="ui-no-scrollbar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-1">
          <button type="button" onClick={() => setKindFilter("all")} aria-pressed={kindFilter === "all"} className="ui-chip">
            Tutte {mine.length ? `· ${mine.length}` : ""}
          </button>
          {FIELD_REPORT_KINDS.filter((k) => kindsPresent.has(k) || mine.length === 0).slice(0, 12).map((k) => (
            <button key={k} type="button" onClick={() => setKindFilter(k)} aria-pressed={kindFilter === k} className="ui-chip">
              {REPORT_KIND_LABELS[k]}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="mt-4 grid gap-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-lg bg-[color:var(--hmr-elev)]/70" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="mt-4 flex flex-col items-center rounded-lg border border-dashed border-[color:var(--hmr-border)] px-6 py-10 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-[color:var(--hmr-accent-dim)] text-[color:var(--hmr-accent)]">
              <Icon name="shield" size={24} />
            </span>
            <p className="mt-3 text-[15px] font-semibold">Nessuna segnalazione</p>
            <p className="mt-1 max-w-sm text-[13px] text-[color:var(--hmr-muted)]">
              Hai visto un sentiero franato, ghiaccio o un ponte crollato? In Esplora tocca «Segnala pericolo» e poi il punto sulla
              mappa.
            </p>
          </div>
        ) : (
          <ul className="mt-4 grid gap-2">
            {visible.map((r) => (
              <li key={r.id} className="ui-card flex gap-3 p-3.5">
                <span
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${
                    r.status === "active" ? "bg-[color:var(--hmr-warn)]/10 text-[color:var(--hmr-warn)]" : "bg-[color:var(--hmr-elev)] text-[color:var(--hmr-faint)]"
                  }`}
                >
                  <Icon name="alert" size={19} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[14px] font-semibold">{r.kind_label}</span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                        r.status === "active"
                          ? "bg-[color:var(--hmr-warn)]/10 text-[color:var(--hmr-warn)]"
                          : "bg-[color:var(--hmr-elev)] text-[color:var(--hmr-muted)]"
                      }`}
                    >
                      {r.status === "active" ? "Attiva" : r.status === "resolved" ? "Risolta" : r.status}
                    </span>
                  </div>
                  {r.description ? <p className="mt-0.5 text-[13px] text-[color:var(--hmr-muted)]">{r.description}</p> : null}
                  <p className="mt-1 text-[12px] text-[color:var(--hmr-muted)]">
                    {relTime(r.created_at)} · {r.verified ? "✓ Verificata" : `${r.confirmation_count} conferme`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
