"use client";

import { useMemo } from "react";
import MapCore from "@/components/v2/map/MapCore";
import { V2ThemeProvider } from "@/components/v2/ui/theme";

/** Traccia di prova: salita da Pontresina verso la Diavolezza (Engadina). */
const DEMO_ROUTE: [number, number][] = [
  [9.9036, 46.4925],
  [9.9101, 46.4862],
  [9.9192, 46.4791],
  [9.9295, 46.4713],
  [9.9387, 46.4631],
  [9.9455, 46.4552],
  [9.9561, 46.4468],
  [9.9632, 46.4393],
  [9.9705, 46.4316],
];

export default function DevMap3d() {
  const center = useMemo(() => ({ lng: 9.93, lat: 46.46, zoom: 13 }), []);
  return (
    <V2ThemeProvider>
      <div style={{ position: "fixed", inset: 0 }}>
        <MapCore waypoints={[]} routeCoords={DEMO_ROUTE} pois={[]} initialCenter={center} terrain3d onMapInteraction={() => {}} />
      </div>
    </V2ThemeProvider>
  );
}
