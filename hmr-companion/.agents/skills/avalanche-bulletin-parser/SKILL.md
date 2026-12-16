---
name: avalanche-bulletin-parser
description: Normalizes cross-border EAWS/ALBINA CAAMLv6 avalanche bulletins (AINEVA, SLF, avalanche.report, Météo-France) with elevation bands, aspect roses, avalanche problems, and strict expiry validation.
---

# Avalanche Bulletin Parser Skill

Use this skill whenever working on avalanche bulletin ingestion, parsing, caching, or UI rendering in `hmr-companion` (`src/lib/avalanche-caaml.ts`, `src/lib/avalanche-bulletin.ts`, `src/app/api/v2/ski/avalanche/**`).

## Core Rules
1. **Strict Provenance & Expiry**: Always preserve `publicationTime`, `validTime.startTime`, `validTime.endTime`, region ID, and official source URL. If `Date.now() > validUntil`, mark the bulletin as `stale` / `UNAVAILABLE` — never silently treat an expired bulletin as valid.
2. **All 5 EAWS Avalanche Problems**: Never reduce a bulletin to only the 1–5 danger rating. Extract every `avalancheProblem` with its `problemType` (`new_snow`, `wind_slab`, `persistent_weak_layers`, `wet_snow`, `gliding_snow`), `elevation` (`lowerBound`/`upperBound`), and `aspects[]`.
3. **Elevation Band Resolution**: Correctly handle split danger ratings (e.g., Danger 1 below 2200 m, Danger 2 above 2200 m) and `treeline` boundaries.
4. **No-Verdict Policy**: Output structured factual risk factors only; never emit a "safe" or "go" verdict.

## Verification
Run `npx vitest run src/lib/__tests__/avalanche-caaml.test.ts src/lib/__tests__/avalanche-providers.test.ts` after any change.
