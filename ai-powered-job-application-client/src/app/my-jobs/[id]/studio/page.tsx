import { Suspense } from "react";
import ApplicationStudio from "../../../../components/application-studio";

// Matches ApplicationStudio's own loading state so the fallback does not
// shift layout when the streamed content replaces it.
function ApplicationStudioFallback() {
  return (
    <div className="flex-1 flex items-center justify-center bg-light-background dark:bg-dark-background p-lg">
      <div
        role="status"
        className="p-2xl font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        Loading studio…
      </div>
    </div>
  );
}

async function ApplicationStudioSection({
  params,
}: {
  params: PageProps<"/my-jobs/[id]/studio">["params"];
}) {
  const { id } = await params;
  // The studio fetches the job, application, artifacts, analysis, consent and
  // usage live (Step 21) — no static fixtures. It owns its sticky header and
  // <main>; render it directly so no <main> nests inside another.
  return <ApplicationStudio jobId={id} />;
}

// `params` is URL data: read it inside the Suspense boundary (via the
// promise passed down unawaited) so navigations to this route can be
// instant instead of blocking on the shared prefetch.
export default function StudioPage({
  params,
}: PageProps<"/my-jobs/[id]/studio">) {
  return (
    <Suspense fallback={<ApplicationStudioFallback />}>
      <ApplicationStudioSection params={params} />
    </Suspense>
  );
}
