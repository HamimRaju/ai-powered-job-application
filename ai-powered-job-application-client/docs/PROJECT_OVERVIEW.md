# CareerPilot AI — Project Overview

> Product-facing knowledge base. Technical design lives in [ARCHITECTURE.md](./ARCHITECTURE.md); approved decisions in [DECISIONS.md](./DECISIONS.md).

## 1. Project identity

| | |
|---|---|
| Repository | `ai-powered-job-application` (git repo root: `ai-powered-job-application-client/`) |
| Product name | CareerPilot AI |
| Product type | Private, single-user, AI-powered job application management platform |
| Target user | The owner only — one configured administrator account |
| Hosting goal | Zero financial investment (free tiers and open-source only) |

CareerPilot AI is a personal productivity application, **not** a public SaaS platform. There is no multi-tenancy; self-service email/password sign-up exists only for owner account provisioning (D-31, 2026-12-12 — amends the original "no public signup" scope).

## 2. Product purpose

A personal AI-powered job application assistant that manages the owner's entire job search process:

- Maintain a professional profile and master CV.
- Discover and manually save job opportunities.
- Analyze job descriptions against actual qualifications.
- Generate job-specific CVs, cover letters, application emails, recruiter introductions and LinkedIn messages.
- Manage recruiters and professional outreach.
- Track submitted applications.
- Synchronize relevant Gmail conversations and monitor responses.
- Prepare intelligent follow-up reminders and emails (always user-approved).
- Track overall job-search progress.

## 3. Product principles

1. The user remains in control of every important action.
2. AI assists; it never acts independently.
3. No application or follow-up email is ever sent without explicit user approval.
4. AI must never invent qualifications, skills, experience, projects, education or achievements.
5. Generated content is based only on verified profile, master CV and selected GitHub project data.
6. Personal information and integration credentials are protected.
7. The application stays usable when AI services are unavailable.
8. Prefer free and open-source services wherever practical.
9. Avoid unnecessary infrastructure, complexity and paid services.
10. Previously approved architecture and requirements are preserved unless explicitly changed by the user.

## 4. Core features (Release 1)

### A. Personal profile & master CV
Structured profile: personal information, professional summary, education, work experience, technical skills, projects, certifications, achievements. One master CV; AI-generated CV versions are tailored per job and may only use verified profile information.

### B. Job management
Manual entry of job opportunities (title, company, location, employment type, work mode, salary range, URL, deadline, description). **No automated job-URL extraction in Release 1** — the user types or pastes the description.

### C. AI job analysis
Compares a job description against the real profile: overall match, required-skill matches, missing skills, experience relevance, relevant projects, CV improvement suggestions, qualification gaps. Every recommendation must be evidence-based; never suggest presenting nonexistent experience as real.

### D. AI application studio
Generates tailored CV, cover letter, application email, recruiter introduction and LinkedIn message. The user edits, reviews, saves and approves everything. PDF and DOCX output. Version history; approved/submitted documents become immutable snapshots.

### E. GitHub integration
GitHub OAuth → GitHub API → user selects relevant repositories → selected repos become supporting evidence for technical projects. Private repositories are never exposed without permission and consent.

### F. Gmail integration
Gmail OAuth + Gmail API. Initial sync: last 15 days via message listing/search. Incremental sync: Gmail History API with a saved cursor, targeted every 15 minutes. Stores message/thread IDs, prevents duplicate processing, tracks sync cursor and last successful sync, retries failures, and performs controlled resynchronization when history IDs expire. Gmail is authoritative for original messages; only necessary metadata and minimal content are stored; attachments are not downloaded by default.

### G. Recruiter intelligence
Recruiter records: full name, designation, company, verified work email, LinkedIn URL, contact source, related jobs/applications, communication history, notes, last contacted date. One recruiter can relate to multiple applications. Identities and contact details are never fabricated. Outreach drafts are generated from verified context with duplicate-outreach warnings. LinkedIn messages are for manual use only — no messaging automation.

### H. Application tracker
Lifecycle: `Saved → Preparing → Ready for Review → Applied → Assessment → Interview → Offer`, plus `Rejected` and `Withdrawn`. Tracks associated job, recruiter, submission date, submitted document versions, current status, status history, last communication, next follow-up date, notes. Release 1 allows **one active application per job**.

### I. Smart follow-up
See §7 for the exact rules. Follow-ups are suggested, never sent automatically; Gmail history is checked first and generic suggestions are suppressed when the recruiter replied, the application was rejected, or an interview is scheduled. Every follow-up email requires explicit review and approval.

### J. Dashboard & analytics
Total saved jobs, submitted applications, interviews, offers, pipeline, upcoming follow-ups, pending reviews, deadlines, recent activity, integration status. Analytics stay simple and useful — no meaningless charts.

## 5. User workflows

