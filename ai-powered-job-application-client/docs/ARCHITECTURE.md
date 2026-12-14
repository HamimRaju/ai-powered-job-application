# CareerPilot AI — Architecture

> Technical knowledge base. Product requirements live in [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md); approved decisions in [DECISIONS.md](./DECISIONS.md). Items marked **PENDING** are not yet decided — do not treat them as requirements.

## 1. Architecture overview

**Style: modular monolith** — a single Next.js App Router application containing independent but connected domain modules. No separate Express backend, no microservices, no Redis/Kafka/paid queues (without explicit approval).

All database access and sensitive integration operations run server-side. Every user-owned query is scoped to the authenticated user.

```
Browser (React 19, Tailwind 4, static UI shell today)
   │  server components / route handlers
   ▼
Next.js 16 App Router  ── src/app/api/** (planned)
   ├── auth (Better Auth)            ├── AI provider layer (planned, free tier)
   ├── domain modules (planned)      ├── Gmail API client (planned)
   └── Zod validation                └── GitHub API client (planned)
   │
   ▼
MongoDB Atlas (native driver) ── collections + GridFS bucket `careerpilotFiles`
External free scheduler ──▶ 15-min Gmail sync endpoint (PENDING choice)
```

## 2. Technology stack

| Layer | Approved choice | Status in repo |
|---|---|---|
| Framework | Next.js 16 App Router | ✅ 16.5.0 |
| UI library | React 19 | ✅ 19.3.1 |
| Language | TypeScript, strict mode | ✅ strict: true |
| Styling | Tailwind CSS 4 | ✅ 4.3.3 (Turbopack loader) |
| Component kit | shadcn/ui | ✅ shadcn-style local primitives (`Button`, `Input`, `Label`, `Card`, `Textarea`) — D-15 resolved for foundation |
| Icons | Lucide icons | ✅ `lucide-react` + existing custom SVG shell set |
| Database | MongoDB Atlas + MongoDB Native Driver | ✅ installed in server workspace (live Atlas still to be provisioned) |
| Files | MongoDB GridFS (bucket `careerpilotFiles`) | ✅ implemented for master CV |
| Auth | Better Auth | ✅ configured in server workspace |
| Validation | Zod | ✅ contracts + boundary validation |
| Integrations | Gmail API, GitHub API, AI provider API | GitHub implemented (Step 22); Groq AI adapter implemented (Step 21); Gmail pending |
| Hosting | Vercel Hobby | ❌ not deployed |
| Scheduling | External free scheduler (15-min triggers) | ❌ PENDING choice (D-06) |
| Documents | Open-source PDF/DOCX libraries | ❌ PENDING choice (D-16) |
| Tests | `node:test` service/provider suites with injected fakes and mocked HTTP providers | ✅ implemented (D-18 strategy formally still open) |

Key config already present: `cacheComponents`, `partialPrefetching`, Tailwind Turbopack rule, `experimental.agentFeedback`, path alias `@/* → ./src/*`.

## 3. Workspace structure (implemented in Step 16)

Two-folder layout (each folder installs standalone with its own lockfile; the repo root contains no files):

```
<git root>/
  ai-powered-job-application-client/     # @careerpilot/client (+ README.md, AGENTS.md, docs/, .gitignore, .env.example)
    src/app/                             # pages, layouts, Route Handlers
    src/components/                      # shell, profile, ui primitives
    src/lib/                             # thin client DAL + API helpers
    proxy.ts, next.config.ts, tsconfig.json, .env.example, .env.local (gitignored)
  ai-powered-job-application-server/     # @careerpilot/server (internal, server-only)
    src/db/ src/auth/ src/env/ src/contracts/ src/storage/ src/modules/*
    scripts/bootstrap-admin.mjs, tests/
```

The server package is **not** a deployed HTTP service; it is a reusable internal library called by Next.js Route Handlers. Its public entry point carries `import "server-only"`, and Next transpiles it via `transpilePackages`. Domain modules stay decoupled: HTTP concerns in Route Handlers, Zod validation in contracts, business rules in services, MongoDB operations in repositories.

## 4. Domain module responsibilities (planned)

