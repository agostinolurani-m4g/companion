---
name: alpine-cartography-qa
description: Validates MapLibre GL JS styles, client-side DEM protocols (slope, aspect, cliffs), dark/light contrast, font/tile 404 prevention, and offline map readiness.
---

# Alpine Cartography & MapLibre QA Skill

Use this skill when editing `src/lib/map/**`, `src/lib/slope/**`, or `src/components/v2/map/**`.

## Cartographic & Technical Standards
1. **Zero Console 404s**:
   - Keep `DEM_MAXZOOM = 12` globally for Mapterhorn planet tiles (`512 px`), relying on MapLibre overzooming above z12 and graceful fallback in `dem-hires.ts`.
   - Use `Noto Sans Regular` (or `pickStyleFont(map)`) on OpenFreeMap glyph servers — never hardcode `Open Sans`.
2. **Client-Side DEM Exploration Overlays**:
   - `hmr-slope://` (>30°/35°/40°/45° fall-line classes)
   - `hmr-aspect://` (8 cardinal aspects, masked <15°)
   - `hmr-cliffs://` (cliffs & rock bands >=50° / >=60°)
   - Always insert thematic terrain rasters below contours via `thematicInsertBefore(map)`.
3. **Contrast & Legibility**:
   - Every legend swatch on dark themes (especially Toponeige grade 4 `#111827`) must have a visible border/ring (`ring-1 ring-white/60`).
   - Never hardcode `text-white` or dark text without theme tokens (`var(--hmr-text)`, `var(--hmr-surface)`).

## Verification
Run `npx vitest run src/lib/slope/__tests__/ src/lib/__tests__/topo-style.test.ts src/lib/__tests__/snow-ski-lines.test.ts`.
