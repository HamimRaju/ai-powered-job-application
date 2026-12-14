# CareerPilot AI — Project Agent Instructions

**Read this file first in every session.** It is the entry point to the project knowledge base. Do not re-ask the user for product or architecture context that is already documented here.

> ⚠️ The three `nextjs-agent-*` blocks at the bottom are auto-managed by `next dev`. Keep them in the file; removing them only creates uncommitted churn.

## 1. Project identity

- **Product:** CareerPilot AI — private, single-user, AI-powered job application management platform. Personal productivity tool, **not** a public SaaS. One configured admin account; no signup/multi-tenancy.
- **Repo layout:** the git repo container holds only two folders and no root files: `ai-powered-job-application-client/` (Next.js app + Route Handlers, and — since the post-Step-26 restructure — also `README.md`, this `AGENTS.md`, `docs/`, `.gitignore`, `.env.example`) and sibling `ai-powered-job-application-server/` (internal server-only package: MongoDB, auth config, repositories, services, GridFS). There is no npm-workspaces root `package.json`; the client depends on the server via `file:../ai-powered-job-application-server`, and each folder installs standalone (`npm install` inside each).
- **Status:** Step 15 foundation + Step 16 profile/master CV + Step 17 job management + Step 18 application management/tracker + Step 19 recruiter management + Step 20 document management + Step 21 AI engine/job analysis + Step 22 GitHub OAuth/repository integration + Step 23 Gmail OAuth/communication sync + Step 24 follow-up automation/email delivery/scheduled sync + Step 25 dashboard/basic analytics implemented. Everything else under `docs/` remains *planned* unless `docs/IMPLEMENTATION_STATUS.md` marks it implemented.

## 2. Knowledge base (read in this order)

1. `docs/PROJECT_OVERVIEW.md` — purpose, scope, requirements, product principles, zero-investment constraints.
2. `docs/ARCHITECTURE.md` — stack, modules, data model, integrations, security, deployment, current implementation state.
3. `docs/DECISIONS.md` — approved decision register. Record changes there instead of silently overriding decisions.
4. The relevant source files: UI under `ai-powered-job-application-client/src/`, backend under `ai-powered-job-application-server/src/`.

## 3. Core rules

**Scope & process**
- Documentation/design tasks never modify application code. Features are built only with explicit user authorization.
- Before changing code: read this file + relevant docs, inspect the existing implementation, identify affected modules and side effects, check whether the feature already exists.
- Keep changes scoped to the requested feature; preserve existing functionality.

**Security (non-negotiable)**
- All DB access, OAuth flows, Gmail/GitHub API calls and AI calls happen server-side. Never expose MongoDB credentials, OAuth tokens or API keys to the client.
- Every user-owned query is scoped to the authenticated user.
- Validate all external input with Zod (once introduced). OAuth integration tokens are encrypted at rest (D-17); AI provider keys are server-side env only and are not stored in MongoDB.

**AI & product invariants**
- AI never invents qualifications, experience, projects, education or achievements. Generated content derives only from verified profile / master CV / selected GitHub project data.
- No application or follow-up email is ever sent without explicit user approval. LinkedIn messages are generated for manual use only.
- AI must be optional: all non-AI features keep working when AI quota or availability fails.
- Never silently upgrade any free-tier service to a paid tier.

**Approved stack (see DECISIONS.md)**
- Next.js 16 App Router · React 19 · TypeScript strict · Tailwind CSS 4 · MongoDB Atlas (native driver + GridFS) · Better Auth · Zod · Gmail API · GitHub API · Vercel Hobby · external free scheduler · open-source PDF/DOCX libraries.
- Modular monolith: no separate Express backend, no microservices/Redis/Kafka/paid queues without explicit approval. Any deviation is logged in `docs/DECISIONS.md`.

## 4. UI/UX rules

- Google Stitch designs are the visual source of truth. Do not invent a new UI direction or casually redesign approved screens.
- Refined light theme (primary) + compatible dark theme; warm neutrals, deep charcoal text, muted indigo accent, subtle borders, restrained shadows, purposeful whitespace, subtle animation, Lucide-style icons.
- Avoid: gradients, neon, glassmorphism, decorative illustrations, excessive rounded cards, unnecessary charts, generic AI-dashboard styling.
- Design tokens (colors, typography, spacing, radii, motion) live in `ai-powered-job-application-client/src/app/globals.css` — reuse them; do not hardcode new values.
- Icons: `ai-powered-job-application-client/src/components/icons.tsx` (custom SVG shell set) plus `lucide-react`; shadcn-style primitives live in `ai-powered-job-application-client/src/components/ui/` (D-15 resolved for the foundation).

## 5. Current implementation state (verified)