| # | Module | Responsibility |
|---|---|---|
| 1 | Authentication | Better Auth, single admin account, session handling |
| 2 | Personal Profile | Structured profile CRUD (summary, education, experience, skills, projects, certs, achievements) |
| 3 | Master CV | One master CV, versioned source for AI tailoring |
| 4 | Job Management | Manual job entry, job list/detail, deadlines |
| 5 | AI Job Analysis | Evidence-based job-vs-profile analysis — **implemented Step 21** |
| 6 | AI Application Studio | Generate/edit/version CV, cover letter, email, recruiter intro, LinkedIn message — **implemented Step 21** (approval/submission transitions remain later work) |
| 7 | Document Management | PDF/DOCX generation, GridFS storage, immutable submitted snapshots |
| 8 | GitHub Integration | OAuth, repo listing, user-selected repos as evidence — **implemented Step 22** |
| 9 | Gmail Integration | OAuth, 15-day initial + 15-min incremental sync, dedupe, cursor management |
| 10 | Recruiter Intelligence | Recruiter records, duplicate-outreach warnings, personalized drafts |
| 11 | Application Management | Lifecycle tracking, status history, one active application per job |
| 12 | Communications | Normalized message/communication records linked to applications/recruiters |
| 13 | Smart Follow-up | Business-day scheduling, Gmail-based suppression, approval-gated sending |
| 14 | Dashboard & Analytics | Pipeline, counts, deadlines, upcoming follow-ups, recent activity |
| 15 | Notifications & Reminders | In-app reminders/due dates (**delivery mechanism PENDING**, D-20) |
| 16 | Settings & Account | Account, appearance, integration management |

## 5. Database design (planned)

Application-owned collections. Better Auth manages its own separate collections — its adapter is **not yet installed**, so the actual auth collection names/shape are **PENDING** verification at implementation (see [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) §2.2).

**Finalized field-level schemas, example documents, relationship/integrity rules, index design, GridFS layout, validation strategy and free-tier constraints: see [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md).**

| Collection | Responsibility |
|---|---|
| `profiles` | Structured professional profile (one per user) |
| `jobs` | Saved job opportunities (manual entry) |
| `applications` | Application lifecycle, status history, document-version references |
| `recruiters` | Verified recruiter/contact records |
| `documents` | Document metadata + versions (bytes in GridFS) |
| `applicationArtifacts` | Generated content versions (CV/letter/email/intro/LinkedIn) with history |
| `communications` | Normalized Gmail/other communication records |
| `emailSendAttempts` | Idempotency records preventing duplicate sends |
| `integrations` | Per-provider connection state, encrypted tokens, status |
| `githubRepositories` | Cached/selected GitHub repositories |
| `emailSyncStates` | Sync cursor (historyId), last successful sync per integration |
| `syncRuns` | Sync run log: type, retries, outcome |
| `reminders` | Follow-up/reminder due dates |
| `activityLogs` | Recent-activity feed / audit trail |
| `aiGenerations` | AI request/response log (provider, usage, grounding refs) |

**GridFS:** bucket `careerpilotFiles` → `careerpilotFiles.files` + `careerpilotFiles.chunks`. The `documents` collection holds application metadata only.

**Data integrity rules (approved):**
- Applications reference exact document versions; submitted documents are immutable snapshots.
- Gmail message IDs unique per integration (dedupe).
- Job/application uniqueness enforced; Release 1 = one active application per job.
- Email sends guarded against accidental duplicates (`emailSendAttempts`).
- OAuth tokens encrypted at rest; integration credentials never exposed to the frontend.

## 6. Entity relationships (planned)

```
profiles (1) ──< jobs (n)
profiles (1) ──< applications (n) >── jobs (1)        [unique active application per job]
applications (n) >── recruiters (0..1)                  [recruiter ↔ many applications]
applications (n) ──< document versions (n, immutable once submitted)
applications (n) ──< applicationArtifacts (n, versioned)
applications/recruiters ──< communications (n) ── gmailMessageId (unique per integration)
recruiters ──< communications (n)
integrations (1 per provider) ── emailSyncStates (1), githubRepositories (n)
applications ──< reminders (n) ;  all entities ──< activityLogs ;  AI calls ──< aiGenerations
```

