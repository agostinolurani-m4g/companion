"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Icon, { type IconName } from "@/components/v2/ui/Icon";

export const ONBOARDED_KEY = "hmr:onboarded-v1";

const CARDS: { icon: IconName; title: string; text: string }[] = [
  {
    icon: "route",
    title: "Pianifica ed esplora",
    text: "Disegna un percorso sulla mappa, guarda dislivello, meteo e pericoli lungo la traccia. In Esplora trovi sentieri, rifugi e gite di altri.",
  },
  {
    icon: "shield",
    title: "Sicurezza prima di tutto",
    text: "Il pulsante rosso SOS è sempre in basso: coordinate, numeri di emergenza e SMS ai contatti funzionano anche senza rete. Imposta i contatti di emergenza e usa «Avvisami se non rientro»: se non confermi il rientro, avvisiamo i tuoi contatti (non i soccorsi).",
  },
  {
    icon: "users",
    title: "Gruppi e uscite",
    text: "Crea un gruppo, invita i compagni, organizza le uscite e scrivetevi nella chat del gruppo.",
  },
  {
    icon: "plus",
    title: "Aggiungi le tue gite",
    text: "Carica una traccia GPX o collega Strava: statistiche e foto si costruiscono da lì.",
  },
];

function readFlag(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDED_KEY) === "1";
  } catch {
    return true; // senza storage non si ripropone a ogni pagina
  }
}

function writeFlag() {
  try {
    window.localStorage.setItem(ONBOARDED_KEY, "1");
  } catch {
    /* storage non disponibile */
  }
}

/** Overlay di benvenuto al primo accesso alla v2. Saltabile, Esc chiude, focus intrappolato. */
export default function V2Onboarding() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);

  // Mai sopra la pagina SOS: in emergenza nessun overlay deve coprire "Chiama 112".
  const onSos = (usePathname() ?? "").startsWith("/v2/sos");

  useEffect(() => {
    if (onSos) {
      setOpen(false);
      return;
    }
    // Differito: evita mismatch di idratazione e uno sfarfallio sulla mappa.
    const t = window.setTimeout(() => setOpen(!readFlag()), 600);
    return () => window.clearTimeout(t);
  }, [onSos]);

  const close = useCallback(() => {
    writeFlag();
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const f = Array.from(panelRef.current.querySelectorAll<HTMLElement>("button:not([disabled])"));
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, close]);

  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>("[data-primary]")?.focus();
  }, [open, i]);

  if (!open) return null;
  const card = CARDS[i];
  const last = i === CARDS.length - 1;

  return (
    <div className="fixed inset-0 z-[70] grid place-items-end sm:place-items-center" role="presentation">
      <div className="absolute inset-0 bg-black/60" aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onb-title"
        className="v2-onb relative max-h-[100dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] p-5 shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: "calc(var(--safe-bottom) + 20px)" }}
      >
        <div className="flex items-center justify-between">
          <p className="text-[12px] font-semibold text-[color:var(--hmr-muted)]">
            Benvenuto · {i + 1} di {CARDS.length}
          </p>
          <button type="button" onClick={close} className="ui-btn ui-btn-ghost ui-btn-sm min-h-11">
            Salta
          </button>
        </div>
        <div key={i} className="v2-onb-card mt-3">
          <span className="grid h-12 w-12 place-items-center rounded-full bg-[color:var(--hmr-accent-dim)] text-[color:var(--hmr-accent)]">
            <Icon name={card.icon} size={24} />
          </span>
          <h2 id="onb-title" className="mt-3 text-[20px] font-bold tracking-tight">
            {card.title}
          </h2>
          <p className="mt-1.5 min-h-[88px] text-[14px] leading-relaxed text-[color:var(--hmr-muted)]">{card.text}</p>
        </div>
        <div className="mt-2 flex justify-center gap-1.5" aria-hidden>
          {CARDS.map((_, k) => (
            <span
              key={k}
              className={`h-1.5 rounded-full transition-all ${k === i ? "w-5 bg-[color:var(--hmr-accent)]" : "w-1.5 bg-[color:var(--hmr-border)]"}`}
            />
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {i > 0 ? (
            <button type="button" className="ui-btn min-h-11" onClick={() => setI(i - 1)}>
              Indietro
            </button>
          ) : null}
          <div className="flex-1" />
          {last ? (
            <>
              <button
                type="button"
                className="ui-btn min-h-11"
                onClick={() => {
                  close();
                  router.push("/v2/sicurezza");
                }}
              >
                Imposta i contatti di emergenza
              </button>
              <button type="button" data-primary className="ui-btn ui-btn-primary min-h-11" onClick={close}>
                Inizia
              </button>
            </>
          ) : (
            <button type="button" data-primary className="ui-btn ui-btn-primary min-h-11" onClick={() => setI(i + 1)}>
              Avanti
            </button>
          )}
        </div>
      </div>
      <style>{`
        .v2-onb-card { animation: v2-onb-in .22s ease-out; }
        @keyframes v2-onb-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) { .v2-onb-card { animation: none; } }
      `}</style>
    </div>
  );
}
