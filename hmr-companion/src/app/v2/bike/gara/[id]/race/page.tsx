import { notFound, redirect } from "next/navigation";
import HmrApp from "@/components/HmrApp";
import V2TrackFrame from "@/components/v2/V2TrackFrame";
import { getCurrentSessionEmail } from "@/lib/auth";
import { loadTrackPayload } from "@/lib/load-track-payload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Props = { params: Promise<{ id: string }> };

export default async function V2TrackRacePage({ params }: Props) {
  const { id } = await params;
  const sessionEmail = await getCurrentSessionEmail();
  // Senza sessione la pagina storica mostra il login.
  if (!sessionEmail) redirect(`/track/${encodeURIComponent(id)}/race`);
  const initial = loadTrackPayload(id);
  if (!initial) notFound();

  return (
    <V2TrackFrame>
      <HmrApp sessionEmail={sessionEmail} initial={initial} homeHref="/v2/bike#tracce" initialTab="dashboard" initialRaceActive />
    </V2TrackFrame>
  );
}
