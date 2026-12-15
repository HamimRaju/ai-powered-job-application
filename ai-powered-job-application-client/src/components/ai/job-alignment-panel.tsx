'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  AiConsentDto,
  JobAnalysisDto,
  JobAnalysisViewDto,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { describeAiError, formatRetryAfter, isConsentError, type AiUiError } from './ai-errors';
import AiConsentDialog from './ai-consent-dialog';

type LoadState = 'loading' | 'ready' | 'not-found' | 'error';

const cardClass =
  'bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md';

const BREAKDOWN = [
  { key: 'skillMatch', label: 'Skill match', weight: 40 },
  { key: 'experienceRelevance', label: 'Experience relevance', weight: 25 },
  { key: 'projectEvidence', label: 'Project evidence', weight: 20 },
  { key: 'qualificationCoverage', label: 'Qualification coverage', weight: 15 },
] as const;

/**
 * Profile alignment panel (D-33 score, D-34 consent): runs the job analysis,
 * renders the estimate with its breakdown and limitations, evidence-backed
 * matches/gaps/recommendations, and lets the user view prior analyses and
 * regenerate — history is append-only and never destroyed.
 */
export default function JobAlignmentPanel({ jobId }: { jobId: string }) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [view, setView] = useState<JobAnalysisViewDto | null>(null);
  const [consent, setConsent] = useState<AiConsentDto | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [pendingRegenerate, setPendingRegenerate] = useState(false);
  const [error, setError] = useState<AiUiError | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadState('loading');
    try {
      const [analysisRes, consentRes] = await Promise.all([
        apiFetch<{ data: JobAnalysisViewDto }>(
          `/api/v1/ai/job-analysis?jobId=${encodeURIComponent(jobId)}`,
        ),
        apiFetch<{ data: AiConsentDto }>('/api/v1/ai/consent'),
      ]);
      setView(analysisRes.data);
      setConsent(consentRes.data);
      setSelectedId(null);
      setLoadState('ready');
    } catch (caught) {
      if (caught instanceof Error && 'status' in caught && (caught as { status: number }).status === 404) {
        setLoadState('not-found');
        return;
      }
      setLoadState('error');
      setError(describeAiError(caught));
    }
  }, [jobId]);

  useEffect(() => {
    // Defer to a microtask: load() sets state, and the lint rule forbids
    // synchronous state updates in an effect body.
    queueMicrotask(() => void load());
  }, [load]);

  // Consent-free execution, split from the gate below: after the dialog
  // grants consent, the captured `runAnalysis` closure still holds the old
  // (ungranted) consent and would re-open the dialog instead of running.
  const executeAnalysis = useCallback(
    async (regenerate: boolean) => {
      if (running) return;
      setRunning(true);
      setError(null);
      setNote(null);
      try {
        const result = await apiFetch<{
          data: { cached: boolean };
        }>('/api/v1/ai/job-analysis', {
          method: 'POST',
          body: JSON.stringify({ jobId, regenerate }),
        });
        const refreshed = await apiFetch<{ data: JobAnalysisViewDto }>(
          `/api/v1/ai/job-analysis?jobId=${encodeURIComponent(jobId)}`,
        );
        setView(refreshed.data);
        setSelectedId(null);
        setNote(
          result.data.cached
            ? 'Identical inputs were already analyzed — the existing result was reused, no new AI call.'
            : null,
        );
      } catch (caught) {
        if (isConsentError(caught)) {
          setConsent((current) =>
            current
              ? { ...current, consent: { ...current.consent, granted: false } }
              : current,
          );
          setConsentOpen(true);
        } else {
          setError(describeAiError(caught));
        }
      } finally {
        setRunning(false);
      }
    },
    [jobId, running],
  );

  const runAnalysis = useCallback(
    async (regenerate: boolean) => {
      if (running) return;
      if (!consent?.configured) {
        setError(describeAiError({ code: 'AI_NOT_CONFIGURED', message: '', status: 409 }));
        return;
      }
      if (!consent.consent.granted) {
        setPendingRegenerate(regenerate);
        setConsentOpen(true);
        return;
      }
      await executeAnalysis(regenerate);
    },
    [consent, executeAnalysis, running],
  );

  if (loadState === 'loading') {
    return (
      <section aria-label="AI alignment analysis" className={`${cardClass} overflow-hidden`}>
        <div className="p-lg border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Profile alignment
          </h2>
        </div>
        <div role="status" className="p-lg font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Loading analysis…
        </div>
      </section>
    );
  }

  if (loadState === 'not-found' || loadState === 'error') {
    return (
      <section aria-label="AI alignment analysis" className={`${cardClass} overflow-hidden`}>
        <div className="p-lg border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Profile alignment
          </h2>
        </div>
        <div className="p-lg flex flex-col gap-sm">
          <span className="text-body-sm text-light-error dark:text-dark-error" role="alert">
            {loadState === 'not-found'
              ? 'Could not load the analysis for this job.'
              : (error?.message ?? 'Could not load the analysis.')}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="self-start h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            Retry
          </button>
        </div>
      </section>
    );
  }

  const latest = view?.latest ?? null;
  const history = view?.history ?? [];
  const shown: JobAnalysisDto | null = selectedId
    ? (history.find((item) => item.analysisId === selectedId) ?? latest)
    : latest;
  const viewingHistory = Boolean(selectedId && shown && latest && shown.analysisId !== latest.analysisId);

  const configured = consent?.configured ?? false;
  const granted = consent?.consent.granted ?? false;

  return (
    <section
      aria-label="AI alignment analysis"
      className={`${cardClass} overflow-hidden flex flex-col`}
    >
      <div className="p-lg border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container flex items-center justify-between gap-sm">
        <div className="flex flex-col">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Profile alignment
          </h2>
          <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {latest
              ? `Estimate from your verified profile · ${formatDateTime(latest.generatedAt)}`
              : 'Evidence-based estimate, never a guarantee'}
          </span>
        </div>
        {shown && (
          <button
            type="button"
            disabled={running}
            onClick={() => void runAnalysis(true)}
            className="h-8 px-sm shrink-0 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-sm">
              {running ? 'Analyzing…' : 'Regenerate'}
            </span>
          </button>
        )}
      </div>

      <div className="p-lg flex flex-col gap-md">
        {running && (
          <div role="status" className="flex items-center gap-sm">
            <span className="w-2 h-2 rounded-full bg-light-primary dark:bg-dark-primary animate-pulse" />
            <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
              Analyzing your verified profile against this posting…
            </span>
          </div>
        )}

        {error && !running && (
          <div
            role="alert"
            className="p-md rounded bg-light-error-container/60 dark:bg-dark-error-container/60 border border-light-error/30 flex flex-col gap-xs"
          >
            <span className="text-body-sm text-light-error dark:text-dark-error">
              {error.message}
            </span>
            {error.retryAfterSeconds !== null && (
              <span className="text-body-sm text-light-error dark:text-dark-error">
                Try again {formatRetryAfter(error.retryAfterSeconds)}.
              </span>
            )}
          </div>
        )}

        {note && (
          <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {note}
          </span>
        )}

        {!configured && !running && !error && (
          <div className="flex flex-col gap-xs">
            <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
              AI is not configured on this server.
            </span>
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Profile alignment analysis stays off until a provider API key is
              configured — every other feature keeps working without it.
            </span>
          </div>
        )}

        {configured && !granted && !shown && !running && (
          <div className="flex flex-col gap-sm">
            <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
              No analysis for this job yet.
            </span>
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Run the analysis to compare this posting with your verified
              profile. You will see exactly what data is sent before anything
              leaves the server.
            </span>
          </div>
        )}

        {configured && !granted && !shown && (
          <button
            type="button"
            disabled={running}
            onClick={() => void runAnalysis(false)}
            className="self-start h-9 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">{running ? 'Analyzing…' : 'Analyze fit'}</span>
          </button>
        )}

        {configured && !granted && latest && (
          <div className="p-md rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-xs">
            <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              Consent required for new AI calls
            </span>
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              The last result is shown read-only. Enable external AI
              processing in Settings (or below) to regenerate.
            </span>
          </div>
        )}

        {shown && (
          <>
            {/* Match score — always an estimate, never a bare number (W2.8) */}
            <div className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <div className="flex items-baseline gap-sm">
                  <span className="font-mono text-headline-lg tabular-nums text-light-primary dark:text-dark-primary">
                    {shown.overallMatch}%
                  </span>
                  <span className="px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container font-label text-label-sm">
                    estimate
                  </span>
                </div>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Overall match · method {shown.scoreMethod}
                </span>
              </div>
            </div>

            {/* Breakdown with fixed adopted weights (D-33) */}
            <dl className="flex flex-col gap-xs">
              {BREAKDOWN.map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-sm border-b border-light-outline-variant/60 dark:border-dark-outline-variant/60 pb-xs last:border-b-0"
                >
                  <dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {row.label}
                    <span className="text-light-outline-variant dark:text-dark-outline-variant">
                      {' '}
                      · {row.weight}% weight
                    </span>
                  </dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums">
                    {Math.round(row.key === 'skillMatch' ? shown.skillMatch : row.key === 'experienceRelevance' ? shown.experienceRelevance : row.key === 'projectEvidence' ? shown.projectEvidence : shown.qualificationCoverage) * 100}
                    %
                  </dd>
                </div>
              ))}
            </dl>

            {shown.consistencyNotes.length > 0 && (
              <div className="flex flex-col gap-xs p-sm rounded bg-light-warning-container dark:bg-dark-warning-container border border-light-warning dark:border-dark-warning">
                <span className="font-label text-label-sm text-light-on-warning-container dark:text-dark-on-warning-container">
                  Consistency notes — read before relying on this estimate
                </span>
                <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-warning-container dark:text-dark-on-warning-container">
                  {shown.consistencyNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </div>
            )}

            <details className="flex flex-col gap-xs">
              <summary className="cursor-pointer font-label text-label-md text-light-primary dark:text-dark-primary">
                About this score
              </summary>
              <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {shown.scoreLimitations.map((limitation) => (
                  <li key={limitation}>{limitation}</li>
                ))}
              </ul>
            </details>

            {viewingHistory && (
              <div className="flex items-center justify-between gap-sm p-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant">
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Viewing an earlier analysis ({formatDateTime(shown.generatedAt)}).
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                >
                  Show latest
                </button>
              </div>
            )}

            {/* Overview */}
            <div className="flex flex-col gap-xs">
              <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Overview
              </h3>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {shown.overview.summary}
              </p>
              <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {shown.overview.keyRequirements.map((item) => (
                  <li key={item.label}>
                    {item.label}
                    {item.importance === 'unclassified' ? (
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {' '}
                        · classification unavailable (older analysis)
                      </span>
                    ) : (
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {' '}
                        · {item.importance}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            {/* Matched vs missing skills */}
            <div className="flex flex-col gap-sm">
              <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Matched skills (evidence in your profile)
              </h3>
              {shown.matchedSkills.length > 0 ? (
                <div className="flex flex-wrap gap-xs">
                  {shown.matchedSkills.map((item) => (
                    <span
                      key={`${item.skill}-${item.evidenceRef}`}
                      title={`Evidence: ${item.evidenceRef}`}
                      className="px-sm py-xs rounded bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container text-label-sm font-label"
                    >
                      {item.skill}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  No skill in the posting matches your verified profile data.
                </span>
              )}
            </div>

            {shown.missingSkills.length > 0 && (
              <div className="flex flex-col gap-sm">
                <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Not in your profile — do not claim
                </h3>
                {(
                  [
                    ['required', 'Required — not in your profile'],
                    ['preferred', 'Preferred — not in your profile'],
                    ['unclassified', 'Not in your profile — classification unavailable (older analysis)'],
                  ] as const
                ).map(([level, heading]) => {
                  const group = shown.missingSkills.filter((item) => item.importance === level);
                  if (group.length === 0) return null;
                  return (
                    <div key={level} className="flex flex-col gap-xs">
                      <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {heading}
                      </span>
                      <ul className="flex flex-col gap-xs">
                        {group.map((item) => (
                          <li
                            key={item.skill}
                            className="text-body-sm text-light-on-surface dark:text-dark-on-surface"
                          >
                            <span className="font-label text-label-md">{item.skill}</span>
                            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {' '}
                              — {item.note}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}

            {shown.relevantProjects.length > 0 && (
              <div className="flex flex-col gap-sm">
                <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Relevant projects
                </h3>
                <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  {shown.relevantProjects.map((item) => (
                    <li key={`${item.name}-${item.evidenceRef}`} title={`Evidence: ${item.evidenceRef}`}>
                      {item.name}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Recommendations */}
            <div className="flex flex-col gap-sm pt-md border-t border-light-outline-variant dark:border-dark-outline-variant">
              <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Application recommendations
              </h3>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {shown.recommendations.strategy}
              </p>
              <ol className="list-decimal pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {shown.recommendations.priorityActions.map((item) => (
                  <li key={item.action}>
                    {item.action}
                    <span className="block text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {item.rationale}
                    </span>
                  </li>
                ))}
              </ol>
              {shown.recommendations.tailoringAngles.length > 0 && (
                <div className="flex flex-col gap-xs">
                  <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface">
                    Tailoring angles
                  </span>
                  <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {shown.recommendations.tailoringAngles.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {shown.recommendations.avoidClaims.length > 0 && (
                <div className="flex flex-col gap-xs">
                  <span className="font-label text-label-sm text-light-error dark:text-dark-error">
                    Avoid claiming
                  </span>
                  <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface dark:text-dark-on-surface">
                    {shown.recommendations.avoidClaims.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* CV suggestions + gaps */}
            {shown.cvImprovements.length > 0 && (
              <div className="flex flex-col gap-xs">
                <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  CV improvements
                </h3>
                <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {shown.cvImprovements.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {shown.qualificationGaps.length > 0 && (
              <div className="flex flex-col gap-xs">
                <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Evidence needed
                </h3>
                <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {shown.qualificationGaps.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {/* First-run action when there is no result yet */}
        {configured && granted && !latest && (
          <button
            type="button"
            disabled={running}
            onClick={() => void runAnalysis(false)}
            className="self-start h-9 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">{running ? 'Analyzing…' : 'Analyze fit'}</span>
          </button>
        )}

        {/* Prior analyses — append-only history (D-35) */}
        {history.length > 0 && (
          <div className="flex flex-col gap-xs pt-md border-t border-light-outline-variant dark:border-dark-outline-variant">
            <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              Previous analyses ({history.length})
            </h3>
            <div className="flex flex-col gap-xs">
              {history.map((item) => (
                <button
                  key={item.analysisId}
                  type="button"
                  onClick={() => setSelectedId(item.analysisId)}
                  className={`flex items-center justify-between gap-sm px-sm py-xs rounded border text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                    shown?.analysisId === item.analysisId
                      ? 'border-light-primary dark:border-dark-primary bg-light-primary-container/30 dark:bg-dark-primary-container/30'
                      : 'border-light-outline-variant dark:border-dark-outline-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container'
                  }`}
                >
                  <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                    {formatDateTime(item.generatedAt)}
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {item.overallMatch}%
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <AiConsentDialog
        open={consentOpen}
        consent={consent}
        onClose={() => {
          setConsentOpen(false);
          setPendingRegenerate(false);
        }}
        onGranted={(updated) => {
          setConsent(updated);
          setConsentOpen(false);
          const regenerate = pendingRegenerate;
          setPendingRegenerate(false);
          // Consent was just granted server-side; bypass the gate (whose
          // closure still sees the old ungranted consent) and run directly.
          queueMicrotask(() => void executeAnalysis(regenerate));
        }}
      />
    </section>
  );
}