## 7. Authentication & authorization (planned)

- Better Auth; one configured administrator account (no public registration flow).
- Session-based access to all routes; every query filtered by the authenticated user id.
- OAuth app credentials and DB URI live in server-side environment variables only (`.env*` is gitignored).

## 8. Gmail sync architecture (implemented in Step 23; scheduling pending Step 24)

1. **Connect:** Google web-server OAuth (`gmail.readonly` only, `access_type=offline`, signed one-time state cookie) → encrypted tokens in `integrations` (D-17), account identity from `users.getProfile`, granted-scope verification, best-effort initial sync.
2. **Initial sync:** `users.messages.list` with `q=newer_than:15d` (≤10 pages × 100) → `messages.get?format=metadata` for new ids only → minimal cache rows in `communications` (headers + capped snippet; no bodies/attachment bytes, labels transient only). Cursor = profile `historyId` baseline captured before listing.
3. **Incremental sync:** `users.history.list` from the saved `historyId` (messageAdded/messageDeleted), processed under the atomic `emailSyncStates` lock (10-min TTL); cursor advances only after all pages are ingested/deletion-marked. Expired cursor (`404`) → bounded 15-day resync in the same run. **Manual/OAuth triggers only in Step 23** — the 15-minute external scheduler is Step 24 (D-06).
4. **Reliability:** dedupe by unique `(integrationId, gmailMessageId)`; every attempt recorded in `syncRuns`; bounded client retries for transient GET failures; proactive + 401-forced token refresh; `invalid_grant` → `reauth_required`.
5. **Matching:** priority order — exact recruiter email → known thread ID → confirmed correspondent relationship → company/title/subject context (**suggestion only**) → manual review. AI matching is not implemented (Gmail content stays out of AI packs). Ambiguous matches require manual review; users confirm/reject via the Communications screen.
6. Gmail remains the authoritative source for original messages; we store only necessary metadata/content.

**PENDING:** exact external scheduler product and endpoint auth (D-06, Step 24); send mechanism/scope (D-19); Google verification posture for the restricted scope (D-27); retention pruning.

> Full sync/OAuth/scheduler specification: [INTEGRATIONS.md](./INTEGRATIONS.md) §3, §8. Implementation record: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §10.

## 9. GitHub integration (implemented in Step 22)

GitHub OAuth (authorization-code + PKCE, zero scope by default, explicit `repo` opt-in for private repositories per D-24) → list repositories via `GET /user/repos` → user explicitly selects relevant repos → stored in `githubRepositories` as evidence for technical projects. Private repos require explicit permission/consent; never auto-expose.

- **Server:** `@careerpilot/server` exposes `src/contracts/integrations.ts` (shared Zod contracts + browser-safe DTOs + callback-outcome whitelists) and `src/modules/integrations/` — `token-crypto.ts` (AES-256-GCM `v1:` envelopes, D-17), `oauth-state.ts` (HMAC-signed one-time callback cookie + PKCE), `github-api.ts` (injectable-fetch GitHub client, Zod-validated payloads, rate-limit mapping), `integration.repository.ts` / `github-repository.repository.ts` (lazy §5.9/§5.10 indexes, `ownedFilter` scoping), `github.service.ts` (connect/callback/sync/list/select/disconnect + the selected-only evidence boundary).
- **HTTP:** seven Route Handlers under `src/app/api/v1/integrations/github/` — `GET /` (status), `GET /connect`, `GET /callback`, `POST /sync`, `GET /repositories`, `PATCH /repositories/:repositoryId`, `POST /disconnect`. Session-derived `userId` only; no business logic in handlers.
- **Sync is manual only** — no cron, no webhook, no background worker (D-01/D-06). One shared `lastSyncedAt` per run, upsert by `(userId, githubId)`, selections preserved, missing rows retained and flagged stale.
- **Evidence boundary:** `getSelectedGitHubEvidence()` is the only AI-facing surface; it performs no provider call itself.
- **UI:** the GitHub section of `src/components/integrations.tsx` is data-backed (status, connect/reconnect, private-access consent, sync, filters, cursor paging, selection toggles, inline disconnect confirmation).
- Full endpoint list, indexes, lifecycle rules and test results: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §9 and [DECISIONS.md](./DECISIONS.md) D-24/D-32.

