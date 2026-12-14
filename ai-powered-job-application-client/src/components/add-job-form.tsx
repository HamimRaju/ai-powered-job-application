'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import type {
  JobEmploymentType,
  JobWorkMode,
} from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';

const fieldLabelClass =
  'font-label text-label-md text-light-on-surface dark:text-dark-on-surface';

const idleBorder = 'border-light-outline-variant dark:border-dark-outline-variant';
const errorBorder = 'border-light-error dark:border-dark-error';

const inputClass = `h-9 px-md rounded border bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none`;

const selectClass = `h-9 px-sm lg:px-md rounded border ${idleBorder} bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none`;

const sectionCardClass =
  'lg:bg-light-surface-container-lowest dark:lg:bg-dark-surface-container-low lg:border lg:border-light-outline-variant dark:lg:border-dark-outline-variant lg:rounded-md lg:p-xl';

const cancelLinkClass =
  'flex-1 lg:flex-none h-9 lg:h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant lg:border-transparent dark:lg:border-transparent bg-light-surface-container-lowest dark:bg-dark-surface-container lg:bg-transparent dark:lg:bg-transparent text-light-on-surface dark:text-dark-on-surface lg:text-light-on-surface-variant dark:lg:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change';

type DuplicateInfo = { kind: 'soft' | 'hard'; existingId?: string };

