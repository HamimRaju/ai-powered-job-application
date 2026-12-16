# CareerPilot AI

A private, single-user, AI-powered job application management platform. CareerPilot AI helps one job seeker manage saved jobs, applications, recruiters, communications, documents, AI-assisted application materials, follow-ups, and dashboard analytics — with strict evidence grounding for AI and explicit human approval before any email is sent.

> This is a personal productivity tool, **not** a public SaaS. There is no multi-tenancy. All data access is scoped to the single authenticated account.

## Main features

- **Personal profile & Master CV** — structured profile plus versioned PDF/DOCX uploads in GridFS.
- **Job management** — manual job entry, normalized-URL duplicate detection, search/filter/sort, cursor pagination.
- **Application tracker** — approved lifecycle with append-only status history, one active application per job, optimistic concurrency.
- **Recruiter management** — email normalization, hard/soft duplicate protection, verification states, application linking.
- **Document library** — validated PDF/DOCX uploads, version chains, application linking, immutable submitted snapshots.
- **AI engine (free Groq tier)** — consent-gated, evidence-grounded job analysis and Application Studio generation (tailored CV, cover letter, application email, recruiter/LinkedIn messages, CV-section improvements) with usage/quota tracking and no paid fallback.
- **GitHub integration** — OAuth (zero scope by default, explicit `repo` opt-in), encrypted tokens, manual sync, repository selection as evidence.
- **Gmail integration** — `gmail.readonly` OAuth, encrypted tokens with refresh, 15-day initial sync, History API incremental sync with cursor safety and bounded resync, deterministic communication matching with a manual review queue.
- **Follow-ups & email delivery** — Bangladesh business-day scheduling (Sun–Thu; 5 BD then 7 BD, max 2), eligibility/suppression engine, AI/manual drafts, exact-version approval, duplicate-safe claimed sends, uncertain-outcome reconciliation against Gmail Sent mail. **No email ever sends automatically.**
- **Scheduled sync endpoint** — Bearer-secret internal endpoint for an external free scheduler (documented cron-job.org pattern; 30-second timeout caveat).
- **Dashboard & analytics** — current-state pipeline metrics, period submissions/outcomes, null-safe conversion rates, Dhaka-bucketed series, follow-up attention summary, and a derived recent-activity feed.

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 App Router (client workspace) |
| UI | React 19, TypeScript strict, Tailwind CSS 4, Stitch design tokens |
| Server package | Internal TypeScript workspace (`@careerpilot/server`), `server-only` entry point |
| Database | MongoDB Atlas via native driver + GridFS (`careerpilotFiles`) |
| Auth | Better Auth (email/password, self-service sign-up enabled per D-31) |
| Validation | Zod at every boundary |
| AI | Groq free plan (`openai/gpt-oss-120b`), strict JSON-schema structured outputs |
| Integrations | GitHub OAuth API, Gmail API |
| Scheduler | External free scheduler over `POST /api/v1/internal/scheduled/gmail-sync` |
| Deployment target | Vercel Hobby + Atlas Free (see `docs/DEPLOYMENT.md`) |

Architecture: modular monolith. There is no separate backend service, no Redis/queues, and no paid infrastructure.

## Project structure

```
<repo root>/                          # contains only the two folders below — no root files
  ai-powered-job-application-client/  # @careerpilot/client — Next.js app (Vercel root directory)
    README.md, AGENTS.md, docs/, .gitignore, .env.example
    package.json + package-lock.json  # standalone install; scripts orchestrate the server folder
    src/app/                          # pages, layouts, Route Handlers (/api/v1/...)
    src/components/                   # screens and UI components
    src/lib/                          # client data layers, auth DAL, formatting
    src/proxy.ts                      # Next 16 proxy auth gate
  ai-powered-job-application-server/  # @careerpilot/server — internal server-only package
    package.json + package-lock.json  # standalone install (own lint/typecheck/test tooling)
    src/contracts/                    # shared Zod contracts + DTOs (browser-safe)
    src/modules/                      # profile, jobs, applications, recruiters,
                                      # documents, artifacts, ai, integrations,
                                      # communications, followups, dashboard
    src/db/ src/auth/ src/env/        # Mongo client, Better Auth config, env schema
    tests/                            # node:test suites with mocked externals
```

