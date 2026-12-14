export interface SubmittedMaterial {
  id: string;
  fileName: string;
  shortLabel: string;
  approvedDate: string;
  actionLabel: string;
}

export interface StatusHistoryEntry {
  status: string;
  date: string;
}

export interface ApplicationDetailData {
  company: string;
  position: string;
  applicationId: string;
  appliedLabel: string;
  status: string;
  recruiterName: string;
  recruiterRole: string;
  recruiterEmail: string;
  location: string;
  matchScore: string;
  followUpRule: string;
  materials: SubmittedMaterial[];
  communication: {
    title: string;
    date: string;
    summary: string;
  };
  statusHistory: StatusHistoryEntry[];
  notesDefault: string;
}

/**
 * Application detail screens currently exist for a single demo application.
 * Add entries here (keyed by the id used in the tracker list) to make the
 * corresponding rows navigate to a detail screen.
 */
export const APPLICATION_DETAILS: Record<string, ApplicationDetailData> = {
  'stripe-senior-pd': {
    company: 'Stripe',
    position: 'Senior Product Designer',
    applicationId: 'APP-2026-031',
    appliedLabel: 'Applied Nov 28, 2026',
    status: 'Applied',
    recruiterName: 'Elena Rostova',
    recruiterRole: 'Design Recruiting Lead',
    recruiterEmail: 'erostova@stripe.com',
    location: 'Seattle, WA (Hybrid)',
    matchScore: '94%',
    followUpRule: 'Due today (5 BD)',
    materials: [
      {
        id: 'cv-v3',
        fileName: 'Alex_Rivera_Stripe_CV_v3.pdf',
        shortLabel: 'CV v3 (PDF)',
        approvedDate: 'Approved Nov 28, 2026',
        actionLabel: 'View PDF',
      },
      {
        id: 'cover-v2',
        fileName: 'Stripe_Cover_Letter_v2.docx',
        shortLabel: 'Cover Letter v2 (DOCX)',
        approvedDate: 'Approved Nov 28, 2026',
        actionLabel: 'View DOCX',
      },
    ],
    communication: {
      title: 'Application submitted via Stripe Careers',
      date: 'Nov 28, 2026',
      summary: 'Confirmation email received. No recruiter reply yet.',
    },
    statusHistory: [
      { status: 'Applied', date: 'Nov 28' },
      { status: 'Ready for Review', date: 'Nov 27' },
      { status: 'Preparing', date: 'Nov 26' },
    ],
    notesDefault: 'Highlight Checkout UI latency improvements if Elena replies.',
  },
};

export function getApplicationDetail(id: string): ApplicationDetailData | undefined {
  return APPLICATION_DETAILS[id];
}
