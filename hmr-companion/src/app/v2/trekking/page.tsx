import { redirect } from "next/navigation";
import V2SectionHome from "@/components/v2/V2SectionHome";
import { getCurrentSessionEmail, isV2BetaUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function V2TrekkingPage() {
  const sessionEmail = await getCurrentSessionEmail();
  if (!sessionEmail) redirect("/");
  if (!isV2BetaUser(sessionEmail)) redirect("/");

  return <V2SectionHome sectionId="trek" />;
}