## Local setup

Requirements: Node.js 20+ and npm.

```bash
cd ai-powered-job-application-client
npm install
cp .env.example .env.local
# Fill in real values in .env.local only.
# Once, also install the server folder standalone (for its tests/lint):
#   (cd ../ai-powered-job-application-server && npm install)
npm run dev
```

Open `http://localhost:3000`, create your account on `/signup`, and sign in.

### Environment variables

Copy names from `.env.example` in this folder (never commit `.env.local`). Required foundation variables:

- `BETTER_AUTH_SECRET` (32+ chars)
- `BETTER_AUTH_URL`
- `MONGODB_URI`
- `MONGODB_DB_NAME`
- `NEXT_PUBLIC_APP_URL` (the only public variable)

Optional by feature:

- `APP_ENCRYPTION_KEY` — required for GitHub/Gmail token encryption at rest
- `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`
- `GMAIL_OAUTH_CLIENT_ID` / `GMAIL_OAUTH_CLIENT_SECRET`
- `AI_PROVIDER_NAME` / `AI_API_KEY` / `AI_MODEL`
- `SYNC_TOKEN` — scheduler endpoint secret (≥32 chars)

Secrets are server-only. Never use a `NEXT_PUBLIC_` prefix for them.

### Database setup

- Create a MongoDB Atlas cluster (Free tier) and a least-privilege DB user.
- Use a dedicated database per environment (`careerpilot_dev` locally).
- Network access: add your current IP / Vercel egress as required by Atlas.
- Collections and indexes are created lazily by repositories on first use; GridFS uses bucket `careerpilotFiles`.
- Backups on Atlas Free are manual exports (see `docs/DEPLOYMENT.md`).

### OAuth setup

**GitHub:** create an OAuth App with callback
`<APP_URL>/api/v1/integrations/github/callback`. Public sync needs no scope;
private repositories require the deliberate second `repo` consent in-app.

**Gmail:** create a Google Cloud **Web application** OAuth client, enable the
Gmail API, and register exact redirect URI(s)
`<APP_URL>/api/v1/integrations/gmail/callback`. Only `gmail.readonly` is
requested at connect; `gmail.send` is requested incrementally at first send.
Google classifies `gmail.readonly` as restricted: production verification
(and possibly a security assessment) may be required — see
`docs/INTEGRATIONS.md` §3.2 and `docs/DECISIONS.md` D-27. Testing-mode
refresh tokens expire after 7 days and require reconnect.