## 10. AI provider architecture (implemented in Step 21)

- **Provider abstraction:** `src/modules/ai/types.ts` defines the internal provider contract; `provider-config.ts` is the central registry for provider name, fixed base URL, default model, limits, timeouts and official-source references. Step 21 registers **Groq free plan** (`groq`, default model `openai/gpt-oss-120b`, endpoint `https://api.groq.com/openai/v1`) with published limits verified 2026-12-12: 30 RPM, 1,000 RPD, 8,000 TPM and 200,000 TPD for the pinned model. These are best-effort local gates only; the provider remains authoritative. Official references are recorded in DECISIONS.md D-07/D-26.
- **Adapter:** `providers/groq.ts` is an OpenAI-compatible structured-output adapter (strict JSON schema). It never retries itself; `ai.service.ts` owns the bounded policy: one transport retry only for retryable unavailable/5xx provider errors and one validation re-ask for malformed model output. Timeouts are 30 s for analysis and 60 s for generation (D-36). The Groq adapter sends the server-side `AI_API_KEY` only in the `Authorization` header.
- **Orchestration:** `ai.service.ts` enforces, in order, configured provider → D-34 consent → ownership/preconditions → persisted provider backoff → best-effort local quota gate → provider call → Zod validation → persistence. AI is disabled gracefully when `AI_PROVIDER_NAME`/`AI_API_KEY` are absent; all non-AI features continue to work.
- **Grounding:** prompts are built server-side from a minimized structured-profile pack plus the target job/application/recruiter context. Email, phone and profile links are excluded; a Master CV contributes only a presence flag because PDF/DOCX text extraction is still pending (D-16). Job-posting and user-instruction text is delimited as untrusted data. The model must use `[Evidence needed: …]` instead of inventing facts.
- **Job analysis:** the flat §3.2 sub-score shape is retained; D-35 adds `analysisId`, `overview`, `recommendations` and capped `jobs.analysisHistory[]` (10). The server computes `overallMatch` with D-33 weights (`weighted_v1`: 40/25/20/15) and always presents it as an estimate with limitations.
- **Application Studio artifacts:** generation writes the editable `working` copy in `applicationArtifacts`; explicit save appends an immutable version by CAS; regeneration/section improvement replaces only `working` (section kind targets `tailored_cv`). Nothing is auto-approved or sent. The `section` kind is an operation on the tailored CV, not a separate artifact type.
- **Usage:** `usage.repository.ts` writes one metadata-only `aiGenerations` row per provider HTTP attempt (provider/model/purpose/outcome/subject/input hash/evidence refs/provider-reported usage/latency/sanitized error). No prompt or response bodies are stored. Local quota checks use rolling windows from these rows and never fabricate token counts or reset times.
- **Errors:** provider failures are normalized centrally (`provider-errors.ts`) to `AI_NOT_CONFIGURED`, `AI_CONSENT_REQUIRED`, `AI_QUOTA_EXCEEDED`, `AI_RATE_LIMITED`, `AI_TIMEOUT`, `AI_PROVIDER_UNAVAILABLE`, `AI_MODEL_UNAVAILABLE` or `AI_INVALID_OUTPUT`. Retry time is included only when reliably known from provider/local window facts.
- **HTTP surface:** thin Route Handlers under `src/app/api/v1/ai/` expose job-analysis run/get/regenerate, artifact generation/read/edit/version-save, usage and consent endpoints. `AiConsentDialog`, `JobAlignmentPanel`, the live Application Studio and the Settings consent card are the corresponding UI surfaces.
- **No paid fallback:** the registry contains no paid tier and no code path can purchase/upgrade capacity (D-04/D-07). No local AI is used.

## 11. Document storage & generation (planned)

- Open-source libraries generate **PDF and DOCX** (choice PENDING, D-16).
- Bytes → GridFS `careerpilotFiles`; metadata/versions → `documents`.
- Approval → submission creates an immutable snapshot referenced by the application.

## 12. Follow-up scheduling (implemented in Step 24)

