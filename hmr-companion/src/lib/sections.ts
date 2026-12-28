import type { UserRouteActivity } from "@/lib/sports";

export type SectionId = "ski" | "bike" | "trek";

export type SectionConfig = {
  id: SectionId;
  href: string;
  title: string;
  /** Promessa in una riga. */
  subtitle: string;
  /** Sport in primo piano nella sezione. */
  primary: readonly UserRouteActivity[];
  /** Sport secondari, mostrati in modo più discreto. */
  secondary: readonly UserRouteActivity[];
};

export const SECTIONS: Record<SectionId, SectionConfig> = {
  ski: {
    id: "ski",
    href: "/v2/scialpinismo",
    title: "Scialpinismo",
    subtitle: "Salite e discese su neve: bollettino, pendenze e condizioni del giorno per decidere.",
    primary: ["ski"],
    secondary: ["snowshoe", "alpinism"],
  },
  bike: {
    id: "bike",
    href: "/v2/bike",
    title: "Bikepacking",
    subtitle: "Ultra cycling e bikepacking: gravel e MTB lontano dalle strade battute.",
    primary: ["gravel", "mtb", "bikepacking"],
    secondary: ["road"],
  },
  trek: {
    id: "trek",
    href: "/v2/trekking",
    title: "Trekking",
    subtitle: "Più giorni in posti insoliti, di rifugio in rifugio e di bivacco in bivacco.",
    primary: ["hike"],
    secondary: ["ferrata"],
  },
};

export const SECTION_IDS: readonly SectionId[] = ["ski", "bike", "trek"];

/** Tutti gli sport (primari e secondari) di una sezione. */
export function sectionSports(id: SectionId): UserRouteActivity[] {
  const s = SECTIONS[id];
  return [...s.primary, ...s.secondary];
}

/** Sezione a cui appartiene uno sport; null se nessuna. */
export function sectionForSport(sport: UserRouteActivity): SectionId | null {
  for (const id of SECTION_IDS) {
    if (sectionSports(id).includes(sport)) return id;
  }
  return null;
}

export type PlannerHrefOptions = {
  /** Sezione di provenienza: accende i livelli mappa adatti (`section=`). */
  section?: Exclude<SectionId, "ski">;
  /** Apre direttamente la pianificazione su più giorni (scheda Gita: `tab=outing`). */
  multiday?: boolean;
};

/** Link al pianificatore con lo sport preimpostato (`?activity=`). */
export function plannerHref(sport: UserRouteActivity, opts: PlannerHrefOptions = {}): string {
  let href = `/v2/plan?activity=${encodeURIComponent(sport)}`;
  if (opts.section) href += `&section=${opts.section}`;
  if (opts.multiday) href += "&tab=outing";
  return href;
}

/** Link a Esplora (`?mode=explore`) con lo sport preimpostato e, se serve, i tipi di punti (`poi=`). */
export function exploreHref(sport: UserRouteActivity, opts: { poi?: readonly string[] } = {}): string {
  let href = `/v2/plan?mode=explore&activity=${encodeURIComponent(sport)}`;
  if (opts.poi && opts.poi.length > 0) href += `&poi=${opts.poi.map(encodeURIComponent).join(",")}`;
  return href;
}

/** Link per aprire un percorso salvato nel pianificatore. */
export function routeHref(routeId: string): string {
  return `/v2/plan?route=${encodeURIComponent(routeId)}`;
}
