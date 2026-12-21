import { Suspense } from "react";
import { notFound } from "next/navigation";
import V2Shell from "@/components/v2/V2Shell";
import V2SkiTour from "@/components/v2/V2SkiTour";

/** Prova del layout scialpinismo senza login (solo sviluppo; le API autenticate rispondono 401). In produzione: 404. */
export default function DevSkiPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <V2Shell>
      <Suspense fallback={null}>
        <V2SkiTour />
      </Suspense>
    </V2Shell>
  );
}
