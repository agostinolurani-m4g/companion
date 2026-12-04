/** Segnaposto di caricamento: righe o card. L'animazione si spegne con prefers-reduced-motion. */
export default function Skeleton({ rows = 3, variant = "rows" }: { rows?: number; variant?: "rows" | "card" }) {
  const bar = "block rounded bg-[color:var(--hmr-elev)]";
  if (variant === "card") {
    return (
      <div className="ui-card space-y-3 p-3.5 motion-safe:animate-pulse" aria-hidden>
        <div className="flex items-center gap-2.5">
          <span className="h-9 w-9 rounded-full bg-[color:var(--hmr-elev)]" />
          <span className="space-y-1.5">
            <span className={`${bar} h-3 w-28`} />
            <span className={`${bar} h-2.5 w-40`} />
          </span>
        </div>
        <span className={`${bar} h-4 w-3/4`} />
        <span className={`${bar} h-24 w-full`} />
      </div>
    );
  }
  return (
    <div className="space-y-2 motion-safe:animate-pulse" role="status" aria-label="Caricamento">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className={`${bar} h-9 w-full`} />
      ))}
    </div>
  );
}
