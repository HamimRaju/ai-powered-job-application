import { Suspense } from "react";
import FollowupComposer from "../../../components/followup-composer";

// Matches FollowupComposer's own loading state so the fallback does not
// shift layout when the streamed content replaces it.
function FollowupComposerFallback() {
  return (
    <div className="flex-1 flex items-center justify-center bg-light-background dark:bg-dark-background p-lg">
      <div
        role="status"
        className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        Loading follow-up…
      </div>
    </div>
  );
}

async function FollowupComposerSection({
  params,
}: {
  params: PageProps<"/follow-ups/[id]">["params"];
}) {
  const { id } = await params;
  // The composer owns its sticky header and <main>; render it directly so
  // no <main> nests inside another. Data is fetched live by reminder id.
  return <FollowupComposer followUpId={id} />;
}

// `params` is URL data: read it inside the Suspense boundary (via the
// promise passed down unawaited) so navigations to this route can be
// instant instead of blocking on the shared prefetch.
export default function FollowupComposerPage({
  params,
}: PageProps<"/follow-ups/[id]">) {
  return (
    <Suspense fallback={<FollowupComposerFallback />}>
      <FollowupComposerSection params={params} />
    </Suspense>
  );
}
