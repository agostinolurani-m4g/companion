import { redirect } from "next/navigation";
import LoginGate from "@/components/LoginGate";
import { getCurrentSessionEmail } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Home = v2 per chi ha fatto l'accesso, altrimenti login. */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ amaro?: string | string[] }>;
}) {
  if (await getCurrentSessionEmail()) redirect("/v2/plan");
  const { amaro } = await searchParams;
  return <LoginGate amaroError={typeof amaro === "string" ? amaro : undefined} />;
}
