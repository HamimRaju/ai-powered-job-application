'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeftIcon } from './icons';
import type { RecruiterDetailData } from '../lib/recruiters';

interface RecruiterOutreachProps {
  recruiterId: string;
  recruiter: RecruiterDetailData;
}

/**
 * AI Recruiter Outreach composer: recruiter/job context rail (desktop),
 * duplicate-outreach warning, subject + body editor with copy/save state,
 * and a mobile sticky action bar. Renders its own sticky header — the
 * shell topbar and bottom nav stand aside on this route.
 */
export default function RecruiterOutreach({
  recruiterId,
  recruiter,
}: RecruiterOutreachProps) {
  const [subject, setSubject] = useState(
    'Re: Design Systems Lead — Tuesday 2:00 PM confirmation'
  );
  const [body, setBody] = useState(`Hi Sarah,

Thank you for the quick follow-up. Tuesday at 2:00 PM PT works well on my end for the systems architecture screen.

Ahead of the conversation, I attached an updated technical note on Pulse UI Token Engine covering how we reduced cross-platform token drift by 42%.

Looking forward to speaking with you and the team.

Best,
Alex Rivera`);

  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);

  const jobRole = recruiter.associatedApplication.role;

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(`Subject: ${subject}\n\n${body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in non-secure context
    }
  };

  const handleSaveDraft = () => {
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div className="flex-1 flex flex-col bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background font-body antialiased">
      {/* Responsive Sticky Header */}
      <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
        {/* Mobile Header */}
        <div className="flex lg:hidden items-center justify-between w-full">
          <Link
            href={`/recruiters/${recruiterId}`}
            className="inline-flex items-center gap-xs text-label-md font-label text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded transition-colors duration-state-change"
          >
            <ArrowLeftIcon className="w-4 h-4" />
            Back
          </Link>
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Outreach Composer
          </span>
          <button
            type="button"
            onClick={handleSaveDraft}
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-md">{saved ? 'Saved' : 'Save'}</span>
          </button>
        </div>

        {/* Desktop Header */}
        <div className="hidden lg:flex items-center justify-between w-full">
          <nav aria-label="Breadcrumb" className="flex items-center gap-sm min-w-0">
            <Link
              href={`/recruiters/${recruiterId}`}
              className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
            >
              {recruiter.name}
            </Link>
            <span
              className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            >
              /
            </span>
            <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
              AI Recruiter Outreach
            </span>
          </nav>

          <div className="flex items-center gap-sm">
            <button
              type="button"
              onClick={handleCopy}
              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              <span className="font-label text-label-md">
                {copied ? 'Copied' : 'Copy message'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleSaveDraft}
              className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
            >
              <span className="font-label text-label-lg">
                {saved ? 'Saved' : 'Save draft'}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl grid grid-cols-1 lg:grid-cols-12 gap-xl lg:gap-2xl items-start">
          {/* Left 4 cols on Desktop: Verified Recruiter & Job Context */}
          <aside className="hidden lg:flex lg:col-span-4 flex-col gap-lg">
            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-md">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Recruiter context
              </h2>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  {recruiter.name}
                </span>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {recruiter.designation} · {recruiter.company}
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                  {recruiter.email} (Verified)
                </span>
              </div>
            </div>

            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-md">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Job context
              </h2>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  {jobRole}
                </span>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Application {recruiter.associatedApplication.applicationId} · Match 91%
                </span>
              </div>
            </div>

            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-sm">
              <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Suggested personalized intro
              </h3>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Reference your Pulse UI Token Engine work alongside your Tuesday 2:00 PM
                availability.
              </p>
            </div>
          </aside>

          {/* Right 8 cols on Desktop: Composer with Duplicate Outreach Warning */}
          <section className="lg:col-span-8 flex flex-col gap-lg">
            {/* Duplicate Outreach Warning */}
            <div
              role="alert"
              className="p-md rounded-md bg-warning-container/60 border border-warning/30 flex items-start justify-between gap-md"
            >
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-sm lg:text-label-md text-on-warning-container">
                  Duplicate outreach check
                </span>
                <span className="text-body-sm text-on-warning-container">
                  You exchanged emails with {recruiter.name} on Dec 5 regarding {jobRole}.
                  Confirm this is a reply/follow-up before sending.
                </span>
              </div>
            </div>

            {/* Composer Card */}
            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-md lg:gap-lg">
              <span className="lg:hidden font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                To: {recruiter.email}
              </span>

              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Email subject
                </span>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                  Message body
                </span>
                <textarea
                  rows={10}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="w-full p-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none resize-y"
                />
              </label>

              <div className="hidden lg:flex items-center justify-end gap-sm pt-sm border-t border-light-outline-variant dark:border-dark-outline-variant">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                >
                  {copied ? 'Copied to clipboard' : 'Copy to clipboard'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="h-9 px-lg rounded bg-light-primary dark:bg-dark-primary text-label-lg font-label text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
                >
                  {saved ? 'Draft saved' : 'Save draft'}
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Mobile Sticky Bottom Action Bar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 px-lg py-md bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-t border-light-outline-variant dark:border-dark-outline-variant grid grid-cols-2 gap-sm">
        <button
          type="button"
          onClick={handleCopy}
          className="h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button
          type="button"
          onClick={handleSaveDraft}
          className="h-9 rounded bg-light-primary dark:bg-dark-primary text-label-md font-label text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
        >
          {saved ? 'Saved' : 'Save draft'}
        </button>
      </div>
    </div>
  );
}