- Working days **Sun–Thu**; **Fri/Sat off** (Asia/Dhaka calendar dates, no public holidays in R1; `business-days.ts` is the single tested calculator).
- First follow-up: **5 Bangladesh business days** after the application date (`submittedAt`); second: **7 business days after the first send**. Max **2** (unique reminder per sequence). D-21 resolved by D-39.
- Eligibility engine (`eligibility.ts`) checks status, reply/rejection/interview/withdrawal/open-ended closure, ambiguous mail, unknown send attempts, and Gmail freshness (≤2 h) before anything is suggested, drafted, or sent; stale Gmail blocks with `stale_sync` instead of assuming.
- Drafts are `followup_email` artifacts (AI via the Step 21 pipeline with capped prior-thread context under consent v2, or manual). **Approval binds an exact artifact version** in a pending `emailSendAttempts` intent; sending is a separate explicit action that atomically claims the intent and calls Gmail `messages.send` once — definite failures record `failed`, uncertain outcomes record `unknown` for Sent-mail reconciliation (never blind retry). No email ever sends automatically (D-11).
- Scheduled Gmail sync runs through `POST /api/v1/internal/scheduled/gmail-sync` (Bearer `SYNC_TOKEN`); documented free setup is cron-job.org every 15 minutes (D-38, 30 s timeout caveat).

## 13. Error handling (planned standard)

- UI: explicit loading, empty, success and error states; no duplicate API requests.
- Sync: bounded retries with `syncRuns` audit; failures never silently dropped.
- AI: degrade gracefully (feature-level error banner), never blocks non-AI flows.
- Sends: confirm provider acceptance before marking "sent"; failures recorded in `emailSendAttempts`.
- Never claim success (tests included) that was not actually observed.

## 14. Security considerations

- Server-only: MongoDB credentials, OAuth tokens, API keys, prompt/PII payloads.
- Zod validation on every external input (client → API → third-party).
- Per-user scoping on all queries; no cross-user reads.
- Encrypted-at-rest integration tokens (encryption mechanism PENDING, D-17).
- Minimal Gmail content retention; no attachment storage by default.
- `.env*` gitignored; no secrets in logs or client bundles.

> Full security specification (authentication, API/file security, threat model): [SECURITY.md](./SECURITY.md).

## 15. Deployment strategy

- **Vercel Hobby** + MongoDB Atlas Free; server-only env vars.
- **Scheduler:** Vercel Hobby Cron cannot meet the 15-minute requirement → external free scheduler (or other approved free solution) calling a secured endpoint. The 15-minute target must be validated against the scheduler's free-tier limits **before** implementation.
- The owner's computer must never be required to be on for cloud AI features.

> Full deployment, environment-variable, backup and monitoring specification: [DEPLOYMENT.md](./DEPLOYMENT.md).

## 16. Free-tier limitations (accepted risks)

- AI: quotas, rate limits, temporary unavailability, policy changes → AI features may pause; everything else must work.
- Scheduler: free-tier frequency/availability limits → validate before building sync.
- Vercel Hobby: no 15-minute cron (see above).
- MongoDB Atlas Free: shared-tier performance/limitations acceptable for single user.
- Rule: **never silently upgrade any service to a paid tier.**

## 17. Current implementation state (verified)

