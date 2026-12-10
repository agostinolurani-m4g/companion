import { formatAsOf } from "@/lib/help-ui";
import type { BikeOnTrainRule } from "@/lib/help-types";

export default function BikeOnTrainBox({ rules }: { rules: BikeOnTrainRule[] }) {
  if (!rules.length) return null;
  return (
    <div className="border-t border-[color:var(--hmr-border)] bg-[color:var(--hmr-elev)] px-4 py-3">
      <h3 className="text-[14px] font-semibold">Bici sul treno</h3>
      <ul className="mt-2 grid gap-2.5">
        {rules.map((r) => (
          <li key={r.service} className="text-[13px]">
            <b>{r.service}.</b> {r.rule}
            <span className="block text-[12px] text-[color:var(--hmr-muted)]">
              Aggiornato a {formatAsOf(r.asOf)} ·{" "}
              <a href={r.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center font-semibold text-[color:var(--hmr-accent)] underline">
                verifica
              </a>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[12.5px] font-semibold">Verifica sempre prima di partire.</p>
    </div>
  );
}