1. **Profile setup:** enter profile → upload/author master CV → (optional) connect GitHub → select supporting repositories.
2. **Job capture:** find a job externally → manually add it (paste description) → run AI analysis → review evidence-based match/gaps.
3. **Application preparation:** create application → generate tailored CV/cover letter/email in the studio → edit and approve → export PDF/DOCX → mark as applied.
4. **Communication sync:** connect Gmail → initial 15-day sync → background incremental sync every 15 minutes → messages matched to applications/recruiters; ambiguous matches go to manual review.
5. **Follow-up:** tracker computes next follow-up date per business-day rules → Gmail history checked → suggestion suppressed or shown → user reviews, edits and explicitly approves the email before sending.
6. **Review:** dashboard shows pipeline, deadlines, pending reviews and integration status.

## 6. Release 1 scope

**In scope:** all features A–J above; single admin account; manual job entry; Gmail + GitHub OAuth; AI provider abstraction on free tiers; PDF/DOCX generation; in-app reminders; Vercel Hobby deployment.

**Out of scope:** multi-tenancy (self-service sign-up added by D-31); automated job-URL scraping/extraction; LinkedIn messaging automation; paid AI/scheduler/storage/conversion services; automatic email sending of any kind; public holiday calendar for follow-ups; email attachment storage.

## 7. Functional requirements — confirmed rules

- **Follow-up timing:** first follow-up after **5 Bangladesh business days**; second follow-up **7 business days after the first**; maximum **two** follow-ups. Working days: **Sunday–Thursday**; **Friday and Saturday are non-working**. Public holidays are not included. Before suggesting, check Gmail history; suppress if recruiter replied, application rejected, or interview scheduled. Never send automatically.
- **Gmail matching priority:** 1) exact recruiter email match → 2) known Gmail thread ID → 3) confirmed application relationship → 4) company/title/subject context → 5) AI-assisted suggestion only. Ambiguous matches require manual review.
- **Gmail sync:** initial window = last 15 days; target frequency = every 15 minutes; incremental via History API; unique Gmail message IDs per integration; dedupe; cursor + last-success tracking; retry; controlled resync on expired history IDs.
- **Documents:** submitted/approved documents are immutable snapshots; applications reference exact document versions.
- **Email safety:** duplicate sends must be impossible; every send is explicit and user-approved.
- **AI grounding:** recommendations and generated content must be evidence-based and traceable to verified data.

## 8. Non-functional requirements

- **Security:** secrets never reach the client; OAuth tokens encrypted at rest; all user data scoped to the authenticated user; external input validated with Zod.
- **Resilience:** full non-AI functionality when AI quota is exhausted or a provider is unavailable; failed syncs retried; no dependency on the owner's computer being powered on for cloud AI features.
- **Usability:** loading, empty, success and error states everywhere; no duplicate API requests or unnecessary queries; accessible and responsive.
- **Cost:** zero spend — no silently upgraded paid tiers.
- **Quality:** strict TypeScript; lint + type checks after every change; tests when introduced (none exist yet).

## 9. Zero-investment constraints

Confirmed free-tier posture: Vercel Hobby hosting · MongoDB Atlas Free · MongoDB GridFS file storage · free-tier cloud AI providers · no paid AI API · no automatic paid fallback · no mandatory paid scheduler · no paid document conversion · no paid external storage.

Known consequence: free AI tiers have quotas, rate limits, temporary outages and changing policies — AI features may become temporarily unavailable while everything else keeps working.

**Deployment constraint:** Vercel Hobby Cron does **not** satisfy the 15-minute Gmail sync requirement; an external free scheduler (or another approved free solution) is required, and its free-tier limits must be validated before implementation.

## 10. UI/UX direction

Completed in Google Stitch (design phase done). Target feel: premium, modern, professional, minimal, human-designed, information-focused, responsive, accessible, consistent. References: Linear (precision), Notion (clarity), Raycast (refined productivity) — references, not templates.

Visual requirements: refined light theme primary, compatible dark theme, warm neutral backgrounds, deep charcoal typography, muted indigo/deep blue accent, subtle borders, purposeful whitespace, restrained shadows, consistent spacing, Lucide icons, subtle purposeful animations.

Avoid: excessive gradients, neon, glassmorphism, decorative illustrations, excessive rounded cards, unnecessary charts, generic AI dashboard templates, overly colorful interfaces.

Stitch screens completed: (1) design system, (2) application shell, (3) dashboard, (4) job management + AI analysis, (5) AI application studio, (6) recruiter intelligence + communications, (7) application tracker + smart follow-up, (8) documents/profile/integrations/settings, (9) final visual refinement and quality audit. Approved Stitch designs are the visual source of truth when provided; do not redesign approved screens.

## 11. Implementation status

This document describes **requirements**, not code. As of the latest inspection, only the static UI shell is implemented — see "Current implementation state" in [ARCHITECTURE.md](./ARCHITECTURE.md) for the verified list and known discrepancies.
