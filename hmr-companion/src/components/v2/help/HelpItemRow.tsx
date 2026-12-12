"use client";

import { directionsUrl, formatDistance, bearingLabel, openPillClass } from "@/lib/help-ui";
import { googleMapsSearchUrl } from "@/lib/gmaps-url";
import type { HelpItem } from "@/lib/help-types";

function Arrow({ deg }: { deg: number }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      style={{ transform: `rotate(${deg}deg)` }}
    >
      <path d="M12 20V5M5.5 11.5 12 5l6.5 6.5" />
    </svg>
  );
}

const ACTION = "ui-btn !min-h-[44px] !text-[13px]";

export default function HelpItemRow({ item }: { item: HelpItem }) {
  const title = item.name?.trim() || item.kindLabel;
  const phoneHref = item.phone ? `tel:${item.phone.replace(/[^\d+]/g, "")}` : null;
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="flex w-14 shrink-0 flex-col items-center text-[color:var(--hmr-accent)]" title={bearingLabel(item.bearingDeg)}>
          <Arrow deg={item.bearingDeg} />
          <span className="mt-0.5 text-[12px] font-bold text-[color:var(--hmr-text)]">{formatDistance(item.distanceM)}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[15px] font-semibold">{title}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${openPillClass(item.open.state)}`}
              title={item.openingHours ?? undefined}
            >
              {item.open.label || "Orari da verificare"}
            </span>
          </div>
          <p className="text-[12.5px] text-[color:var(--hmr-muted)]">
            {item.name ? `${item.kindLabel} · ` : ""}
            {bearingLabel(item.bearingDeg)}
            {item.ele != null ? ` · ${Math.round(item.ele)} m s.l.m.` : ""}
          </p>
          {item.notes.length ? <p className="mt-0.5 text-[12.5px] text-[color:var(--hmr-muted)]">{item.notes.join(" · ")}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {phoneHref ? (
              <a href={phoneHref} className={ACTION}>
                Chiama
              </a>
            ) : null}
            <a href={directionsUrl(item.lat, item.lng)} target="_blank" rel="noreferrer" className={`${ACTION} ui-btn-primary`}>
              Portami qui
            </a>
            <a href={googleMapsSearchUrl(item.lat, item.lng, item.name)} target="_blank" rel="noreferrer" className={ACTION}>
              Apri in Maps
            </a>
          </div>
        </div>
      </div>
    </li>
  );
}
