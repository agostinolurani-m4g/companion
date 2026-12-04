import { redirect } from "next/navigation";
import GroupJoinClient from "./GroupJoinClient";
import { getCurrentSessionEmail, isV2BetaUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Props = { params: Promise<{ token: string }> };

export default async function V2GroupJoinPage({ params }: Props) {
  const sessionEmail = await getCurrentSessionEmail();
  if (!sessionEmail) redirect("/");
  if (!isV2BetaUser(sessionEmail)) redirect("/");
  const { token } = await params;
  return <GroupJoinClient token={token} />;
}
