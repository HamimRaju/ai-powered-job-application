import type {
  JobEmploymentType,
  JobWorkMode,
} from "@careerpilot/server/contracts";

/** `full_time` → "Full-time" (display only; storage stays snake_case). */
export function employmentTypeLabel(value: JobEmploymentType): string {
  switch (value) {
    case "full_time":
      return "Full-time";
    case "part_time":
      return "Part-time";
    case "contract":
      return "Contract";
    case "internship":
      return "Internship";
    case "temporary":
      return "Temporary";
    default:
      return "Other";
  }
}

/** `onsite` → "On-site" (display only). */
export function workModeLabel(value: JobWorkMode): string {
  switch (value) {
    case "remote":
      return "Remote";
    case "hybrid":
      return "Hybrid";
    default:
      return "On-site";
  }
}

/** "Nov 28" style label from an ISO timestamp (UTC so it never drifts). */
export function formatShortDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** "Nov 28, 2026" style label from an ISO timestamp. */
export function formatLongDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "Nov 28, 2026, 14:05" style label for status-history entries. */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });
}
