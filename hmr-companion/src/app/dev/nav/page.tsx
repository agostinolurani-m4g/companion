import { notFound } from "next/navigation";
import DevNav from "./DevNav";

/** Prova della navigazione passo-passo con un percorso demo (solo sviluppo). In produzione: 404. */
export default function DevNavPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevNav />;
}
