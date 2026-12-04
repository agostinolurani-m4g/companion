import { getUserPhoto, hasConfirmedReport, countFieldReportResolveVotes, type FieldReportRow } from "@/lib/db";
import { getLastConfirmationAt, hasResolveVoted } from "@/lib/db-reports";
import { isAdminUser } from "@/lib/auth";
import { serializeFieldReport } from "@/lib/field-reports";
import { avatarUrl } from "@/lib/social-labels";

export function serializeFieldReportForViewer(
  row: FieldReportRow,
  viewerUsername?: string,
) {
  const photo = row.photo_id ? getUserPhoto(row.photo_id) : undefined;
  return serializeFieldReport(row, {
    viewer_confirmed: viewerUsername
      ? hasConfirmedReport(row.id, viewerUsername)
      : undefined,
    photo_url: avatarUrl(photo?.photo_path),
    last_confirmed_at: row.confirmation_count > 0 ? getLastConfirmationAt(row.id) : null,
    resolve_votes: row.status === "active" ? countFieldReportResolveVotes(row.id) : 0,
    viewer_resolve_voted: viewerUsername ? hasResolveVoted(row.id, viewerUsername) : undefined,
    viewer_is_admin: viewerUsername ? isAdminUser(viewerUsername) : undefined,
  });
}
