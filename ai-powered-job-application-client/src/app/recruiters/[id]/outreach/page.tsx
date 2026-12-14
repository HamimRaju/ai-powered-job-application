import { Suspense } from "react";
import { notFound } from "next/navigation";
import RecruiterOutreach from "../../../../components/recruiter-outreach";
import { getRecruiterDetail, RECRUITER_DETAILS } from "../../../../lib/recruiters";

export function generateStaticParams() {
  return Object.keys(RECRUITER_DETAILS).map((id) => ({ id }));
}

function RecruiterOutreachFallback() {
  return (
    <main className="mx-auto w-full max-w-5xl px-lg py-2xl">
      <p
        role="status"
        className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        Loading recruiter…
      </p>
    </main>
  );
}

async function RecruiterOutreachSection({
  params,
}: {
  params: PageProps<"/recruiters/[id]/outreach">["params"];
}) {
  const { id } = await params;
  const recruiter = getRecruiterDetail(id);
  if (!recruiter) notFound();

  // The composer owns its sticky header and <main>; render it directly so
  // no <main> nests inside another (the shell landmark comes from it).
  return <RecruiterOutreach recruiterId={id} recruiter={recruiter} />;
}

// `params` is URL data: read it inside the Suspense boundary (via the
// promise passed down unawaited) so navigations to this route can be
// instant instead of blocking on the shared prefetch.
export default function RecruiterOutreachPage({
  params,
}: PageProps<"/recruiters/[id]/outreach">) {
  return (
    <Suspense fallback={<RecruiterOutreachFallback />}>
      <RecruiterOutreachSection params={params} />
    </Suspense>
  );
}
