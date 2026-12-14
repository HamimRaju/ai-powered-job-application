import type { Metadata } from "next";
import PlaceholderPanel from "@/components/layout/placeholder-panel";

export const metadata: Metadata = { title: "Jobs" };

export default function JobsPage() {
  return (
    <PlaceholderPanel
      title="My Jobs"
      description="Manually captured job opportunities and AI analysis will live here."
      plannedStep="Step 3 / Step 4"
    />
  );
}
