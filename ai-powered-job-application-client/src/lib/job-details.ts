export interface MatchedProject {
  id: string;
  name: string;
  source: string;
  evidence: string;
}

export interface JobDetailData {
  company: string;
  title: string;
  deadline: string;
  location: string;
  workMode: string;
  employmentType: string;
  salaryRange: string;
  description: string;
  responsibilities: string[];
  requiredSkills: string[];
  preferredQualifications: string[];
  analysis: {
    verifiedSource: string;
    overallMatch: number;
    skillMatch: number;
    experienceMatch: number;
    missingQualification: {
      skill: string;
      evidence: string;
    };
    matchedProjects: MatchedProject[];
    cvImprovements: string[];
    potentialConcern: string;
  };
}

/**
 * Job detail screens currently exist for a single demo job. Add entries here
 * to make the corresponding "Inspect" links navigate to a detail screen.
 */
export const JOB_DETAILS: Record<string, JobDetailData> = {
  'linear-staff-pd': {
    company: 'Linear',
    title: 'Staff Product Designer',
    deadline: 'Dec 15, 2026',
    location: 'US / EU',
    workMode: 'Remote',
    employmentType: 'Full-time',
    salaryRange: '$185,000 – $215,000',
    description:
      'Lead core workflow architecture and design systems at Linear. You will partner directly with product engineers to design fast, keyboard-first interfaces, evolve our cross-platform token architecture, and ship high-craft software without unnecessary process.',
    responsibilities: [
      'Own end-to-end UX architecture for issue triage, planning cycles, and keyboard command surfaces.',
      'Maintain and evolve the shared design token and component specification with frontend engineering.',
      'Prototype complex interactions directly in code (React, TypeScript, CSS) to validate speed and ergonomics.',
    ],
    requiredSkills: [
      'Design Systems',
      'React & TypeScript',
      'Keyboard-first UX',
      'Figma Tokens',
    ],
    preferredQualifications: [
      'Experience designing developer tools or B2B productivity software.',
      'Working familiarity with GraphQL schema federation and local-first sync engines.',
    ],
    analysis: {
      verifiedSource: "Verified against Alex's CV & GitHub",
      overallMatch: 86,
      skillMatch: 88,
      experienceMatch: 84,
      missingQualification: {
        skill: 'GraphQL schema federation',
        evidence:
          'No GraphQL federation mentions in Base_Resume_2026.pdf or connected GitHub repos. Do not claim this skill.',
      },
      matchedProjects: [
        {
          id: 'pulse-ui',
          name: 'Pulse UI Token Engine',
          source: 'GitHub',
          evidence:
            'Directly evidences "shared design token architecture" (TypeScript + CSS variables).',
        },
        {
          id: 'commandbar-kit',
          name: 'CommandBar Kit',
          source: 'Resume p.1',
          evidence:
            'Evidences keyboard-first command palette UX shipped to 40k weekly users.',
        },
      ],
      cvImprovements: [
        'Move Pulse UI Token Engine above marketing site work to highlight systems ownership first.',
        'Quantify latency or keyboard-navigation speedups from your CommandBar Kit case study.',
      ],
      potentialConcern:
        'Timezone overlap: Listing notes US / EU overlap; your profile lists San Francisco (PST). Clarify morning availability.',
    },
  },
};

export function getJobDetail(id: string): JobDetailData | undefined {
  return JOB_DETAILS[id];
}
