# CareerPilot AI — Final Project Handover

> **Status date:** 2026-12-12 · **Steps:** 15–25 implemented and locally verified; Step 26 (this audit) completed with deployment **prepared but not executed** (no Vercel/Atlas/Google/GitHub/scheduler credentials exist in the delivery environment). No production URL exists yet — none is invented here.

## 1. Project overview

CareerPilot AI is a private, single-user job-application management platform: profile/Master CV, jobs, application tracker, recruiters, documents, consent-gated AI generation (Groq free tier), GitHub evidence sync, Gmail communication sync, Bangladesh-cadence follow-ups with explicit-approval email delivery, scheduled Gmail sync, and dashboard analytics. It is a personal tool, not SaaS/multi-tenant.

Final verification on 2026-12-12:

| Check | Result |
|---|---|
| `npm run lint` | PASS (0 errors, 0 warnings) |
| `npm run typecheck` | PASS (client + server) |
| `npm test` | PASS — 306/306 |
| `npm run build` | PASS (all routes register dynamic) |
| `npm audit --omit=dev` | PASS — 0 vulnerabilities |
| Production smoke (local `next start`, unauthenticated) | PASS — 401 envelope on every route group incl. scheduler rejection; pages redirect to login |
| Live MongoDB round-trips | NOT TESTED (Atlas hostname unresolvable in sandbox) |
| Live GitHub/Gmail/Groq/scheduler round-trips | NOT TESTED (no credentials/accounts) |
| Visual/responsive browser QA | NOT TESTED (no browser run; layout is code-reviewed Stitch CSS only) |
| Vercel deployment | BLOCKED — no Vercel project/credentials in environment |

## 2. Architecture summary

- **Modular monolith**, two standalone folders (no workspace root; repo root contains only these folders):
  - `ai-powered-job-application-client/` — Next.js 16 App Router UI + `/api/v1` Route Handlers (thin: session → service → envelope).
  - `ai-powered-job-application-server/` — internal `server-only` TypeScript package: Zod contracts, repositories (native MongoDB driver), domain services, integrations (GitHub/Gmail/Groq/scheduler), security utilities.
- All DB/OAuth/Gmail/GitHub/AI calls are server-side; every user-owned query is `userId`-scoped from the verified session; identical 404s for missing/foreign records.
- Security headers: `poweredByHeader: false`, nosniff, frame deny, referrer and permissions policies (`next.config.ts`). CSP nonce tuning remains pending (SECURITY §6.5).
- Proxy (`src/proxy.ts`) is only a redirect gate; authoritative session checks run in every handler/layout.

## 3. Feature inventory

| Area | Status | Notes |
|---|---|---|
| Auth (Better Auth, sign-up enabled D-31) | Implemented | Live login NOT TESTED (no DB in sandbox) |
| Profile + Master CV (GridFS) | Implemented | Snapshot protection tested |
| Jobs | Implemented | Duplicate/CAS/pagination tested |
| Applications/tracker | Implemented | Lifecycle CAS + history tested |
| Recruiters | Implemented | Duplicates/verification/link tested |
| Documents | Implemented | Signature/MIME/OOXML validation tested |
| AI engine + Studio | Implemented (mocked) | Groq free plan only; consent v2; no live call |
| GitHub OAuth/sync/selection | Implemented (mocked) | D-24 two-consent model; no live OAuth |
| Gmail OAuth/sync/matching | Implemented (mocked) | Readonly connect; deterministic matching; no live Google call |
| Follow-ups + email delivery | Implemented (mocked) | Exact-version approval; claimed sends; reconciliation; never automatic |
| Scheduled Gmail sync | Implemented (owner setup pending) | Bearer `SYNC_TOKEN` endpoint; cron-job.org pattern documented |
| Dashboard/analytics | Implemented (fake-repo verified) | D-40 definitions; live aggregates NOT TESTED |
| Recruiter outreach composer | Demo only | Pre-existing static screen; follow-up composer is the live send path |

## 4. Database collections

MongoDB Atlas (Free tier target), database per environment. Collections (lazy indexes on first use):

`profiles`, `jobs`, `applications`, `recruiters`, `documents` (+ GridFS `careerpilotFiles`), `applicationArtifacts`, `communications`, `emailSendAttempts`, `integrations`, `githubRepositories`, `emailSyncStates`, `syncRuns`, `reminders`, `aiGenerations`, plus Better Auth’s own collections. `activityLogs` is schema-approved but **not written** by any module (dashboard activity is derived, D-40).