- **Layout/install:** no workspace root; each folder has its own `package.json`/`package-lock.json`. Client scripts (`dev|build|start|lint|typecheck|test`, run from the client folder) orchestrate the server folder via `npm --prefix ../ai-powered-job-application-server`.
- **Client** (`ai-powered-job-application-client/`): Next.js 16 App Router, React 19, Tailwind 4 Stitch tokens, authenticated shell + login + dashboard + profile + `/my-jobs` + `/applications` tracker/detail UI + `/my-jobs/[id]/studio` live Application Studio + `/recruiters` list/detail UI + `/documents` library UI + `/integrations` (live GitHub + Gmail sections) + `/communications` (live Gmail cache UI) + `/follow-ups` (live center/composer); Route Handlers `/api/auth/[...all]`, `/api/v1/profile*`, `/api/v1/jobs*`, `/api/v1/applications*` (incl. `:applicationId/follow-ups`), `/api/v1/recruiters*`, `/api/v1/documents*`, `/api/v1/integrations/github*` (status, connect, callback, sync, repositories, repositories/:repositoryId, disconnect), `/api/v1/integrations/gmail*` (status, connect, callback, sync, sync-status, disconnect), `/api/v1/communications*` (list, unmatched, detail, match, reject-match), `/api/v1/follow-ups*` (list, detail, generate, draft, approve, send, send-authorization), `/api/v1/reminders*`, `/api/v1/email-send-attempts*` (detail, reconcile), `/api/v1/internal/scheduled/gmail-sync` (Bearer `SYNC_TOKEN`, no session), `/api/v1/dashboard*` (overview, recent-activity), `/api/v1/analytics*` (applications, job-search), `/api/v1/ai*` (job-analysis, job-analysis/:analysisId/regenerate, generate/:kind, artifacts/artifacts/:artifactId/save, usage, consent).
- **Server** (`ai-powered-job-application-server/`): native MongoDB client, Better Auth config, Zod contracts, profile/job/application/recruiter/document/**integration**/**AI/artifact**/**communication** repositories + services, GridFS master-CV + document storage (bucket `careerpilotFiles`), GitHub OAuth module (`src/modules/integrations/`: PKCE + HMAC state cookie, AES-256-GCM token crypto, GitHub API client, sync/list/selection/evidence), Gmail module (`src/modules/integrations/gmail-api.ts` + `gmail.service.ts`, `src/modules/communications/`: readonly OAuth with signed state, encrypted tokens + refresh, locked initial/incremental/resync sync, deterministic matching, manual review queue; mocked tests only — no live Google call executed), follow-up module (`src/modules/followups/`: Asia/Dhaka business-day engine, eligibility/suppression, reminders, exact-version approval + claimed duplicate-safe sends + Sent reconciliation, Bearer-scheduler runner; mocked tests only — no live send/scheduler tick executed), dashboard module (`src/modules/dashboard/`: user-scoped Mongo aggregations, Dhaka range/series bucketing, current-state metrics + period rates, derived recent-activity feed; fake-repository tests only — no live DB verification), AI module (`src/modules/ai/`: central Groq free-plan registry, structured-output adapter, normalized errors, minimized prompts, quota/usage, consent/provider state, analysis persistence, orchestrating service; mocked-provider tests only — no live Groq call executed), `node:test` suite (306 passing tests — 84 Step 22 GitHub tests + 43 Step 21 AI tests + 45 Step 23 Gmail/communication tests + 31 Step 24 follow-up tests + 11 Step 25 dashboard tests + 92 Steps 16–20). Entry point guarded by `import "server-only"`.
- Pre-existing static demo screens (recruiter outreach) remain behind auth; job, application, recruiter, document, **GitHub integration**, **AI analysis/Studio artifacts**, **Gmail sync/communications** and **follow-up automation/email delivery** are live (`/my-jobs`, `/applications`, `/my-jobs/[id]/studio`, `/recruiters`, `/documents`, `/integrations`, `/communications`, `/follow-ups`), but general outreach sending UI and analytics are not implemented yet, and **no email ever sends without explicit approval + explicit send** (D-11). See `docs/IMPLEMENTATION_STATUS.md` for exact status and verification caveats — including that the **live GitHub OAuth round-trip, live Groq provider call, live Gmail OAuth/sync round-trip, live Gmail send, and live scheduler tick were never executed** (mocked-fetch/provider tests only) and authenticated DB round-trips remain unverified in this sandbox (including live dashboard aggregates).

## 6. After any change

From the client folder (`ai-powered-job-application-client/`) run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` (lint/typecheck/test delegate to the server folder). For server-only work: `cd ../ai-powered-job-application-server && npm run typecheck && npm test`. Review changed files and report honestly — never claim tests passed unless actually executed.

---

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->
