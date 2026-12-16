---
name: gpx-bikepacking-planner
description: Guides bikepacking and multi-day trekking features: GPX import/export, freehand off-trail segments, water dry-stretch analysis, hike-a-bike/portage detection, shelter/campground discovery, and ETA resupply checks.
---

# GPX Bikepacking & Multi-Day Trekking Skill

Use this skill when editing `/v2/plan`, `V2RouteBuilder.tsx`, `V2AlongRoutePanel.tsx`, `V2OutingPlanPanel.tsx`, `src/lib/supply-plan.ts`, or `src/lib/route-export.ts`.

## Core Requirements
1. **GPX-First Workflow**: Users must be able to import an existing `.gpx` directly into `/v2/plan` without losing the track to auto-rerouting (`importedTrackRef`), and export enriched GPX 1.1 with `<wpt>` POIs.
2. **Water Dry-Stretch Analysis**: Always compute progressive water gaps along the track (`maxDryKm`) within a 300 m corridor and highlight dry stretches `>= 15 km` (or zero water on routes `>= 5 km`). Distinguish potable fountains from seasonal springs.
3. **Loaded Bike & Off-Trail Support**:
   - Provide a freehand (straight-line) mode for unmapped passes, alpine ridges, snowshoeing, and broken OSM graphs.
   - Surface `Campeggio`, `Riparo`, `Bivacco`, `Acqua`, and bike services consistently in Italian.
4. **ETA & Opening Hours**: Never hide unconfirmed opening hours; clearly flag night/Sunday resupply dead zones.

## Verification
Run `npx vitest run src/lib/supply-plan.test.ts src/lib/route-export.test.ts src/lib/__tests__/gpx-parse.test.ts src/lib/__tests__/multiday.test.ts`.
