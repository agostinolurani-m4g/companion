"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

export type ConfirmOptions = {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Azione distruttiva: bottone di conferma rosso. */
  danger?: boolean;
  /** Se presente mostra un campo di testo (caso prompt): la conferma restituisce la stringa. */
  input?: { label: string; type?: "text" | "password"; placeholder?: string; defaultValue?: string; autoComplete?: string };
};

type Props = ConfirmOptions & {
  open: boolean;
  onResult: (result: boolean | string | null) => void;
};

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** Modale di conferma accessibile (alertdialog): bottom sheet su mobile, centrata su desktop. */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Conferma",
  cancelLabel = "Annulla",
  danger,
  input,
  onResult,
}: Props) {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [value, setValue] = useState(input?.defaultValue ?? "");

  const cancel = useCallback(() => onResult(input ? null : false), [input, onResult]);
  const confirm = () => onResult(input ? value : true);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    (inputRef.current ?? cancelRef.current)?.focus();
    return () => prev?.focus?.();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const els = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!els.length) return;
      const first = els[0];
      const last = els[els.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      } else if (!panelRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, cancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) cancel();
      }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={message ? descId : undefined}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface,var(--hmr-bg))] p-4 shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: "max(16px, var(--safe-bottom))" }}
      >
        <h2 id={titleId} className="text-[16px] font-semibold leading-snug">
          {title}
        </h2>
        {message ? (
          <div id={descId} className="mt-1.5 text-[13.5px] text-[color:var(--hmr-muted)]">
            {message}
          </div>
        ) : null}
        {input ? (
          <label className="mt-3 block text-[12.5px] text-[color:var(--hmr-muted)]">
            {input.label}
            <input
              ref={inputRef}
              type={input.type ?? "text"}
              value={value}
              placeholder={input.placeholder}
              autoComplete={input.autoComplete ?? "off"}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirm();
                }
              }}
              className="ui-input mt-1 !min-h-[44px] w-full !text-[16px]"
            />
          </label>
        ) : null}
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button ref={cancelRef} type="button" className="ui-btn !min-h-[44px]" onClick={cancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`ui-btn !min-h-[44px] ${danger ? "ui-btn-danger" : "ui-btn-primary"}`}
            onClick={confirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

type Pending = { opts: ConfirmOptions; resolve: (r: boolean | string | null) => void };

/**
 * `const [confirm, dialog] = useConfirm();` poi `if (!(await confirm({ title })) ) return;` e `{dialog}` nel JSX.
 * Senza `input` risolve boolean; con `input` risolve la stringa (o null se annullato).
 */
export function useConfirm(): [(opts: ConfirmOptions) => Promise<boolean | string | null>, ReactNode] {
  const [pending, setPending] = useState<Pending | null>(null);
  const confirm = useCallback(
    (opts: ConfirmOptions) => new Promise<boolean | string | null>((resolve) => setPending({ opts, resolve })),
    [],
  );
  const dialog = pending ? (
    <ConfirmDialog
      key={pending.opts.title}
      open
      {...pending.opts}
      onResult={(r) => {
        pending.resolve(r);
        setPending(null);
      }}
    />
  ) : null;
  return [confirm, dialog];
}
