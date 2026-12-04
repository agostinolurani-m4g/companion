/** Costanti della moderazione usabili anche nel browser. */

export const REPORT_TARGETS = ["comment", "group_message", "outing", "user"] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];
export const REPORT_REASONS = ["spam", "offensive", "dangerous", "privacy", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  spam: "Spam o pubblicità",
  offensive: "Offensivo o molesto",
  dangerous: "Informazione pericolosa",
  privacy: "Violazione della privacy",
  other: "Altro",
};
export const REPORT_NOTE_MAX = 500;

export type RsvpStatus = "yes" | "maybe" | "no";
export const RSVP_STATUSES: readonly RsvpStatus[] = ["yes", "maybe", "no"];
