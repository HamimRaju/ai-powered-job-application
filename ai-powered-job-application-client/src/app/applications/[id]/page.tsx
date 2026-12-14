import { Suspense } from "react";
import ApplicationDetail from "../../../components/application-detail";

// Matches ApplicationDetail's own loading state so the fallback does not
// shift layout when the streamed content replaces it.
function ApplicationDetailFallback() {
  return (
    <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
      <div
        role="status"
        className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        Loading application…
      </div>
    </div>
  );
}

async function ApplicationDetailSection({
  params,
}: {
  params: PageProps<"/applications/[id]">["params"];
}) {
  const { id } = await params;
  return <ApplicationDetail applicationId={id} />;
}

// `params` is URL data: read it inside the Suspense boundary (via the
// promise passed down unawaited) so navigations to this route can be
// instant instead of blocking on the shared prefetch.
export default function ApplicationDetailPage({
  params,
}: PageProps<"/applications/[id]">) {
  return (
    <main className="flex-1">
      <Suspense fallback={<ApplicationDetailFallback />}>
        <ApplicationDetailSection params={params} />
      </Suspense>
    </main>
  );
}
