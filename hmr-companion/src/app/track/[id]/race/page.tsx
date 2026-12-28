import { redirect } from "next/navigation";
import LoginGate from "@/components/LoginGate";
import { getCurrentSessionEmail } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Props = { params: Promise<{ id: string }> };

/** Indirizzo storico: la traccia vive nella sezione Bikepacking della v2. */
export default async function TrackRacePage({ params }: Props) {
  if (!(await getCurrentSessionEmail())) return <LoginGate />;
  const { id } = await params;
  redirect(`/v2/bike/gara/${encodeURIComponent(id)}/race`);
}
