"use client";

import Icon from "@/components/v2/ui/Icon";
import { ALONG_KINDS, ALONG_RADII_M } from "@/lib/poi-along";
import type { usePoisAlong } from "@/lib/use-pois-along";

function radiusLabel(m: number): string {
  return m < 1000 ? `${m} m` : `${m / 1000} km`;
}

/** Dintorni · Lungo la traccia: tutti i punti utili entro un raggio dal percorso disegnato. */
export default function V2PoisAlongPanel({ along }: { along: ReturnType<typeof usePoisAlong> }) {
  return (
    <div>
      <div className="flex gap-1.5" role="group" aria-label="Distanza massima dalla traccia">
        {ALONG_RADII_M.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => along.setRadiusM(m)}
            aria-pressed={along.radiusM === m}
            className={`ui-chip flex-1 justify-center ${along.radiusM === m ? "!border-[color:var(--hmr-accent)] !bg-[color:var(--hmr-accent-dim)] !text-[color:var(--hmr-accent)]" : ""}`}
          >
            {radiusLabel(m)}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {ALONG_KINDS.map((k) => {
          const on = along.kinds.has(k.id);
          return (
            <button
              key={k.id}
              type="button"
              onClick={() => along.toggleKind(k.id)}
              aria-pressed={on}
              className="ui-chip"
              style={on ? { borderColor: `${k.color}99`, background: `${k.color}22`, color: k.color } : undefined}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: k.color }} />
              {k.label}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        disabled={along.busy || along.kinds.size === 0}
        onClick={along.start}
        className="ui-btn ui-btn-primary mt-2.5 w-full"
      >
        <Icon name="route" size={16} />
        {along.busy ? "Cerco lungo la traccia…" : along.active ? "Aggiorna" : "Carica lungo la traccia"}
      </button>
      {along.message ? <p className="mt-1.5 text-[12px] text-[color:var(--hmr-muted)]">{along.message}</p> : null}
    </div>
  );
}
