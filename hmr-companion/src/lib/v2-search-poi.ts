/** Da nodi OSM ai POI mostrati dalla v2 (ricerca in area, attorno a un punto e lungo la traccia). */
import type { V2SearchPoi } from "@/app/api/v2/pois/search/route";
import type { PoiCategory } from "@/lib/db";
import {
  classifyOsm,
  osmDescriptionFromTags,
  osmImageFromTags,
  osmOpeningHoursFromTags,
  osmPhoneFromTags,
  osmWebsiteFromTags,
  type OsmNode,
} from "@/lib/overpass";

export function poisFromNodes(nodes: OsmNode[], filterCategories: PoiCategory[] | null): V2SearchPoi[] {
  const pois: V2SearchPoi[] = [];
  for (const n of nodes) {
    if (n.lat == null || n.lon == null) continue;
    const tags = n.tags ?? {};
    const klass = classifyOsm(tags);
    if (!klass) continue;
    if (filterCategories && !filterCategories.includes(klass.category)) continue;
    pois.push({
      id: `${n.type}:${n.id}`,
      name: tags.name ?? tags["name:en"] ?? tags["name:el"] ?? null,
      category: klass.category,
      sub_kind: klass.sub_kind,
      lat: n.lat,
      lng: n.lon,
      image: osmImageFromTags(tags),
      description: osmDescriptionFromTags(tags),
      phone: osmPhoneFromTags(tags),
      website: osmWebsiteFromTags(tags),
      opening_hours: osmOpeningHoursFromTags(tags),
      wikidata: tags.wikidata?.trim() || null,
      wikipedia: tags.wikipedia?.trim() || tags["wikipedia:en"]?.trim() || tags["wikipedia:it"]?.trim() || null,
    });
  }
  return pois;
}
