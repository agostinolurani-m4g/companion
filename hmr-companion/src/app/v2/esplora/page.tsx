import { redirect } from "next/navigation";
import { getCurrentSessionEmail, isV2BetaUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function V2ExplorePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sessionEmail = await getCurrentSessionEmail();
  if (!sessionEmail) redirect("/");
  if (!isV2BetaUser(sessionEmail)) redirect("/");
  const sp = await searchParams;
  const qs = new URLSearchParams({ mode: "explore" });
  for (const [k, v] of Object.entries(sp)) {
    if (k === "mode" || v == null) continue;
    if (Array.isArray(v)) v.forEach((item) => qs.append(k, item));
    else qs.set(k, v);
  }
  redirect(`/v2/plan?${qs.toString()}`);
}
