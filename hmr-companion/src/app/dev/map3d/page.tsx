import { notFound } from "next/navigation";
import DevMap3d from "./DevMap3d";

/** Anteprima mappa 3D solo in sviluppo (verifica visiva di neve, alberi, sorvolo). In produzione: 404. */
export default function DevMap3dPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevMap3d />;
}
