import { Suspense } from "react";
import RecruiterDetail from "../../../components/recruiter-detail";

// Matches RecruiterDetail's own loading state so the fallback does not
// shift layout when the streamed content replaces it.
function RecruiterDetailFallback() {
  return (
    <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
      <div
        role="status"
        className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        Loading recruiter…
      </div>
    </div>
  );
}

async function RecruiterDetailSection({
  params,
}: {
  params: PageProps<"/recruiters/[id]">["params"];
}) {
  const { id } = await params;
  return <RecruiterDetail recruiterId={id} />;
}

// `params` is URL data: read it inside the Suspense boundary (via the
// promise passed down unawaited) so navigations to this route can be
// instant instead of blocking on the shared prefetch.
export default function RecruiterDetailPage({
  params,
}: PageProps<"/recruiters/[id]">) {
  return (
    <main className="flex-1">
      <Suspense fallback={<RecruiterDetailFallback />}>
        <RecruiterDetailSection params={params} />
      </Suspense>
    </main>
  );
}