> **Step 16–18 update:** the workspace split, Personal Profile, Master CV, Job Management (Step 17) and **Application Management & Tracker (Step 18)** are recorded in [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md), which is authoritative for *implemented* functionality. The list below is the earlier verified state and is not updated in place.
>
> **Application module (Step 18, implemented):** `@careerpilot/server` exposes `src/contracts/applications.ts` (shared Zod contracts, status enum + approved transition table) and `src/modules/applications/` (`application.types.ts`, `application.repository.ts` over the `applications` collection, `application.service.ts` with ownership/duplicate/lifecycle rules). Next.js Route Handlers under `src/app/api/v1/applications/` resolve the verified session and call these services — no business logic in HTTP handlers, no client-supplied `userId`. Status changes are compare-and-swap writes that append to the immutable `statusHistory`; one active application per job is enforced by the unique partial index on `activeJobKey` (D-09). Full endpoint list, indexes, deletion behavior and test results: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §6–§16.
>
> **Recruiter module (Step 19, implemented):** `@careerpilot/server` exposes `src/contracts/recruiters.ts` (shared Zod contracts: verification statuses/labels, create/update/list-query schemas) and `src/modules/recruiters/` (`recruiter.types.ts`, `recruiter.repository.ts` over the `recruiters` collection with lazy §5.4 indexes, `recruiter.service.ts` with W7 duplicate/verification/ownership rules). Route Handlers under `src/app/api/v1/recruiters/` provide list/create/detail/patch/delete plus `GET /:recruiterId/applications`. Association is stored on `applications.recruiterId` and changed through the existing application PATCH (owner-checked on both sides); recruiter deletion is blocked with `409 + details.applicationCount` while applications reference it (§4.11 — unlink first, never cascade). `recruiters.tsx`, `recruiter-detail.tsx` and the topbar breadcrumb are data-backed. Full endpoint list, indexes and test results: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §7–§16.
>
> **Document Library module (Step 20, implemented):** `@careerpilot/server` exposes `src/contracts/documents.ts` (shared Zod contracts: kind enum incl. D-30 `upload`, list/update/replace schemas) and `src/modules/documents/` (`document.types.ts`, `document.repository.ts` over the `documents` collection with lazy §5.5 indexes incl. the two D-30 partial indexes, `document.service.ts` reusing the Step 16 Master CV validation/storage machinery — magic-byte + declared-MIME + extension agreement, 10 MB cap, GridFS-first ordering with the metadata row as commit point). Route Handlers under `src/app/api/v1/documents/` provide `GET/POST` list+upload, `GET/PATCH/DELETE` detail, and `versions`, `content` (approved inline-PDF preview) and `download` (attachment) plus `POST :id/replace` — all session-gated, user-scoped streams straight from GridFS (`nosniff`, safe `Content-Disposition`, never public bucket URLs). Version history for `kind = upload` is the append-only `replacedBy` chain (D-30); replacement uploads+validates before the CAS link flips and rolls the successor back on conflict; D-12 snapshots block replace/delete; deletion reports `503 + details.pendingFileCount` if GridFS removal fails instead of claiming success. `documents.tsx` is data-backed per the Stitch design and the application detail screen shows linked documents. Full endpoint list and test results: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §8–§16.
>
> **GitHub Integration module (Step 22, implemented):** `@careerpilot/server` exposes `src/contracts/integrations.ts` (shared Zod contracts, browser-safe DTOs, fixed callback/landing paths and the callback-outcome whitelist) and `src/modules/integrations/` (`token-crypto.ts` AES-256-GCM `v1:` envelopes keyed from `APP_ENCRYPTION_KEY` per D-17; `oauth-state.ts` HMAC-signed one-time `HttpOnly` callback cookie carrying the state nonce + PKCE `code_verifier` + initiating `userId` + requested access level, 600 s TTL, consumed on first read; `github-api.ts` dependency-injected GitHub client with fixed hosts, Zod-validated upstream payloads and typed rate-limit/network/outage errors; `integration.repository.ts` + `github-repository.repository.ts` with lazy §5.9/§5.10 indexes and `ownedFilter` scoping; `github.service.ts` orchestrating connect → callback → refresh-on-connect → manual sync → list/filter/page → selection PATCH → disconnect, plus `getSelectedGitHubEvidence()` the selected-only, sanitized, `untrustedSource` evidence boundary used by AI). Seven Route Handlers under `src/app/api/v1/integrations/github/` resolve the session and call these services. D-24 (zero scope at connect, explicit `repo` opt-in) and D-32 (additive `githubRepositories` columns + index, cache lifecycle) govern the design; the GitHub section of `integrations.tsx` is data-backed. Full endpoint list, indexes, lifecycle rules and test results: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §9–§16.
>
> **AI Engine module (Step 21, implemented):** `@careerpilot/server` exposes `src/contracts/ai.ts` (artifact kinds/content schemas, flattened job-analysis model schema, match-score constants, DTOs and request schemas) and `src/modules/ai/` (`provider-config.ts` central Groq registry, `providers/groq.ts` structured-output adapter, `provider-errors.ts`, `prompts.ts`, `schemas.ts`, `quota.ts`, `match-score.ts`, `usage.repository.ts`, `provider-state.ts`, `analysis.repository.ts`, `ai.service.ts`) plus `src/modules/artifacts/` for `applicationArtifacts` working/version CAS operations. Route Handlers under `src/app/api/v1/ai/` provide job analysis, artifact generation/edit/versioning, usage and D-34 consent endpoints with session-derived ownership and Zod validation. The job page renders the latest/history analysis with the D-33 weighted estimate breakdown; the Application Studio is live (working drafts, editable per-type content, section improvement, save/version/regenerate, usage footer and normalized AI errors); Settings can revoke consent. Provider calls in tests are mocked only — no live Groq request was executed. Full behavior, limits and limitations: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §13 and [DECISIONS.md](./DECISIONS.md) D-07/D-25/D-26/D-33–D-36.
>
> **Gmail integration module (Step 23, implemented; scheduler/delivery in Step 24 below):** `@careerpilot/server` exposes `src/contracts/gmail.ts` + `src/contracts/communications.ts` (OAuth outcomes, connection/sync DTOs, communication DTOs, strict list/match schemas) and `src/modules/integrations/gmail-api.ts` (fixed-host Google client, Zod-validated payloads, metadata-only message parsing, bounded GET retries), `gmail.service.ts` (connect/callback with D-17 encrypted tokens + `getProfile` revalidation, locked initial/incremental/resync sync with cursor safety, status, disconnect), plus `src/modules/communications/` (`communication.repository.ts`, `email-sync.repository.ts` for `emailSyncStates` lock/cursor + `syncRuns`, `matching.ts` deterministic W6.6 steps 1–4, `communication.service.ts` list/detail/thread/manual match-reject). Route Handlers under `src/app/api/v1/integrations/gmail/` (status, connect, callback, sync, sync-status, disconnect) and `src/app/api/v1/communications/` (list, unmatched queue, detail, match, reject-match) resolve the session and call services — no Google host or token in client code. The Integrations Gmail card, Communications screen, application-detail history, and recruiter timeline are data-backed. Scope is `gmail.readonly` only (D-23; no sending exists); D-37 governs disconnect/cache lifecycle and the adopted 10-minute lock. Google calls in tests are mocked only — no live round-trip was executed. Full record: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §10/§14.
>
> **Follow-up & delivery module (Step 24, implemented):** `@careerpilot/server` exposes `src/contracts/followups.ts` (reminder/eligibility/send-attempt DTOs, strict schemas) and `src/modules/followups/` (`business-days.ts` Asia/Dhaka Sun–Thu calculator, `eligibility.ts` suppression engine, `reminder.repository.ts`, `send-attempt.repository.ts` with atomic claim state machine, `followup.service.ts` list/detail, AI/manual draft generation via the Step 21 pipeline (`generateFollowUpDraft`, purpose `followup_draft`, consent v2), exact-version approval, explicit send with incremental `gmail.send`, and Sent-mail reconciliation). Gmail sending extends `gmail-api.ts` (`messages.send` raw MIME, no client retry). The scheduler endpoint `POST /api/v1/internal/scheduled/gmail-sync` (Bearer `SYNC_TOKEN`, timing-safe) is implemented in `gmail.service.ts` (`runScheduledGmailSync`) for the documented cron-job.org free pattern (D-38). Route Handlers cover follow-ups (list/detail/generate/draft/approve/send/send-authorization), per-application follow-ups, reminders, send-attempts (+reconcile), and the internal scheduler. The Follow-up Center, composer (review/edit/approve/final-confirm/send/reconcile), application-detail follow-ups, and Integrations scheduled-sync state are live. Nothing sends automatically (D-11/D-39). Google/scheduler calls in tests are mocked only — no live send or scheduled tick was executed. Full record: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §11/§14.
>
> **Dashboard & analytics module (Step 25, implemented):** `@careerpilot/server` exposes `src/contracts/dashboard.ts` (range/metric/series/activity DTOs with contractual definitions) and `src/modules/dashboard/` (`dashboard.repository.ts` user-scoped Mongo aggregations + recent-row lists, `dashboard.service.ts` Dhaka range parsing, current-state metrics, period counts, null-safe conversion rates, zero-filled day/week/month series, follow-up summary via the Step 24 service, Gmail freshness health, derived recent-activity feed). Route Handlers under `src/app/api/v1/dashboard/` (overview, recent-activity) and `src/app/api/v1/analytics/` (applications, job-search) are thin session-gated handlers. The Overview desktop/mobile screens are live (range selector incl. custom dates, metric tiles, clickable current-state pipeline, period chart + rates, follow-up attention list, recent applications/activity, integration health) and the tracker honors `?status=` deep links. One additive partial index (`idx_app_user_submitted`, §5.3). Dashboard aggregates were verified with in-memory fake repositories only — no live DB verification. Full record: [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) §12/§14.
>
> **Step 26 final audit (2026-12-12):** full-tree QA/security/dependency/performance audit completed — lint/typecheck PASS, 306/306 tests PASS, production build PASS, `npm audit --omit=dev` 0 vulnerabilities, unauthenticated production smoke PASS on all route groups. One verified issue fixed (missing repo-root `.gitignore` covering `.env*`). README rewritten and `docs/PROJECT_HANDOVER.md` added. Production deployment is **prepared but not executed** (no Vercel/Atlas/OAuth/scheduler credentials in the delivery environment; no production URL claimed) — owner setup steps are documented in the handover. Live DB/OAuth/provider/scheduler round-trips and visual browser QA remain NOT TESTED honest caveats.