export default function AddJobForm() {
  const router = useRouter();
  const [form, setForm] = useState({
    title: '',
    company: '',
    location: '',
    workMode: 'remote' as JobWorkMode,
    employmentType: 'full_time' as JobEmploymentType,
    salaryRange: '',
    jobUrl: '',
    deadline: '',
    description: '',
  });

  const [showValidationError, setShowValidationError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateInfo | null>(null);

  const hasMissingRequired =
    !form.title.trim() ||
    !form.company.trim() ||
    !form.location.trim() ||
    !form.description.trim();

  const submit = async (acknowledgeDuplicate: boolean) => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload = {
        title: form.title.trim(),
        company: form.company.trim(),
        location: form.location.trim(),
        employmentType: form.employmentType,
        workMode: form.workMode,
        salaryRange: form.salaryRange.trim() || null,
        url: form.jobUrl.trim() || null,
        deadline: form.deadline || null,
        description: form.description.trim(),
        source: 'manual',
        ...(acknowledgeDuplicate ? { acknowledgeDuplicate: true } : {}),
      };
      const result = await apiFetch<{ data: { id: string } }>('/api/v1/jobs', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      router.push(`/my-jobs/${result.data.id}`);
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.code === 'CONFLICT') {
        const kind = caught.details?.kind === 'soft' ? 'soft' : 'hard';
        const existingId =
          typeof caught.details?.existingId === 'string'
            ? caught.details.existingId
            : undefined;
        setDuplicate({ kind, existingId });
        setSubmitError(caught.message);
      } else {
        setDuplicate(null);
        setSubmitError(
          caught instanceof Error ? caught.message : 'Request failed.',
        );
      }
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (hasMissingRequired) {
      setShowValidationError(true);
      return;
    }
    setShowValidationError(false);
    void submit(duplicate?.kind === 'soft' ? true : false);
  };

  return (
    <form
      id="add-job-form"
      onSubmit={handleSubmit}
      noValidate
      className="max-w-3xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl"
    >
      {/* Desktop Intro Header */}
      <div className="hidden lg:flex flex-col gap-xs border-b border-light-outline-variant dark:border-dark-outline-variant pb-lg">
        <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
          Add Job
        </h1>
        <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Enter role details and paste the full job description.
        </p>
      </div>

      {/* Duplicate confirmation / submit errors */}
      {submitError && (
        <div
          role="alert"
          className="px-md py-sm rounded border border-light-error/30 dark:border-dark-error/30 bg-light-error-container/40 dark:bg-dark-error-container/40 flex flex-col gap-xs"
        >
          <span className="text-body-sm text-light-error dark:text-dark-error">
            {submitError}
          </span>
          {duplicate?.kind === 'hard' && duplicate.existingId && (
            <Link
              href={`/my-jobs/${duplicate.existingId}`}
              className="text-label-md font-label text-light-primary dark:text-dark-primary hover:underline"
            >
              Open the existing job
            </Link>
          )}
          {duplicate?.kind === 'soft' && (
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Press “Save job” again to save it anyway.
            </span>
          )}
        </div>
      )}

      {/* Core Role Details */}
      <section
        className={`${sectionCardClass} flex flex-col gap-lg`}
      >
        <h2 className="hidden lg:block font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
          Role details
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-lg">
          <label className="flex flex-col gap-xs">
            <span className={fieldLabelClass}>Job title *</span>
            <input
              type="text"
              required
              placeholder="e.g. Staff Product Designer"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className={`${inputClass} ${
                showValidationError && !form.title.trim() ? errorBorder : idleBorder
              }`}
            />
          </label>

          <label className="flex flex-col gap-xs">
            <span className={fieldLabelClass}>Company name *</span>
            <input
              type="text"
              required
              placeholder="e.g. Linear"
              value={form.company}
              onChange={(e) => setForm({ ...form, company: e.target.value })}
              className={`${inputClass} ${
                showValidationError && !form.company.trim() ? errorBorder : idleBorder
              }`}
            />
          </label>

          <label className="flex flex-col gap-xs">
            <span className={fieldLabelClass}>Location *</span>
            <input
              type="text"
              required
              placeholder="e.g. San Francisco, CA or US / EU"
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              className={`${inputClass} ${
                showValidationError && !form.location.trim() ? errorBorder : idleBorder
              }`}
            />
          </label>

          {/* Side-by-side on mobile, grid cells on md+ */}
          <div className="grid grid-cols-2 gap-md md:contents">
            <label className="flex flex-col gap-xs">
              <span className={fieldLabelClass}>Work mode</span>
              <select
                value={form.workMode}
                onChange={(e) =>
                  setForm({ ...form, workMode: e.target.value as JobWorkMode })
                }
                className={selectClass}
              >
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On-site</option>
              </select>
            </label>

            <label className="flex flex-col gap-xs">
              <span className={fieldLabelClass}>
                <span className="lg:hidden">Type</span>
                <span className="hidden lg:inline">Employment type</span>
              </span>
              <select
                value={form.employmentType}
                onChange={(e) =>
                  setForm({
                    ...form,
                    employmentType: e.target.value as JobEmploymentType,
                  })
                }
                className={selectClass}
              >
                <option value="full_time">Full-time</option>
                <option value="part_time">Part-time</option>
                <option value="contract">Contract</option>
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-xs">
            <span className={fieldLabelClass}>Salary range (optional)</span>
            <input
              type="text"
              placeholder="e.g. $185,000 – $215,000"
              value={form.salaryRange}
              onChange={(e) => setForm({ ...form, salaryRange: e.target.value })}
              className={`${inputClass} font-mono text-mono-md`}
            />
          </label>

          <label className="flex flex-col gap-xs">
            <span className={fieldLabelClass}>Job URL (optional)</span>
            <input
              type="url"
              placeholder="https://company.com/careers/role"
              value={form.jobUrl}
              onChange={(e) => setForm({ ...form, jobUrl: e.target.value })}
              className={inputClass}
            />
          </label>

          <label className="flex flex-col gap-xs">
            <span className={fieldLabelClass}>Application deadline (optional)</span>
            <input
              type="date"
              value={form.deadline}
              onChange={(e) => setForm({ ...form, deadline: e.target.value })}
              className={`${inputClass} font-mono text-mono-md`}
            />
          </label>
        </div>
      </section>

      {/* Manual Job Description Paste */}
      <section
        className={`${sectionCardClass} flex flex-col gap-xs lg:gap-md`}
      >
        <div className="flex items-center justify-between">
          <label
            htmlFor="field-description"
            className="font-label lg:font-title text-label-md lg:text-title-md text-light-on-surface dark:text-dark-on-surface"
          >
            Job description *
          </label>
          <span className="hidden lg:inline font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Paste plain text directly
          </span>
        </div>

        <textarea
          id="field-description"
          rows={7}
          required
          placeholder="Paste the full job description, responsibilities, and requirements here…"
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          className={`w-full p-md rounded border ${
            showValidationError && hasMissingRequired ? errorBorder : idleBorder
          } bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none`}
        />

        {showValidationError && hasMissingRequired && (
          <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
            Please complete all required fields (*) before saving.
          </span>
        )}
      </section>

      {/* Responsive Save / Cancel Footer */}
      <div className="flex items-center justify-end gap-sm pt-sm lg:pt-md lg:border-t lg:border-light-outline-variant dark:lg:border-dark-outline-variant">
        <div className="flex items-center gap-sm w-full lg:w-auto">
          <Link href="/my-jobs" className={cancelLinkClass}>
            <span className="font-label text-label-lg">Cancel</span>
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 lg:flex-none h-9 lg:h-8 px-lg rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">
              {submitting ? 'Saving…' : 'Save job'}
            </span>
          </button>
        </div>
      </div>
    </form>
  );
}
