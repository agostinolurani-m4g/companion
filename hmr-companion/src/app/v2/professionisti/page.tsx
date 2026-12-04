import { redirect } from "next/navigation";
import V2Professionals from "@/components/v2/V2Professionals";
import { getCurrentSessionEmail, isV2BetaUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ProfessionistiPage() {
  const sessionEmail = await getCurrentSessionEmail();
  if (!sessionEmail) redirect("/");
  if (!isV2BetaUser(sessionEmail)) redirect("/");
  return <V2Professionals />;
}