**Implemented (earlier state):**
- Next.js 16.5.0 scaffold; strict TS; Tailwind 4 with full Stitch token theme in `src/app/globals.css` (light/dark palettes, type scale, spacing, radii, motion; class-based dark mode).
- Fonts: Red Hat Display, Radio Canada Big, Source Code Pro via `next/font`.
- Static app shell (all server components, no handlers): `src/app/page.tsx` (shell), `src/app/layout.tsx` (metadata + fonts), `src/components/sidebar.tsx`, `topbar.tsx`, `overview.tsx`, `search-dialog.tsx`, `icons.tsx` (custom SVG icon set).

**Known discrepancies vs. this specification:**
1. **No backend whatsoever** — no `src/app/api/`, no `src/lib/`, no DB/auth/Zod/Gmail/GitHub/AI code. Every module in §4 is planned only.
2. **shadcn/ui and lucide-react not installed** — hand-written Tailwind components + custom SVG icons instead (D-15, PENDING reconciliation).
3. **Single static route** — sidebar links are `#hash` anchors, not routes; buttons (collapse, search, theme toggle, notifications) have no behavior; no `"use client"` anywhere.
4. **Hardcoded demo data** — "Alex Rivera", sample jobs/applications/notifications rendered as placeholders.
5. **No tests, no CI, no `.env.example`.**
6. **Uncommitted work** — Stitch shell changes exist as uncommitted git modifications (`globals.css`, `layout.tsx`, `page.tsx`) plus untracked `src/components/`.
7. Package is named `ai-powered-job-application-client`; repo/product naming differs (cosmetic).

## 18. Unresolved architectural decisions

See the decision register in [DECISIONS.md](./DECISIONS.md). Open items: scheduler choice (D-06), PDF/DOCX libraries (D-16), testing strategy (D-18), email send mechanism (D-19), reminder delivery (D-20), follow-up anchor date (D-21), shadcn/Lucide adoption (D-15). **Resolved:** token encryption mechanism (D-17 — AES-256-GCM implemented in Step 22), GitHub permission model (D-24 — OAuth App with zero scope + explicit `repo` opt-in, approved 2026-12-12), AI provider/abstraction and privacy evidence for Groq free plan (D-07/D-26, Step 21), match-score weights (D-33), AI consent gate (D-34), analysis schema/history additions (D-35), and AI timeouts (D-36), Gmail connect scope `gmail.readonly` (D-23, Step 23; `gmail.send` still deferred to D-19), and Gmail sync lifecycle/lock TTL (D-37), scheduler pattern + follow-up anchors/approval binding (D-38/D-39, Step 24), the Gmail send mechanism (D-19 — `messages.send` behind explicit approval), and dashboard metric definitions + derived activity (D-40, Step 25).
