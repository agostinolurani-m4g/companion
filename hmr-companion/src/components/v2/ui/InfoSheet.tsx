"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Icon from "@/components/v2/ui/Icon";

type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Riga sotto il titolo (fonte, data, contesto). */
  subtitle?: ReactNode;
  children: ReactNode;
  /** Pannello largo (tabelle, grafici). */
  wide?: boolean;
};

/**
 * Popup di lettura: bottom sheet su mobile, finestra centrata su desktop.
 * Serve a tenere a schermo solo il riassunto e aprire il dettaglio su richiesta.
 * Montato in un portal: non viene tagliato dai pannelli con overflow.
 */
export function InfoSheet({ open, onClose, title, subtitle, children, wide }: SheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`flex max-h-[88dvh] w-full flex-col rounded-t-2xl border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface,var(--hmr-bg))] shadow-2xl outline-none sm:rounded-2xl ${
          wide ? "max-w-3xl" : "max-w-lg"
        }`}
        style={{ paddingBottom: "var(--safe-bottom)" }}
      >
        <div className="flex items-start gap-3 border-b border-[color:var(--hmr-border)]/60 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[15px] font-semibold leading-snug">
              {title}
            </h2>
            {subtitle ? <div className="mt-0.5 text-[12px] text-[color:var(--hmr-muted)]">{subtitle}</div> : null}
          </div>
          <button type="button" onClick={onClose} className="ui-icon-btn -my-1 -mr-1.5 shrink-0" aria-label="Chiudi">
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="ui-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 text-[13px]">{children}</div>
      </div>
    </div>,
    // Dentro il contenitore del tema: i token chiaro/scuro scelti nell'app valgono anche nel popup.
    document.querySelector<HTMLElement>(".v2-theme") ?? document.body,
  );
}

type ButtonProps = {
  /** Testo del bottone (es. "Dettagli", "Legenda", "Tutti i 2300 punti"). */
  label: ReactNode;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  className?: string;
  /** Icona a sinistra del testo (default "info"). */
  icon?: Parameters<typeof Icon>[0]["name"];
};

/** Bottone compatto che apre il dettaglio in un InfoSheet. */
export function InfoButton({ label, title, subtitle, children, wide, className, icon = "info" }: ButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className ?? "ui-chip !text-[12px]"}>
        <Icon name={icon} size={13} />
        {label}
      </button>
      <InfoSheet open={open} onClose={() => setOpen(false)} title={title} subtitle={subtitle} wide={wide}>
        {children}
      </InfoSheet>
    </>
  );
}

export default InfoSheet;
