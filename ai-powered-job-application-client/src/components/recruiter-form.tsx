'use client';

import { useCallback, useState } from 'react';
import { ApiRequestError } from '@/lib/api';

export type RecruiterFormValues = {
  fullName: string;
  designation: string;
  company: string;
  email: string;
  linkedinUrl: string;
  contactSource: string;
  notes: string;
};

const EMPTY_VALUES: RecruiterFormValues = {
  fullName: '',
  designation: '',
  company: '',
  email: '',
  linkedinUrl: '',
  contactSource: '',
  notes: '',
};

const inputClass =
  'rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Props = {
  /** Performs the create/update request; throws on failure. */
  request: (
    values: RecruiterFormValues,
    options?: { acknowledgeDuplicate?: boolean },
  ) => Promise<void>;
  submitLabel: string;
  initial?: Partial<RecruiterFormValues>;
  onCancel?: () => void;
};

/**
 * Manual recruiter entry form (W7.1): every identity/contact value comes
 * from the user — nothing is generated or enriched. Client-side checks are
 * friendly mirrors of the server contract; the server remains authoritative
 * and its errors (including the W7.3 soft-duplicate confirm) render here.
 */
export default function RecruiterForm({
  request,
  submitLabel,
  initial,
  onCancel,
}: Props) {
  const [values, setValues] = useState<RecruiterFormValues>({
    ...EMPTY_VALUES,
    ...initial,
  });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof RecruiterFormValues, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [bypassAvailable, setBypassAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = useCallback((key: keyof RecruiterFormValues, value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setFieldErrors((previous) => ({ ...previous, [key]: undefined }));
  }, []);

  const validate = useCallback((): boolean => {
    const errors: Partial<Record<keyof RecruiterFormValues, string>> = {};
    if (!values.fullName.trim()) errors.fullName = 'Full name is required.';
    else if (values.fullName.trim().length > 120) {
      errors.fullName = 'Use 120 characters or fewer.';
    }
    if (!values.company.trim()) errors.company = 'Company is required.';
    if (!values.contactSource.trim()) {
      errors.contactSource = 'Where you found this contact is required.';
    }
    if (values.email.trim() && !EMAIL_PATTERN.test(values.email.trim())) {
      errors.email = 'Enter a valid work email address.';
    }
    if (values.linkedinUrl.trim()) {
      try {
        const url = new URL(values.linkedinUrl.trim());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          errors.linkedinUrl = 'Use an http(s) LinkedIn URL.';
        }
      } catch {
        errors.linkedinUrl = 'Enter a full LinkedIn URL (https://…).';
      }
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }, [values]);

  const submit = useCallback(
    async (acknowledgeDuplicate?: boolean) => {
      if (busy) return;
      setBusy(true);
      setServerError(null);
      setBypassAvailable(false);
      try {
        await request(
          {
            fullName: values.fullName.trim(),
            designation: values.designation.trim() || '',
            company: values.company.trim(),
            email: values.email.trim(),
            linkedinUrl: values.linkedinUrl.trim(),
            contactSource: values.contactSource.trim(),
            notes: values.notes.trim(),
          },
          acknowledgeDuplicate ? { acknowledgeDuplicate: true } : undefined,
        );
      } catch (caught) {
        if (caught instanceof ApiRequestError) {
          setServerError(caught.message);
          setBypassAvailable(
            caught.code === 'CONFLICT' && caught.details?.kind === 'soft',
          );
        } else {
          setServerError(
            caught instanceof Error ? caught.message : 'Request failed.',
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, request, values],
  );

  const handleSubmit = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      if (!validate()) return;
      void submit();
    },
    [submit, validate],
  );

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex flex-col gap-sm"
      aria-label="Recruiter form"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
        <div className="flex flex-col gap-xs">
          <label
            htmlFor="recruiter-fullName"
            className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Full name *
          </label>
          <input
            id="recruiter-fullName"
            type="text"
            required
            value={values.fullName}
            onChange={(e) => set('fullName', e.target.value)}
            aria-invalid={Boolean(fieldErrors.fullName)}
            className={`${inputClass} h-9 px-md`}
          />
          {fieldErrors.fullName && (
            <span className="text-body-sm text-light-error dark:text-dark-error">
              {fieldErrors.fullName}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-xs">
          <label
            htmlFor="recruiter-designation"
            className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Designation
          </label>
          <input
            id="recruiter-designation"
            type="text"
            value={values.designation}
            onChange={(e) => set('designation', e.target.value)}
            placeholder="Staff Technical Recruiter"
            className={`${inputClass} h-9 px-md`}
          />
        </div>

        <div className="flex flex-col gap-xs">
          <label
            htmlFor="recruiter-company"
            className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Company *
          </label>
          <input
            id="recruiter-company"
            type="text"
            required
            value={values.company}
            onChange={(e) => set('company', e.target.value)}
            aria-invalid={Boolean(fieldErrors.company)}
            className={`${inputClass} h-9 px-md`}
          />
          {fieldErrors.company && (
            <span className="text-body-sm text-light-error dark:text-dark-error">
              {fieldErrors.company}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-xs">
          <label
            htmlFor="recruiter-email"
            className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Work email
          </label>
          <input
            id="recruiter-email"
            type="email"
            value={values.email}
            onChange={(e) => set('email', e.target.value)}
            placeholder="name@company.com"
            aria-invalid={Boolean(fieldErrors.email)}
            className={`${inputClass} h-9 px-md`}
          />
          {fieldErrors.email && (
            <span className="text-body-sm text-light-error dark:text-dark-error">
              {fieldErrors.email}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-xs sm:col-span-2">
          <label
            htmlFor="recruiter-linkedinUrl"
            className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            LinkedIn URL
          </label>
          <input
            id="recruiter-linkedinUrl"
            type="url"
            value={values.linkedinUrl}
            onChange={(e) => set('linkedinUrl', e.target.value)}
            placeholder="https://linkedin.com/in/…"
            aria-invalid={Boolean(fieldErrors.linkedinUrl)}
            className={`${inputClass} h-9 px-md`}
          />
          {fieldErrors.linkedinUrl && (
            <span className="text-body-sm text-light-error dark:text-dark-error">
              {fieldErrors.linkedinUrl}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-xs sm:col-span-2">
          <label
            htmlFor="recruiter-contactSource"
            className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Contact source *
          </label>
          <input
            id="recruiter-contactSource"
            type="text"
            required
            value={values.contactSource}
            onChange={(e) => set('contactSource', e.target.value)}
            placeholder="Where you found them — e.g. Careers page, referral"
            aria-invalid={Boolean(fieldErrors.contactSource)}
            className={`${inputClass} h-9 px-md`}
          />
          {fieldErrors.contactSource && (
            <span className="text-body-sm text-light-error dark:text-dark-error">
              {fieldErrors.contactSource}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-xs sm:col-span-2">
          <label
            htmlFor="recruiter-notes"
            className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Notes
          </label>
          <textarea
            id="recruiter-notes"
            rows={3}
            value={values.notes}
            onChange={(e) => set('notes', e.target.value)}
            placeholder="Context, preferences, conversation highlights…"
            className={`${inputClass} p-sm resize-y`}
          />
        </div>
      </div>

      {serverError && (
        <div role="alert" className="flex flex-wrap items-center gap-sm">
          <span className="text-body-sm text-light-error dark:text-dark-error">
            {serverError}
          </span>
          {bypassAvailable && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit(true)}
              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              Save anyway
            </button>
          )}
        </div>
      )}

      <div className="flex items-center gap-sm pt-xs">
        <button
          type="submit"
          disabled={busy}
          className="h-9 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
        >
          <span className="font-label text-label-lg">
            {busy ? 'Saving…' : submitLabel}
          </span>
        </button>
        {onCancel && (
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
