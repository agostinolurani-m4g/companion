import { redirect } from "next/navigation";
import TrackPicker from "@/components/TrackPicker";
import V2SectionHome from "@/components/v2/V2SectionHome";
import { getCurrentSessionEmail, isAdminUser, isV2BetaUser } from "@/lib/auth";
import { getIngestCreditsInfo } from "@/lib/ingest-credits";
import { listTrackPickerItems } from "@/lib/track-picker-items";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function V2BikePage() {
  const sessionEmail = await getCurrentSessionEmail();
  if (!sessionEmail) redirect("/");
  if (!isV2BetaUser(sessionEmail)) redirect("/");

  return (
    <V2SectionHome
      sectionId="bike"
      tracks={
        <TrackPicker
          embedded
          tracks={listTrackPickerItems()}
          credits={getIngestCreditsInfo(sessionEmail)}
          isAdmin={isAdminUser(sessionEmail)}
        />
      }
    />
  );
}
