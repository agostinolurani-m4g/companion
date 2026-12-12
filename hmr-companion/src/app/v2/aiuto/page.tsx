import type { Metadata } from "next";
import V2HelpNearby from "@/components/v2/V2HelpNearby";

export const metadata: Metadata = { title: "Aiuto qui" };

/**
 * Pagina "Aiuto qui": PUBBLICA come /v2/sos (il layout v2 non richiede login).
 * Tutto il lavoro è nel componente client: posizione, API /api/v2/help/nearby e cache offline.
 */
export default function AiutoPage() {
  return (
    <div className="v2-page">
      <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-4 lg:pt-8">
        <V2HelpNearby />
      </div>
    </div>
  );
}
