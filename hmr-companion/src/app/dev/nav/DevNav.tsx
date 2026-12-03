"use client";

import { useState } from "react";
import V2Navigation from "@/components/v2/nav/V2Navigation";
import { V2ThemeProvider } from "@/components/v2/ui/theme";
import { destination, type LngLat } from "@/lib/nav";

/** Percorso demo con svolte, un tornante e una salita: Pontresina, Engadina. */
function demoRoute(): [number, number][] {
  const pts: LngLat[] = [[9.9036, 46.4925]];
  const spec: [number, number][] = [
    [170, 700],
    [120, 500],
    [190, 900],
    [140, 40],
    [320, 40],
    [180, 600],
    [235, 500],
    [180, 1500],
  ];
  let cur = pts[0];
  for (const [b, len] of spec) {
    const n = Math.max(1, Math.round(len / 15));
    for (let i = 0; i < n; i++) {
      cur = destination(cur, b, len / n);
      pts.push(cur);
    }
  }
  return pts;
}

const ROUTE = demoRoute();

export default function DevNav() {
  const [open, setOpen] = useState(true);
  return (
    <V2ThemeProvider>
      {open ? (
        <V2Navigation coords={ROUTE} activity="hike" startSimulated onExit={() => setOpen(false)} />
      ) : (
        <button type="button" onClick={() => setOpen(true)} style={{ margin: 24 }}>
          Riapri la navigazione
        </button>
      )}
    </V2ThemeProvider>
  );
}
