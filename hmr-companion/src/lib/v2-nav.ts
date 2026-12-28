import type { IconName } from "@/components/v2/ui/Icon";

export type V2NavLink = {
  id: string;
  href: string;
  label: string;
  icon: IconName;
  /** Visibile nella tab bar mobile (max 4 voci: con "Altro" e SOS la barra ne ha 6). */
  mobile: boolean;
  /** Funzione dimostrativa (simulazione): mostra il badge "Demo". */
  demo?: boolean;
  /** Etichetta corta per la tab bar mobile (se la principale è troppo lunga). */
  short?: string;
};

/** Navigazione v2 unificata (rail desktop + tab bar mobile). */
export const V2_NAV_LINKS: readonly V2NavLink[] = [
  { id: "plan", href: "/v2/plan", label: "Pianifica", icon: "route", mobile: true },
  { id: "ski", href: "/v2/scialpinismo", label: "Scialpinismo", short: "Skialp", icon: "ski", mobile: true },
  { id: "bike", href: "/v2/bike", label: "Bikepacking", short: "Bike", icon: "bike", mobile: true },
  { id: "trek", href: "/v2/trekking", label: "Trekking", icon: "hike", mobile: true },
  { id: "help", href: "/v2/aiuto", label: "Aiuto qui", icon: "locate", mobile: false },
  { id: "explore", href: "/v2/plan?mode=explore", label: "Esplora", icon: "compass", mobile: false },
  { id: "safety", href: "/v2/sicurezza", label: "Sicurezza", icon: "shield", mobile: false },
  { id: "groups", href: "/v2/groups", label: "Gruppi", icon: "users", mobile: false },
  { id: "feed", href: "/v2/feed", label: "Novità", icon: "layers", mobile: false },
  { id: "panorama", href: "/v2/panorama", label: "Panorama", icon: "panorama", mobile: false },
  { id: "photos", href: "/v2/foto", label: "Foto", icon: "camera", mobile: false },
] as const;

/** Voci della tab bar mobile (prima di "Altro" e SOS). */
export function mobileBarLinks(links: readonly V2NavLink[] = V2_NAV_LINKS): V2NavLink[] {
  return links.filter((l) => l.mobile);
}

/** Voci raggiungibili solo da "Altro" su mobile. */
export function moreSheetLinks(links: readonly V2NavLink[] = V2_NAV_LINKS): V2NavLink[] {
  return links.filter((l) => !l.mobile);
}

/** Elementi totali della barra mobile: voci + "Altro" + SOS. */
export function mobileBarCount(links: readonly V2NavLink[] = V2_NAV_LINKS): number {
  return mobileBarLinks(links).length + 2;
}

/** Determina la voce attiva da pathname + query (Esplora vive in /v2/plan?mode=explore). */
export function activeNavId(pathname: string, mode: string | null): string | null {
  if (pathname === "/v2/plan" || pathname.startsWith("/v2/plan/")) {
    return mode === "explore" ? "explore" : "plan";
  }
  if (pathname.startsWith("/v2/esplora")) return "explore";
  if (pathname.startsWith("/v2/scialpinismo")) return "ski";
  if (pathname.startsWith("/v2/bike")) return "bike";
  if (pathname.startsWith("/v2/trekking")) return "trek";
  if (pathname.startsWith("/v2/aiuto")) return "help";
  if (pathname.startsWith("/v2/sicurezza")) return "safety";
  if (pathname.startsWith("/v2/groups")) return "groups";
  if (pathname.startsWith("/v2/feed")) return "feed";
  if (pathname.startsWith("/v2/foto")) return "photos";
  if (pathname.startsWith("/v2/panorama")) return "panorama";
  if (pathname.startsWith("/v2/u/") || pathname === "/v2/me") return "profile";
  if (pathname.startsWith("/v2/admin")) return "admin";
  return null;
}