> **“Error 403: access_denied — has not completed the Google verification
> process / app is currently being tested” when clicking Connect Gmail?**
> This is Google-side, not an app bug (it happens on Google's page, before
> any redirect back). A new OAuth consent screen starts in **Testing**
> publishing status, and in Testing mode **only accounts listed as test
> users can authorize**. Fix (takes effect immediately, no redeploy):
>
> 1. Open [Google Auth Platform → Audience](https://console.cloud.google.com/auth/audience)
>    in the **same Google Cloud project** as the OAuth client whose ID is in
>    `GMAIL_OAUTH_CLIENT_ID` on Vercel.
> 2. Under **Test users**, click **Add users** and add the exact Google
>    account you pick on the consent screen (this app is single-user, so
>    just your own account). Save.
> 3. Retry **Connect Gmail** and pick that same account.
>
> While the app stays in Testing, that account's authorization and refresh
> token expire **7 days** after consent, so scheduled sync stops weekly
> until you reconnect — expected, and surfaced as “Reconnect required”.
> To remove the 7-day expiry permanently, publish the app from the same
> Audience page (**Publish app**); because `gmail.readonly` is a restricted
> scope, Google then requires verification (and potentially a security
> assessment) before the “unverified app” warning disappears — see D-27.

**AI:** set `AI_PROVIDER_NAME=groq` and a free-plan `AI_API_KEY` server-side.
AI stays disabled (without breaking anything else) until configured, and the
first AI action requires the in-app consent gate. There is no paid fallback.

**Scheduler:** create a free cron-job.org job every 15 minutes:
`POST https://<your-domain>/api/v1/internal/scheduled/gmail-sync` with header
`Authorization: Bearer <SYNC_TOKEN>`. Note the 30-second execution timeout and
fair-use/no-SLA terms (`docs/INTEGRATIONS.md` §8, D-38).

## Development commands

Run from the client folder (`ai-powered-job-application-client/`). Lint/typecheck/test delegate to the sibling server folder:

```bash
npm run dev        # Next.js dev server
npm run lint       # ESLint, client + server folders
npm run typecheck  # tsc --noEmit, client + server folders
npm test           # server node:test suite (306 tests)
npm run build      # production Next.js build
npm run start      # production server (after build)
```

Server-only variants run inside `ai-powered-job-application-server/`, e.g. `npm run typecheck && npm test`.

## Testing

- Tests live in `ai-powered-job-application-server/tests/` and run with `node:test` via `tsx`.
- External APIs (GitHub, Gmail, Groq/OpenAI-compatible provider, scheduler) are always mocked; routine tests never require real accounts or paid services.
- Current suite: **306 passing tests** (see `docs/IMPLEMENTATION_STATUS.md` for the breakdown).
- Unauthenticated production smoke tests verify the 401 envelope on every route group.

## Production deployment

Target: **Vercel Hobby** + **MongoDB Atlas Free**. (Note: because the repo root intentionally contains only the two folders, GitHub's landing page will not render this README — open `ai-powered-job-application-client/README.md` in the repo.)

1. Import the repository in Vercel and set **Root Directory = `ai-powered-job-application-client`**.
2. Build command: `npm run build`; install command: `npm install` (the client install alone is sufficient — it installs the sibling server package via its `file:` dependency; verified by a production build with no server `node_modules` present).
3. Set all production environment variables in Vercel (Production + Preview scoped separately).
4. Register production OAuth callbacks (GitHub + Gmail) with the exact production origin.
5. Allowlist Vercel egress in Atlas network access (or the documented temporary-access approach in `docs/DEPLOYMENT.md`).
6. Create the external scheduler job (cron-job.org pattern above).
7. Deploy, then run the smoke checklist in `docs/PROJECT_HANDOVER.md`.

Deployment has **not** been executed from this workspace (no Vercel/Atlas/Google/GitHub credentials are available here). See `docs/PROJECT_HANDOVER.md` for the verified status, blockers, and manual steps.

## Documentation map

- `docs/IMPLEMENTATION_STATUS.md` — what is actually implemented and verified
- `docs/PROJECT_HANDOVER.md` — final handover, deployment, and operations
- `docs/ARCHITECTURE.md` — system design
- `docs/DATABASE_SCHEMA.md` — collections, indexes, integrity rules
- `docs/INTEGRATIONS.md` — Gmail/GitHub/AI/scheduler details
- `docs/SECURITY.md` — security model and controls
- `docs/DEPLOYMENT.md` — environment and deployment guidance
- `docs/DATA_LIFECYCLE.md` — workflows W1–W10
- `docs/DECISIONS.md` — decision register (D-01…D-40)
- `docs/PROJECT_OVERVIEW.md` — product requirements

## Known limitations (summary)

- Live GitHub/Gmail/Groq/scheduler round-trips have never been executed (mocked tests only).
- Google restricted-scope verification posture (D-27) remains a deployment decision.
- Master CV text is not extracted for AI (presence flag only; D-16 pending).
- Selected GitHub repositories are not yet consumed by AI packs.
- Follow-up emails are plain text, unthreaded, and attachment-free.
- No retention pruning, webhook/push sync, or scheduled follow-up sending exists — sending is always manual after approval.
- See `docs/IMPLEMENTATION_STATUS.md` §17 for the authoritative limitation list.
