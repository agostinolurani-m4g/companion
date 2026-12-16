---
name: skialp-safety-audit
description: Audits ski touring routes and safety UI against UIAGM 3x3 Munter, Stop-or-Go, EAWS avalanche problems, DEM resolution limits, diurnal warming timing, and Key Spots / escape routes.
---

# Ski Touring Safety Audit Skill

Use this skill when modifying `/v2/scialpinismo`, `V2SkiTour.tsx`, `V2SkiSafetyCheck.tsx`, `src/lib/ski-safety.ts`, `src/lib/ski-track.ts`, or `src/lib/avalanche-sim/**`.

## Mandatory Safety Checks
1. **Anti-False-Security Guardrail**:
   - Never display a green "safe / go" verdict.
   - Always surface **DEM resolution limits** (`~10 m` Mapterhorn does not resolve cornices, cliffs <15 m, glacier crevasses, or local wind loading).
   - When EAWS Problem 3 (*Strati deboli persistenti*) is active, explicitly warn about **remote triggering** even on slopes `< 30°`.
2. **Separated Ascent / Descent Metrics**:
   - Compute `D+` and `D-` independently for `ascent` and `descent` via `computeSkiElevationStats` so adding a descent leg never flattens the summit peak.
3. **3×3 Operational Planning**:
   - Ensure users can set vertical pace (`m/h`) and start time to evaluate summit ETA vs diurnal warming (`zero termico` & solar exposure on E/SE/S/SW).
   - Support **Key Spots / Decision Points** and **Escape Routes (Vie di fuga)** exported as GPX `<wpt>`.
   - Default new ski tracks to `private` visibility unless the user opts into `public`.

## Verification
Run `npx vitest run src/lib/__tests__/ski-safety.test.ts src/lib/__tests__/ski-track.test.ts src/lib/__tests__/ski-terrain.test.ts`.