Key integrity anchors:

- Unique `(userId, normalized job URL)`, `(userId, activeJobKey)` partial, `(userId, emailNormalized)` partial, `(userId, applicationId, type)`, `(integrationId, gmailMessageId)`, `(userId, provider)`, `(userId, applicationId, followupSequence)`, unique `sendKey`.
- Submitted documents/versions are immutable (D-12); replacements append new rows/files.
- Dashboard adds partial index `idx_app_user_submitted` (§5.3).

## 5. API overview

Base: `/api/v1`, envelope `{ data }` / `{ error: { code, message, details? } }`. Auth before validation everywhere (except Gmail/GitHub callbacks, which validate state/session, and the scheduler endpoint, which uses its bearer secret).

Route groups: `profile*`, `jobs*`, `applications*`, `recruiters*`, `documents*`, `ai/*` (job-analysis, generate, artifacts, usage, consent), `integrations/github/*`, `integrations/gmail/*`, `communications/*`, `follow-ups/*`, `applications/:id/follow-ups`, `reminders/*`, `email-send-attempts/*`, `internal/scheduled/gmail-sync`, `dashboard/overview`, `dashboard/recent-activity`, `analytics/applications`, `analytics/job-search`. Full table: `IMPLEMENTATION_STATUS.md` §14.

## 6. Integrations

- **GitHub:** OAuth App, PKCE, zero scope at connect + explicit `repo` opt-in (D-24), AES-256-GCM tokens (D-17), manual sync only, selected-only evidence boundary, disconnect keeps cache, different-account clears cache.
- **Gmail:** Web-application OAuth, `gmail.readonly` at connect (restricted scope), offline access, signed one-time state (no PKCE for Google’s confidential flow), `getProfile` identity revalidation, 15-day initial + History incremental sync with lock/cursor safety and bounded resync, deterministic matching with manual review, D-37 disconnect lifecycle. Incremental `gmail.send` only at first approved send.
- **AI:** Groq free plan (`openai/gpt-oss-120b` default), structured outputs, registry-centralized limits (verified 2026-12-12: 30 RPM / 1,000 RPD / 8,000 TPM / 200,000 TPD for the pinned model — confirm org limits at deployment), consent gate (v2 incl. capped Gmail snippet lines for follow-ups), metadata-only usage logging, no paid fallback, AI optional.
- **Scheduler:** `POST /api/v1/internal/scheduled/gmail-sync`, Bearer `SYNC_TOKEN` (timing-safe, fail-closed). Documented free setup: cron-job.org every 15 minutes (custom header POST; 30 s timeout, fair-use, no SLA — D-38).

## 7. Security model

- Server-only secrets; env access centralized in `env/server.ts`; only `NEXT_PUBLIC_APP_URL` is public.
- Tokens encrypted at rest (AES-256-GCM `v1:` envelopes); AI/scheduler secrets env-only, never stored in Mongo.
- Zod at every boundary; strict objects; ownership-scoped queries; identical 404s.
- File uploads: size + extension + declared MIME + magic bytes + OOXML structure; canonical MIME stored; GridFS keys server-generated; downloads ownership-checked with `nosniff`/`private, no-store`.
- Untrusted content (job posts, Gmail, GitHub metadata) is delimited in prompts, never executed; AI output is strict-Zod-validated and invalid output is never persisted.
- Email: exact-version approval, atomic send claim, duplicate prevention, `unknown` reconciliation, never automatic (D-11/D-39).
- Scheduler endpoint: sync-only authority, lock/idempotency safety.
- Production smoke tests verify unauthenticated rejection across all route groups.
- `npm audit --omit=dev`: **0 vulnerabilities** (2026-12-12).

## 8. AI provider configuration

- Provider: Groq free plan via OpenAI-compatible structured outputs (`response_format.json_schema`, strict).
- Env: `AI_PROVIDER_NAME=groq`, `AI_API_KEY`, optional `AI_MODEL`.
- Limits are registry data with a verification date — **re-verify before relying on them**; Groq remains authoritative and local gates are best-effort.
- Consent: one-time versioned gate (`2026-12-12-followup-v2`), revocable in Settings; prompts exclude email/phone/links and (except capped follow-up prior-thread lines) all Gmail/GitHub content.
- Failure posture: normalized errors, bounded retries, quota states never break non-AI features.

