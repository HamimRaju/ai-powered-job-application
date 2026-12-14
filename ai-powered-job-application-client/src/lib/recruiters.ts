export interface TimelineEntry {
  id: string;
  title: string;
  date: string;
  summary: string;
}

export interface RecruiterDetailData {
  name: string;
  designation: string;
  company: string;
  email: string;
  linkedinDisplay: string;
  linkedinHref: string;
  lastContacted: string;
  associatedApplication: {
    role: string;
    company: string;
    applicationId: string;
    appliedDate: string;
    status: string;
  };
  timeline: TimelineEntry[];
}

/**
 * Recruiter detail screens currently exist for a single demo recruiter.
 * Add entries here to make the corresponding names in the recruiters list
 * navigate to a detail screen.
 */
export const RECRUITER_DETAILS: Record<string, RecruiterDetailData> = {
  'sarah-chen': {
    name: 'Sarah Chen',
    designation: 'Staff Technical Recruiter',
    company: 'Vercel',
    email: 'sarah.chen@vercel.com',
    linkedinDisplay: 'linkedin.com/in/sarahchen-recruiting',
    linkedinHref: '#li',
    lastContacted: 'Dec 5, 2026 · 5h ago (Inbound)',
    associatedApplication: {
      role: 'Design Systems Lead',
      company: 'Vercel',
      applicationId: 'APP-2026-019',
      appliedDate: 'Applied Nov 18',
      status: 'Offer',
    },
    timeline: [
      {
        id: 'tl-1',
        title: 'Inbound email · Interview scheduling',
        date: 'Dec 5, 2026',
        summary:
          '"Hi Alex, the team loved your Pulse UI walkthrough. Are you free Tuesday at 2:00 PM?"',
      },
      {
        id: 'tl-2',
        title: 'Outbound email · Initial application follow-up',
        date: 'Nov 21, 2026',
        summary: 'Sent tailored resume and GitHub token engine link.',
      },
    ],
  },
};

export function getRecruiterDetail(id: string): RecruiterDetailData | undefined {
  return RECRUITER_DETAILS[id];
}
