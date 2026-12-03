/** Geometria minima per la navigazione (metri, gradi). Nessuna dipendenza. */
export type LngLat = [number, number];

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Proiezione equirettangolare locale attorno a `origin`: [x est, y nord] in metri. */
export function toLocal(p: LngLat, origin: LngLat): [number, number] {
  const k = Math.cos(rad(origin[1]));
  return [rad(p[0] - origin[0]) * R * k, rad(p[1] - origin[1]) * R];
}

/** Azimut in gradi [0,360) tra due punti (piano locale: ottimo per distanze brevi). */
export function bearingDeg(a: LngLat, b: LngLat): number {
  const [x, y] = toLocal(b, a);
  return (Math.atan2(x, y) * 180) / Math.PI + (Math.atan2(x, y) < 0 ? 360 : 0);
}

/** Differenza angolare con segno in (−180, 180]: positivo = verso destra (orario). */
export function angleDiff(to: number, from: number): number {
  let d = (to - from) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export function destination(a: LngLat, bearing: number, distM: number): LngLat {
  const br = rad(bearing);
  const lat1 = rad(a[1]);
  const lng1 = rad(a[0]);
  const d = distM / R;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lng2 = lng1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [(lng2 * 180) / Math.PI, (lat2 * 180) / Math.PI];
}

/** "120 m" · "2,1 km" (formato italiano). */
export function formatDistM(m: number): string {
  if (!Number.isFinite(m) || m < 0) return "—";
  if (m < 1000) {
    const step = m < 100 ? 5 : 10;
    return `${Math.max(0, Math.round(m / step) * step)} m`;
  }
  const km = m / 1000;
  return `${(km < 10 ? km.toFixed(1) : km.toFixed(0)).replace(".", ",")} km`;
}

/** Per la sintesi vocale: "120 metri", "2,1 chilometri". */
export function spokenDistM(m: number): string {
  if (m < 1000) {
    const step = m < 100 ? 10 : 50;
    const v = Math.max(10, Math.round(m / step) * step);
    return `${v} metri`;
  }
  const km = m / 1000;
  const s = (km < 10 ? (Math.round(km * 10) / 10).toFixed(1) : Math.round(km).toFixed(0)).replace(".", ",");
  return s === "1,0" || s === "1" ? "1 chilometro" : `${s} chilometri`;
}