## 9. Scheduler configuration

1. Generate `SYNC_TOKEN` (≥32 random chars).
2. Set it in the server environment only.
3. Create a free cron-job.org account/job:
   - Every 15 minutes
   - `POST https://<your-domain>/api/v1/internal/scheduled/gmail-sync`
   - Header `Authorization: Bearer <SYNC_TOKEN>`
4. Confirm a tick produces per-account `syncRuns` rows and advances cursors.
5. Keep manual Sync buttons as fallback (always available).

Limitations: 30-second execution timeout (long initial syncs resume next tick), fair-use/no job guarantee, auto-disable after >25 consecutive failures, no punctuality SLA. No paid tier is required or adopted.

## 10. Deployment configuration

Target (prepared, **not executed** — no credentials in the delivery environment):

- **Vercel Hobby**, project **Root Directory = `ai-powered-job-application-client`**:
  - Install: `npm install` (client install alone suffices — server comes in via its `file:` dependency; verified by a build with no server `node_modules`)
  - Build: `npm run build`
  - No `vercel.json` required; `next.config.ts` pins `turbopack.root` to the parent folder and `transpilePackages: ["@careerpilot/server"]` handles the sibling server package.
- **MongoDB Atlas Free**, separate `careerpilot_prod` database/user, network access for Vercel egress.
- **Environment variables (names only):** `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `MONGODB_URI`, `MONGODB_DB_NAME`, `NEXT_PUBLIC_APP_URL`, `APP_ENCRYPTION_KEY`, `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`, `AI_PROVIDER_NAME`, `AI_API_KEY`, `AI_MODEL`, `SYNC_TOKEN`, plus platform-set `NODE_ENV`/`LOG_LEVEL`.
- **OAuth callbacks (exact, no wildcards):**
  - GitHub: `https://<domain>/api/v1/integrations/github/callback`
  - Gmail: `https://<domain>/api/v1/integrations/gmail/callback`
- `.env*` is gitignored via the repo-root `.gitignore` (added in Step 26 audit — verify it is present before any `git init`).

## 11. Known limitations

See `IMPLEMENTATION_STATUS.md` §17 for the authoritative list. Headlines:

- No live verification of: authenticated DB flows, GitHub/Gmail OAuth round-trips, Groq calls, Gmail sends, scheduler ticks, dashboard aggregates against Mongo.
- Google restricted-scope verification posture (D-27) is a deployment decision; Testing-mode refresh tokens expire in 7 days.
- Master CV text extraction (D-16) pending — AI grounding is structured-profile-only (+ presence flag).
- Selected GitHub repos are not yet consumed by AI packs; Gmail content in AI is limited to capped follow-up context.
- `versions[].generation` is left unset by generation flows (provenance lives in `aiGenerations`).
- Approval/submission transitions beyond follow-up send snapshots are not implemented; no `activityLogs` writes.
- Recruiter outreach composer remains a static demo.
- No retention pruning, push/webhook sync, or scheduled sending (by design).

## 12. Maintenance instructions

- **Dependency updates:** patch/minor freely with full gates (`lint`, `typecheck`, `test`, `build`); major Next/React/Mongo/Better Auth upgrades are deliberate, one at a time, with smoke tests. Re-run `npm audit` after dependency changes.
- **Provider/model changes:** edit only `src/modules/ai/provider-config.ts` (registry) and re-verify official limits/privacy docs with a new verification date; bump `AI_CONSENT_VERSION` if disclosure changes.
- **Scheduler:** rotate `SYNC_TOKEN` in env + scheduler config together; watch `syncRuns` for repeated failures (cron-job.org auto-disables after >25).
- **Token encryption:** key rotation requires the pending re-encryption pass (D-17 consequence) — do not rotate `APP_ENCRYPTION_KEY` without it, or stored tokens become undecryptable (fail-closed to reauth).
- **Data safety:** never delete/rewrite submitted snapshots, artifact versions, send attempts, or sync runs; back up Atlas data manually on a cadence (Free tier has no point-in-time backups).
- **Releases:** run the full gate from `ai-powered-job-application-client/`, deploy to a Vercel preview first, smoke-test auth + one CRUD flow + scheduler rejection, then promote.
