# CareerPilot AI — Technical Blueprint v1.0 (Release 1)

> **Status:** Pre-implementation architecture baseline. Documentation-only consolidation — **no application code, dependencies or functionality changed**. This blueprint summarizes and links to detailed documents; it does not duplicate them.
>
> **Source-of-truth precedence (for conflict resolution):** approved decisions in [DECISIONS.md](./DECISIONS.md) > this blueprint > domain design docs ([DATA_LIFECYCLE.md](./DATA_LIFECYCLE.md), [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md), [SECURITY.md](./SECURITY.md), [INTEGRATIONS.md](./INTEGRATIONS.md), [DEPLOYMENT.md](./DEPLOYMENT.md)) > [ARCHITECTURE.md](./ARCHITECTURE.md) > [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md) > demo UI in `src/` (never authoritative for requirements).
>
> **Verified repository state (2026-12-07):** static UI shell only — multiple route groups (`my-jobs`, `applications`, `recruiters`, `communications`, `documents`, `profile`, `integrations`, `settings`, `follow-ups`), demo data in `src/lib/`, custom SVG icons, **no `src/app/api/`, no middleware, no auth, no DB client, no tests, no `.env*` file, no `vercel.json`**. `next.config.ts` contains only build/feedback settings, no security headers. All implementation work described here is **planned, not done**.

---

## 1. Product overview and Release 1 scope

CareerPilot AI is a **private, single-user, AI-powered job application management platform** — self-service email/password sign-up for owner provisioning (D-31, 2026-12-12), no multi-tenancy (D-13, [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md) §1–3). The owner remains in control of every consequential action; AI assists but never acts.

**Release 1 features A–J are in scope** (profile/master CV, manual job entry, AI analysis, AI application studio, GitHub evidence, Gmail sync, recruiter intelligence, application tracker, smart follow-up, dashboard). **Explicitly out of scope:** multi-tenancy (self-service sign-up added by D-31), automated job-URL scraping (D-08), LinkedIn messaging automation, automatic email sending of any kind (D-11), paid AI/scheduler/storage/conversion services, public-holiday calendars, email attachment storage.

**Ten implementation modules** (Step 14 naming → [ARCHITECTURE.md](./ARCHITECTURE.md) §4 module numbers): Personal Profile & Master CV (2,3) · Account & Integration Management (1,16) · Job Collection & Management (4) · AI Job Analysis & Matching (5) · AI Application Studio (6,7) · Recruiter Intelligence (10) · Application Review & Delivery Center (6,7,11) · Application Tracker (11) · Smart Follow-up & Communication Tracking (12,13,15) · Dashboard & Basic Analytics (14). Mapping detail in §4.

**Confirmed product invariants:** no email sent without explicit per-message approval; AI never invents qualifications/experience/projects/education; generated content derives only from verified profile/master CV/selected GitHub data; AI optional — non-AI features keep working; secrets never reach the browser; every user-owned query scoped to the authenticated user; never silently upgrade a free tier to paid (AGENTS.md §3, PROJECT_OVERVIEW §3/§7).

---

## 2. Confirmed requirements and decisions

### 2.1 Decision register (authoritative)

See [DECISIONS.md](./DECISIONS.md) for the full register and historical context. Summary at blueprint issue time:

| ID | Decision | Status |
|---|---|---|
| D-01 | Modular monolith, single Next.js app | Approved |
| D-02 | MongoDB Atlas + native driver + GridFS (no ODM) | Approved |
| D-03 | Better Auth, single admin account | Approved (adapter inspection PENDING) |
| D-04 | Zero-investment / free-tier only | Approved |
| D-05 | Gmail sync: 15-day initial, 15-min incremental, History API | Approved |
| D-06 | External free scheduler for 15-min triggers | Pending Validation |
| D-07 | AI provider abstraction, free-tier only | Approved — Groq free plan selected (Step 21, D-26 evidence recorded) |
| D-08 | No automated job-URL extraction | Approved |
| D-09 | One active application per job | Approved |
| D-10 | Follow-up rules (5 BD → 7 BD, max 2, Fri/Sat off) | Approved |
| D-11 | No email without explicit approval | Approved |
| D-12 | Immutable submitted documents | Approved |
| D-13 | Private single-user product | Approved |
| D-14 | Google Stitch designs = visual source of truth | Approved |
| D-15 | shadcn/ui + Lucide vs current custom components | Pending Validation |
| D-16 | PDF/DOCX generation libraries | Pending Validation |
| D-17 | OAuth token encryption at rest | Approved (mechanism PENDING) |
| D-18 | Testing strategy / framework | Pending Validation |
| D-19 | Email send mechanism | Pending Validation |
| D-20 | Notification/reminder delivery | Pending Validation |
| D-21 | Follow-up anchor date ("day 0") | **Resolved Step 24 (D-39):** seq 1 = application `submittedAt`; seq 2 = actual first-send instant |
| D-22 | Security & data-protection baseline (codifies AGENTS/PROJECT_OVERVIEW invariants) | Approved (consolidation, no new requirement) |
| D-23 | Gmail OAuth scope strategy (read at connect, incremental send) | Proposed — needs owner approval |
| D-24 | GitHub permission model (OAuth App vs GitHub App) | **Approved (owner, 2026-12-12)** — OAuth App, zero scope at connect + explicit `repo` opt-in (Step 22) |
| D-25 | `aiGenerations` metadata only (no prompt/response bodies) | Proposed — needs owner approval |
| D-26 | AI provider privacy due-diligence gate | Pending Validation — blocks D-07 |
| D-27 | Google consent-screen publishing status choice | Proposed — needs owner decision |
| D-28 | Admin provisioning + manual account recovery | Proposed — needs owner decision |
| D-29 | Scheduler endpoint auth baseline + optional HMAC | Proposed — needs owner decision |

### 2.2 Confirmed functional rules (must not drift)

| Rule | Value | Source |
|---|---|---|
| Gmail initial sync | last **15 days** | D-05, PROJECT_OVERVIEW §7 |
| Gmail incremental target | **every 15 minutes** via History API; **target, not SLA** | D-05, INTEGRATIONS §8 |
| Gmail matching priority | exact recruiter email → known thread → confirmed application → context → AI suggestion (never auto-applied) | PROJECT_OVERVIEW §7, DATA_LIFECYCLE W6.6 |
| Follow-up timing | first after **5 Bangladesh business days**, second **7 business days** after first, **max 2**; Sun–Thu working, Fri/Sat off; no public holidays | D-10 |
| Follow-up suppression | check Gmail history before suggesting; suppress on reply / rejection / interview; never send automatically | PROJECT_OVERVIEW §7, DATA_LIFECYCLE W8 |
| Email approval | every application/follow-up email requires explicit user approval; LinkedIn = copy-only | D-11 |
| Email reconciliation | `unknown` sends resolved against Gmail Sent before any retry; no auto-resend | DATA_LIFECYCLE W5.5–5.7 |
| Documents | submitted/approved docs are immutable snapshots; applications reference exact versions | D-12 |
| GridFS | bucket **`careerpilotFiles`** (`.files`/`.chunks`), metadata in `documents` | D-02, DATABASE_SCHEMA §6 |
| AI grounding | evidence-backed, traceable to verified data; no invented facts | D-07, SECURITY §5 |
| AI quota | visible `quota_exhausted` state; graceful degradation; **no paid fallback** | D-04/D-07, INTEGRATIONS §5 |
| Active applications | one per job (Release 1) | D-09 |
| Ownership | every query scoped to authenticated `userId` | AGENTS.md §3, DATABASE_SCHEMA §1.8 |

### 2.3 Authoritative resolution of documented refinements

Four storage-level refinements to Step 11 wording are already documented in [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) §1.10: `applications.nextFollowupDate` dropped in favour of `reminders.dueDate`; terminal applications **`$unset` `activeJobKey`** rather than storing null; autosave in a top-level `working` subdocument rather than `versions[working]`; and submitted-document immutability as `documents.isSnapshot` flag rather than a `state` value. **Behaviour is unchanged**; the schema document governs these fields for implementation.

---

## 3. System architecture

```mermaid
flowchart LR
    subgraph Browser[Owner browser]
        UI[Next.js 16 / React 19 UI - Stitch design]
    end
    subgraph Vercel[Vercel Hobby - Node functions]
        MW[middleware - session gate]
        API[Route handlers + Server Components - Zod boundary]
        SVC[Domain services - server only]
    end
    subgraph Data[MongoDB Atlas Free]
        DB[(15 app collections)]
        FS[(GridFS careerpilotFiles)]
        AU[Better Auth collections - adapter-owned]
    end
    subgraph Providers[External]
        GM[Google Gmail / OAuth]
        GH[GitHub / OAuth]
        AI[AI provider - free tier]
        SCH[External free scheduler]
    end
    UI --> MW --> API --> SVC
    SVC --> DB
    SVC --> FS
    SVC -.auth server-only.-> AU
    SVC <--> GM
    SVC <--> GH
    SVC <--> AI
    SCH -->|"POST /api/gmail/sync + secret"| API
```

- **Modular monolith** (D-01): one Next.js App Router application; no Express backend, microservices, Redis/Kafka/paid queues without explicit approval.
- All DB access, OAuth exchanges, provider API calls and AI calls are **server-side**; browser receives only session-authenticated, ownership-scoped responses.
- Stateless functions; all coordination (sync lock, uniqueness, idempotency) lives in MongoDB via single-document atomicity + unique indexes — **no transactions assumed** ([DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) §7.6).
- Full production diagram, environment separation, network strategy and cold-start notes: [DEPLOYMENT.md](./DEPLOYMENT.md) §9.

---

## 4. Module architecture

| Step 14 module | Planned modules ([ARCHITECTURE.md](./ARCHITECTURE.md) §4) | Primary collections | Key detail docs |
|---|---|---|---|
| 1. Personal Profile & Master CV | 2 Personal Profile, 3 Master CV | `profiles`, `documents`, GridFS | DATABASE_SCHEMA §3.1/§3.5/§6; DATA_LIFECYCLE W9 |
| 2. Account & Integration Management | 1 Authentication, 16 Settings & Account | auth-owned; `integrations` | SECURITY §2; INTEGRATIONS §3/§4; DEPLOYMENT §9 |
| 3. Job Collection & Management | 4 Job Management | `jobs`, `activityLogs` | DATA_LIFECYCLE W1; DATABASE_SCHEMA §3.2/§5.2 |
| 4. AI Job Analysis & Matching | 5 AI Job Analysis | `jobs.analysis`, `aiGenerations` | DATA_LIFECYCLE W2; INTEGRATIONS §5; SECURITY §5 |
| 5. AI Application Studio | 6 AI Application Studio | `applicationArtifacts`, `documents` | DATA_LIFECYCLE W4; DATABASE_SCHEMA §3.6 |
| 6. Recruiter Intelligence | 10 Recruiter Intelligence | `recruiters`, `communications` | DATA_LIFECYCLE W7; DATABASE_SCHEMA §3.4 |
| 7. Application Review & Delivery Center | 6/7 studio + docs, 11 Application Management (review/send surface) | `applications`, `applicationArtifacts`, `documents`, `emailSendAttempts` | DATA_LIFECYCLE W4/W5; SECURITY §7 |
| 8. Application Tracker | 11 Application Management | `applications`, `statusHistory` | DATA_LIFECYCLE W3; DATABASE_SCHEMA §3.3 |
| 9. Smart Follow-up & Communication Tracking | 12 Communications, 13 Smart Follow-up, 15 Notifications | `reminders`, `communications`, `applications.followupHistory` | DATA_LIFECYCLE W6/W8 |
| 10. Dashboard & Basic Analytics | 14 Dashboard & Analytics | read-only aggregations | DATA_LIFECYCLE W10 |

**Module boundary rule:** no cross-module direct DB access — modules communicate through service functions and explicit references. Shared invariants (ownership, Zod validation, error shape, audit events) live in server-side infrastructure, not in the UI.

---

## 5. Database architecture

- **15 finalized collections**, each with full field schemas, BSON types, required/nullable flags, defaults, validation rules, example documents, relationships, sensitivity class and `userId` scoping: [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) §3.
- **38 indexes**, each with a stated query pattern; uniqueness covers one-active-application-per-job, recruiter normalized email, Gmail message dedupe, integration identity, send-intent key, artifact-per-type and max-two reminders: DATABASE_SCHEMA §5. No array indexes, no TTL indexes enabled; TTL explicitly forbidden on `emailSyncStates` (§5.17).
- **Entity relationships, orphan handling, cascade order and immutability:** DATABASE_SCHEMA §4. Submitted artifacts/documents are copy-on-submit snapshots; GridFS objects for snapshots are never overwritten.
- **GridFS:** bucket `careerpilotFiles`, metadata in `documents`, magic-byte verification, SHA-256 checksums, metadata-first deletion, on-demand orphan sweep: DATABASE_SCHEMA §6, SECURITY §7.
- **Free-tier limits (verified 2026-12-07):** 0.5 GB hard storage including indexes and GridFS, 500 connections, 100 ops/s, 10 GB in/out per rolling 7 days: [DEPLOYMENT.md](./DEPLOYMENT.md) PENDING register/references; DATABASE_SCHEMA §8.
- **Validation:** Zod (primary, not yet a direct dependency) + MongoDB `$jsonSchema` (strict/error safety net, applied by a manual init script): DATABASE_SCHEMA §7.1.

---

## 6. API architecture

**Conventions (planned; detailed contract not yet a standalone document — see risk R5):**

- Route handlers under `src/app/api/**` (planned); Server Components read data directly through server-only services. Every handler re-validates the session and ownership; middleware is only a first gate ([SECURITY.md](./SECURITY.md) §2.5).
- Request/response: strict Zod objects (unknown keys rejected); validation errors `400` with field details; uniform error shape `{ error: { code, message, fields? } }`; secrets excluded via inclusion projections; no stack traces or raw driver errors in responses (SECURITY §6.1/§6.2/§6.11).
- Mutations are POST/PATCH/DELETE only; GET never mutates; Next.js Server Action Origin checks are framework-provided; custom route-handler mutations add same-host `Origin` checks (SECURITY §6.3).
- CORS: same-origin only, no `Access-Control-Allow-Origin` headers (SECURITY §6.4).

**Auth matrix (three caller classes on distinct surfaces):**

| Surface | Authentication | Notes |
|---|---|---|
| Data/UI routes | Better Auth session cookie + per-handler revalidation + `userId` query scope | browser never supplies `userId` |
| `POST /api/gmail/sync` | external scheduler: `Authorization: Bearer <SYNC_TOKEN>` (HMAC optional PENDING); manual: normal user session | one endpoint, two auth modes; returns tiny run summary, no message content; single-flight DB lock ([INTEGRATIONS.md](./INTEGRATIONS.md) §8.4) |
| OAuth callbacks `/api/oauth/{gmail,github}/callback` | provider `state` validation + server-side code exchange | exact redirect URIs; no tokens in client ([DEPLOYMENT.md](./DEPLOYMENT.md) §9.7). **GitHub implemented at `/api/v1/integrations/github/callback`** (PKCE S256 + one-time signed state cookie, Step 22); Gmail path still planned |

**Named endpoints from workflow docs (representative, not exhaustive):** `POST /api/jobs`, `GET/PATCH/DELETE /api/jobs/:id`, `POST /api/jobs/:id/analyze`, `POST /api/applications`, `POST /api/applications/:id/send`, artifact/document endpoints under `/api/applications/:id/artifacts/*` and `/api/documents/*`, `POST /api/gmail/sync`, follow-up endpoints `/api/followups/due`, `/api/applications/:id/followups/:n/{generate,send}`, Better Auth `/api/auth/*`. Source: [DATA_LIFECYCLE.md](./DATA_LIFECYCLE.md) W1–W10. Final route naming is **PENDING at implementation** (DEPLOYMENT PENDING register).

**Idempotency keys (database-enforced):** job URL per user, `activeJobKey`, `inputHash` analysis cache, `generationKey` export, `sendKey` pre-insert send gate, `(integrationId, gmailMessageId)`, `(userId, applicationId, followupSequence)`. See DATABASE_SCHEMA §0.3/[DATA_LIFECYCLE.md](./DATA_LIFECYCLE.md) §0.3.

---

## 7. End-to-end workflows

Summary index (full flows, state transitions, failure matrices and Mermaid diagrams in [DATA_LIFECYCLE.md](./DATA_LIFECYCLE.md)):

| # | Workflow | Core guarantee |
|---|---|---|
| W1 | Job collection | manual entry only (D-08); duplicate URL blocked per user; edit/delete with cascade checks |
| W2 | AI job analysis | evidence pack + privacy filter → validated/grounded result → `jobs.analysis` + `aiGenerations`; quota is visible, non-fatal |
| W3 | Application creation | one active application per job via unique `activeJobKey`; `Saved` + append-only `statusHistory` |
| W4 | AI application studio | five artifact types; draft/approved/snapshot immutability; explicit approval; PDF/DOCX export |
| W5 | Application submission | recipient + attachment verification, explicit approval, `sendKey` gate before Gmail, `sent`/`failed`/`unknown` states, Sent reconciliation |
| W6 | Gmail synchronization | 15-day initial, 15-min target incremental via History API, dedupe, cursor, lock, controlled resync, manual fallback |
| W7 | Recruiter intelligence | user-supplied/verbatim-copied identity only; duplicate warnings; outreach drafts; verified communication history |
| W8 | Smart follow-up | 5 BD → 7 BD, max 2; suppression on reply/rejection/interview; never auto-sent |
| W9 | Document lifecycle | GridFS bytes + metadata; versions; immutable snapshots; orphan sweep; quota banner |
| W10 | Dashboard & analytics | bounded queries/`$facet`; pipeline, deadlines, upcoming actions, integration health, empty states |

All workflows share: user-scoped queries, server-side validation, explicit state transitions, idempotency keys, visible failure states, and no dependency on AI for non-AI paths.

---

## 8. AI architecture

- **Provider abstraction** (D-07): one server-side `generate()` interface, pinned models, known-host allow-list, centralized timeout/retry/quota accounting/privacy filtering/logging: [INTEGRATIONS.md](./INTEGRATIONS.md) §5.
- **Evidence and grounding:** only verified profile/master CV/selected GitHub data (plus the specific job description) enter the prompt; every factual claim must cite evidence ids; ungrounded claims are stripped; one bounded regeneration on validation failure; match score is an *estimate* with documented limitations: DATA_LIFECYCLE W2.4–W2.8.
- **Privacy:** prompt content allow-list PENDING owner confirmation; credentials/government IDs/financial data and non-required PII filtered server-side; only subjects + capped snippets from Gmail; no prompt/response bodies stored in `aiGenerations` (D-25 Proposed); no provider private-processing claim without contractual evidence ([SECURITY.md](./SECURITY.md) §5.2).
- **Prompt-injection containment:** untrusted text delimited and labeled, model has no tools/actions/network, outputs validated, content rendered as text, human approval before any external use (SECURITY §5.4). Residual social-engineering risk is **medium** and inherent.
- **Quota/rate limits:** `aiGenerations` aggregation + `integrations.config.quotaExhaustedUntil`; per-subject single-flight; one bounded transient retry; explicit unavailable banner; **no automatic paid fallback** (D-04/D-07).
- **Gate:** provider choice blocked until D-07 + D-26 privacy due diligence are settled; no real personal data may be sent to a provider before that.

---

## 9. Gmail and GitHub integrations

**Gmail** ([INTEGRATIONS.md](./INTEGRATIONS.md) §3):
- Scopes: `gmail.readonly` at connect (**restricted** per Google's current table) + `gmail.send` incrementally at first user-approved send (**sensitive**); D-23 Proposed; no full-mail/modify scopes.
- Google verification: Testing mode implies reported 7-day refresh-token rotation and ≤100 users; production publishing requires verification, privacy policy/domain proof, and restricted-scope server storage/transmission can require a security assessment. Personal use is **not** assumed exempt (D-27 Proposed/PENDING verification).
- Flow: authorization code + `state` (+ PKCE where supported) → server-side exchange → encrypted tokens in `integrations` → initial 15-day sync. Refresh, rotation, revocation and `reauth_required` handling fully specified in INTEGRATIONS §3.5–§3.8.
- Data minimization: ids, thread, headers, capped snippet, attachment metadata only; no bodies/attachments; Gmail authoritative (D-05).
- Background sync: external scheduler → secured `POST /api/gmail/sync` → History API cursor → dedupe → matching priority → manual review queue. Single-flight lock, bounded resync, retries, last-success monitoring: INTEGRATIONS §8; DATA_LIFECYCLE W6.

**GitHub** ([INTEGRATIONS.md](./INTEGRATIONS.md) §4) — **implemented Step 22**:
- Connect with **zero scopes** (public repos); private repos only after explicit consent. **D-24 resolved (owner, 2026-12-12): OAuth App with zero scope at connect + explicit `repo` opt-in** (the fine-grained GitHub App option was evaluated and declined).
- Manual repo selection (`selected: true`) as evidence; refresh on connect + manual button; encrypted tokens (AES-256-GCM, D-17); expiring-token/refresh handling per current GitHub behavior; reauth on failure; rate-limit backoff; provider-side revocation; never client-side tokens.

---

## 10. Security architecture

See [SECURITY.md](./SECURITY.md) for the full design and 12-threat risk model.

- **Authentication:** Better Auth, email/password with self-service sign-up enabled at framework level (D-31, `disableSignUp: false` + `/signup` screen); local seed script as fallback; manual owner account recovery (D-28 Proposed); optional 2FA PENDING.
- **Session/cookies:** server-side session, `httpOnly`/`secure`/`SameSite=Lax`/host-only; expiry values PENDING; "sign out all devices" + revocation on password change.
- **Authorization:** middleware gate + authoritative per-handler session validation; `{_id, userId}` ownership on every operation and two-hop checks on nested resources; unknown ids → 404; no bypass path. Knowledge of an endpoint URL yields only 401/404 (SECURITY §2.9).
- **Brute force:** Better Auth rate limiting (dampener on serverless) + strong generated password + HTTPS + no username enumeration; distributed limiter would need new infrastructure and is not approved (D-01).
- **Application security:** strict Zod at every boundary; structured response projections; same-origin CORS; no `dangerouslySetInnerHTML`; CSP + `nosniff`/`DENY`/Referrer/Permissions/HSTS planned (nonce tuning PENDING); no raw JSON into Mongo filters; no `$where`; no server-side fetching of user-supplied URLs (D-08 makes SSRF unlikely); sanitized errors/audit trails; dependency update policy.
- **File security:** verify magic bytes and declared MIME against allow-list, cap sizes, sanitize filenames for display and headers, PDF/DOCX parser validation + zip-bomb caps, `nosniff` downloads, ownership-gated download, snapshot deletion guard; no malware scanner (accepted residual, T7).
- **Token security:** S1 encrypted at rest (D-17 mechanism PENDING), server-only, never in logs/bundles; disconnect revokes with provider and erases local tokens per explicit flow.

---

## 11. Deployment architecture

Approved direction: **Next.js 16 App Router on Vercel Hobby · MongoDB Atlas Free · GridFS `careerpilotFiles` · external free scheduler · free `*.vercel.app` domain initially** ([DEPLOYMENT.md](./DEPLOYMENT.md) §9).

- Environments: local / Vercel Preview / Vercel Production; one Atlas cluster, two databases `careerpilot_dev` and `careerpilot_prod`; env vars scoped per environment; secrets only in Vercel dashboard and local `.env.local` (gitignored).
- **18-variable placeholder inventory** with required/secret/server-public flags: DEPLOYMENT §11. No real secret values anywhere.
- Build: GitHub push → `next build` → Preview/Production; no DB access during static prerender; manual schema init script; additive-first schema changes.
- Callbacks: exact redirect URIs `https://<domain>/api/oauth/{gmail,github}/callback` + localhost — **GitHub now implemented at `https://<domain>/api/v1/integrations/github/callback`** (exact-match registration, see DEPLOYMENT §9.7); preview-domain handling PENDING; Better Auth `/api/auth/*` naming PENDING at install.
- Network: Vercel egress IPs are not stable enough for narrow allowlisting; decide between `0.0.0.0/0` + strong credentials/TLS vs official Atlas–Vercel integration (PENDING); no private endpoints/peering on free tier.
- Runtime: cached `MongoClient` with small pool (5–10 PENDING tuning), Node runtime for data/integration functions, 300 s documented Hobby max duration (recheck), bounded batches for sync, cold-start-tolerant design, no in-memory state trusted.

---

## 12. Free-tier and cost constraints

| Constraint | Current documented value/status | Blueprint treatment |
|---|---|---|
| Atlas Free storage | **0.5 GB hard cap**, data **+ indexes + GridFS** | no attachments; per-file cap proposal; usage banner; never assume capacity |
| Atlas connections / throughput / transfer | 500 connections, 100 ops/s, 10 GB in + 10 GB out per rolling 7 days | small pools, bounded sync batches, keyset pagination |
| Atlas backups | daily snapshots (up to 4) are **billed private preview**, payment method required | **not selected** under D-04; manual `mongodump` baseline; backup cadence PENDING |
| Atlas network features | no private endpoints/peering, no DB auditing, no configurable min TLS, no downloadable logs | rely on TLS driver defaults, strong credentials, allow-list decision, app audit trails |
| Vercel Hobby cron | legacy Cron Jobs **once per day**; Schedules Beta documents 15 min with jitter | external scheduler remains the approved direction; Beta substitution requires owner approval |
| Vercel functions | 300 s max reported; cold starts unmeasured | bounded batches/timeouts; no long-running worker |
| AI free tiers | quotas/rate limits/policy changes, **no availability guarantee** | visible unavailable state; non-AI features keep working; no paid fallback |
| Scheduler free tiers | best-effort, jitter, missed runs; cron-job.org candidate (free up to 60 exec/hour reported) | 15 min = target, not SLA; manual fallback; validate terms before build |
| Zero spend | D-04 | no paid AI, scheduler, APM, storage, conversion, domain, malware scanning or backup enabled without explicit approval |

No mandatory paid dependency exists. Optional paid items and their approval status are listed in DEPLOYMENT §10.10. **No claim of unlimited capacity or guaranteed availability is made.**

---

## 13. UI/UX implementation requirements

- **Google Stitch designs are the approved visual source of truth** (D-14); do not invent a new direction or casually redesign approved screens. [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md) §10 and [AGENTS.md](./AGENTS.md) §4 are authoritative for aesthetics.
- Preserve approved **layout, navigation, component hierarchy, typography, color system, responsive behavior, interactions, and empty/loading/error states** from the Stitch screens (design system, shell, dashboard, job management + analysis, studio, recruiter + communications, tracker + follow-up, documents/profile/integrations/settings, final refinement).
- Reuse design tokens in `src/app/globals.css`; light theme primary + compatible dark; warm neutrals, deep charcoal text, muted indigo accent, subtle borders/shadows, purposeful whitespace, Lucide-style icons via `src/components/icons.tsx`. Avoid gradients, neon, glassmorphism, decorative illustrations, excessive rounding, meaningless charts.
- Current repo has a **static shell** with hardcoded demo data (`src/lib/*.ts`), hash-based navigation and no handlers; implementation must add the specified interactions **without changing approved structure**. Do not treat demo data as a data source for real features.
- `shadcn/ui` + lucide-react are **planned but not installed** (D-15 Pending Validation) — keep custom components/icons until the owner decides; no silent migration.

---

## 14. Testing strategy

- **Current state:** no test framework, script, CI or tests exist (D-18 Pending Validation). Only gates are `npm run lint` and `npx tsc --noEmit` (AGENTS.md §6). Never claim tests passed unless actually executed.
- **Minimum acceptance checks proposed (PENDING owner/D-18):** lint + strict typecheck on every change; manual smoke of every Stitch screen and its empty/loading/error states; Zod boundary rejection tests; ObjectId/ownership 404 tests for every handler; browser-supplied MIME rejection; PDF/DOCX signature and zip-bomb rejection; business-day calculation tests (5 BD/7 BD, Fri–Sat skipped); unique-index tests (one active application, Gmail dedupe, send key); idempotent sync/retry tests; `unknown` send reconciliation test; AI quota/validation-failure fallback test; snapshot immutability test; backup/restore drill.
- **Test layers to decide under D-18:** unit (pure utilities: business days, normalization, validation), integration (MongoDB + mocked Gmail/GitHub/AI providers), end-to-end (manual initially). No framework or CI is adopted silently; adding one is a decision entry.

---

## 15. Deployment and recovery strategy

- **Build/deploy:** GitHub push → Vercel Preview/Production; no DB reads at build time; manual schema/index init per environment; additive-first schema changes; code rollback via Vercel previous deployment (availability on Hobby PENDING verification), schema rollback only via forward fix or manual restore.
- **Backup:** manual `mongodump` (includes GridFS) to owner's local machine, proposed weekly + before risky operations; RPO = time since last dump; RTO untested until a restore drill; no paid Atlas backup (billed private preview, D-04). Cadence and drill are PENDING confirmation.
- **Recovery:** token revocation/reconnect, controlled Gmail resync, `reauth_required` handling, manual sync fallback, AI outage degradation, environmental secret re-entry; `ENCRYPTION_KEY` loss requires full re-auth (critical incident).
- **Monitoring:** Vercel function logs (retention PENDING), `activityLogs`/`syncRuns`/`aiGenerations`/`emailSendAttempts` durable trails, dashboard integration health and last-successful-sync age, storage/AI/Gmail quota banners. No third-party APM approved.
- Full procedures: [DEPLOYMENT.md](./DEPLOYMENT.md) §10.

---

## 16. Known limitations and technical risk register

Beyond the risk table, the following limitations are **accepted, not solved**: best-effort 15-min scheduling (no SLA); restricted-scope OAuth verification/assessment cost and timing; free-tier AI quotas and privacy-policy uncertainty; free-tier storage/connection/throughput ceilings; no guaranteed backups; no malware scanning; per-instance rate limiting; prompt-injection residual; no test suite yet; stale `AGENTS.md` §5 implementation-state description versus the expanded static shell (Low, documentation-only).

| ID | Severity | Module | Issue and recommended resolution | Approval required? |
|---|---|---|---|---|
| R1 | **High** | Gmail OAuth / deployment | `gmail.readonly` is currently *restricted*; apps storing/transmitting restricted-scope data may require a security assessment (possible cost). **Resolve:** owner decides Testing vs production publishing, verifies exception eligibility, records outcome (D-27); choose scope strategy (D-23) before coding OAuth. | **Yes** |
| R2 | **High** | Integrations / security | Token encryption mechanism, key storage and rotation are undecided (D-17); at-rest protection is incomplete until settled. **Resolve:** finalize AES-GCM envelope + key management/rotation before storing real tokens. | **Yes** |
| R3 | **High** | Gmail sync | 15-min target depends on an external free scheduler with jitter/missed runs; D-06 product and limits unvalidated. **Resolve:** validate cron-job.org terms/limits or approve alternative; keep manual sync fallback and honest staleness labels. | **Yes** |
| R4 | **High** | AI | Provider choice and privacy due diligence (D-07/D-26) unset; CV/Gmail snippets would leave the machine. **Resolve:** complete SECURITY §5.2 checklist with evidence before first real-data call; pin provider/model. | **Yes** |
| R5 | **High** | API / quality | No consolidated API contract or acceptance criteria document; endpoint names/payloads/status codes live across workflow docs. **Resolve:** treat §6 as summary; generate a per-route contract as part of implementation with D-18 acceptance checks — **PENDING**. | No (documentation gap; owner sign-off on contract advisable) |
| R6 | **Medium** | Database / deployment | 0.5 GB free storage includes indexes and GridFS; 38 indexes + documents can grow. **Resolve:** enforce caps, usage banner, orphan sweep, index usage review; no silent tier upgrade. | No, unless upgrade |
| R7 | **Medium** | Serverless | 300 s max function duration and cold starts vs sync/AI/PDF work. **Resolve:** bounded batches, timeouts, split work across ticks; verify configured duration at deployment. | No |
| R8 | **High** | Smart follow-up | Anchor ("day 0") undecided (D-21) — every due date shifts with it. **Resolve:** owner confirms anchor before implementing calculator or reminders. | **Yes** |
| R9 | **High** | Documents | PDF/DOCX libraries undecided (D-16); upload parsing/render depend on it. **Resolve:** evaluate open-source candidates, record decision, then implement signature/zip-bomb validation. | **Yes** |
| R10 | **High** | Delivery | Send mechanism and final Gmail scope set undecided (D-19); send/reconciliation design depends on it. **Resolve:** confirm `users.messages.send` + scope strategy; then implement `sendKey` gate. | **Yes** |
| R11 | **Medium** | Quality | No tests or CI (D-18); ownership/immutability/idempotency guarantees rely on review. **Resolve:** decide framework and minimum suite; gate implementation phases on tests. | **Yes** |
| R12 | **Low** | UI | Approved stack lists shadcn/ui + Lucide, repo ships custom components/icons (D-15). **Resolve:** owner decides migrate or approve custom set; no silent migration. | **Yes** |
| R13 | **High** | AI | Prompt injection from job descriptions/email content is inherent; delimiters alone are insufficient. **Resolve:** retain no-tools adapter, output grounding, text rendering, human approval; accept residual medium risk. | No (design containment approved; residual accepted) |
| R14 | **High** | Backup / deployment | No guaranteed free-tier backup; manual dump cadence unconfirmed → RPO unbounded. **Resolve:** confirm weekly cadence + restore drill; paid backup only with explicit approval. | Cadence: **Yes**; paid: **Yes** |
| R15 | **Medium** | Delivery | Gmail-side duplicate after a lost send response; reconciliation trigger source PENDING (N-5). **Resolve:** use `unknown` state + Sent reconciliation before retry; confirm trigger on next sync tick. | **Yes** (N-5) |
| R16 | **Medium** | API / security | Cross-user/object regressions are possible until ownership tests exist (D-18). **Resolve:** mandatory `{_id, userId}` pattern + two-hop checks + test gate. | No (tied to D-18) |
| R17 | **Medium** | Deployment | Atlas network access from dynamic Vercel egress IPs; narrow IP allowlist unreliable; no private endpoints on free tier. **Resolve:** decide allowlist/integration at cluster setup; TLS + strong credentials regardless. | **Yes**, at setup |
| R18 | **Medium** | Authentication | Better Auth not installed; adapter collection names and `userId` id type unverified (D-03). **Resolve:** install/verify before auth implementation; update schema doc §1.1/§2.2 if id type differs. | No (verification task) |
| R19 | **Low–Medium** | Security / CI | Dependency updates and scanning are manual; no Dependabot/CI confirmed. **Resolve:** enable available free scanning, `npm audit` cadence, manual review until D-18. | No, unless new vendor |
| R20 | **Low** | Docs | AGENTS.md §5 still describes a single-route shell; current shell has many static routes. **Resolve:** refresh implementation-state description when implementation begins; keep auto-managed `nextjs-agent-*` blocks intact. | No |

---

## 17. Unresolved decisions

| Decision | Status | Blocks |
|---|---|---|
| D-03 Better Auth adapter verification (`userId` type, collection names) | Pending dependency | auth module |
| D-06 external scheduler product + limits + auth scheme | Pending Validation | automated sync |
| D-07 AI provider + D-26 privacy due diligence | Pending Validation | all AI features |
| D-15 shadcn/ui + Lucide vs custom components | Pending Validation | UI component decisions |
| D-16 PDF/DOCX libraries | Pending Validation | documents/exports |
| D-17 encryption mechanism + key rotation | Mechanism PENDING | token storage |
| D-18 testing strategy/framework | Pending Validation | quality gates |
| D-19 email send mechanism + final scope set | Pending Validation | delivery + send scope |
| D-20 reminder delivery mechanism | Pending Validation | external reminder nudges |
| D-21 follow-up anchor date | Proposed | follow-up calculator |
| D-23 Gmail scope strategy | Proposed | OAuth implementation |
| D-24 GitHub permission model | **Approved (Step 22)** | GitHub private repo access |
| D-25 AI metadata-only logging | Proposed | AI audit design |
| D-27 Google publishing status / security assessment path | Proposed / PENDING verification | real Gmail data flow |
| D-28 admin provisioning + manual recovery | Proposed | auth setup |
| D-29 scheduler endpoint auth baseline + HMAC | Proposed | sync endpoint |
| New proposals N-1…N-17 in [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md), tuning items in [DATA_LIFECYCLE.md](./DATA_LIFECYCLE.md), [INTEGRATIONS.md](./INTEGRATIONS.md), [DEPLOYMENT.md](./DEPLOYMENT.md) | PENDING | detailed implementation choices |

**No unresolved item has been silently resolved here.** All are recorded in DECISIONS.md (register entries or explicit pending references) and remain subject to owner approval/validation.

---

## 18. Implementation phase plan (no code in this step)

| Phase | Scope | Gates / dependencies | Acceptance evidence (PENDING until D-18) |
|---|---|---|---|
| 0 — Decision gates | Owner decisions D-06, D-07+D-26, D-15, D-16, D-17, D-18, D-19, D-21, D-23, D-24, D-27, D-28, D-29; vendor limit verification | **No code until this phase is settled** | DECISIONS.md updated with final statuses |
| 1 — Foundation | Better Auth install/verify, DB client + cached pool, Zod boundaries, schema init script, middleware, session/cookie policy, security headers, error shape | D-03, D-17, D-18 | lint + typecheck; login/logout smoke; ownership 404 test; header inspection |
| 2 — Profile & documents | Master CV upload, GridFS, metadata, signed-in download, versions | D-16 | magic-byte rejection; snapshot guard; orphan sweep check |
| 3 — Jobs & applications | Manual jobs W1, applications W3, tracker statuses, one-active-per-job | D-09 | duplicate URL/application rejection; statusHistory append-only |
| 4 — AI analysis & studio | W2/W4; evidence pack, grounding, quotas, artifacts, exports | D-07 + D-26 + D-16 | grounded-output test; quota fallback test; immutable snapshot test |
| 5 — Gmail & sync | OAuth, initial 15-day, incremental, matching, review queue | D-06 + D-17 + D-23 + D-27 | dedupe test; cursor/resync test; single-flight lock test; last-success display |
| 6 — Recruiters & follow-up | W7/W8; verified contacts, outreach, suppression, business-day math | D-21 | 5/7 BD calculation tests; suppression tests |
| 7 — Delivery center | W5; approve → send → states → reconciliation | D-19 + D-29 | duplicate-send impossible test; `unknown` reconciliation test |
| 8 — Dashboard | W10 bounded aggregation, health, empty states | phases 1–7 | query-budget check; empty/loading/error states |
| 9 — Hardening & recovery | Tests/CI, backup drill, monitoring, rollback rehearsal | D-18 | restore drill; rollback test; audit trail review |

Phases are dependency-ordered; AI, Gmail, documents, delivery and follow-up phases cannot start before their specific Phase 0 gates. No implementation begins without explicit owner approval.

---

## Annex A — Cross-document consistency audit

| # | Area checked | Finding | Resolution |
|---|---|---|---|
| A1 | Product requirements ↔ architecture ↔ schema | All 15 collection names/field names consistent across ARCHITECTURE §5, DATABASE_SCHEMA §3, DATA_LIFECYCLE, SECURITY, INTEGRATIONS, DEPLOYMENT | ✅ aligned; DATABASE_SCHEMA is authoritative for fields |
| A2 | Lifecycle ↔ schema | `applications.nextFollowupDate` in DATA_LIFECYCLE W3.2 vs dropped in DATABASE_SCHEMA §1.10 | Resolved by precedence: `reminders.dueDate` single source of truth; documented refinement, no behavior change |
| A3 | Lifecycle ↔ schema | Terminal apps `activeJobKey: null` (W3.3) vs `$unset` (DATABASE_SCHEMA §1.10) | Resolved: `$unset` required for the partial unique index; D-09 unchanged |
| A4 | Lifecycle ↔ schema | Autosave `versions[working]` (W4.3) vs top-level `working` field | Resolved: same behavior, append-only `versions[]` preserved |
| A5 | Lifecycle ↔ schema | Document `ready → snapshot` state in DATA_LIFECYCLE Diagram 7 vs `isSnapshot` flag in DATABASE_SCHEMA §3.5 | Resolved: added as refinement 4 in DATABASE_SCHEMA §1.10 during this review |
| A6 | Status enums | Display names ("Ready for Review") vs snake_case storage | ✅ DATABASE_SCHEMA §1.3 mapping; no conflict |
| A7 | API names | `POST /api/gmail/sync`, `/api/jobs/*`, `/api/applications/*`, OAuth callback paths consistent across docs; final route names marked PENDING | ✅ aligned at design level; exact naming PENDING at implementation |
| A8 | Auth/authz | Session gate + per-handler validation + `{_id, userId}` pattern consistent in SECURITY/DATABASE_SCHEMA/ARCHITECTURE | ✅ aligned; D-03 adapter details PENDING |
| A9 | Gmail OAuth | `gmail.readonly` + `gmail.send` consistent in INTEGRATIONS; DATABASE_SCHEMA marks final scope set PENDING with D-19 | ✅ no conflict; D-23 Proposed resolves final strategy |
| A10 | Gmail sync | 15-day initial and 15-min target consistent across PROJECT_OVERVIEW/DATA_LIFECYCLE/INTEGRATIONS/DEPLOYMENT | ✅ aligned; target explicitly not an SLA |
| A11 | Scheduler | External free scheduler remains the approved direction; Vercel Cron daily-only and Schedules Beta documented as distinct, not substituted | ✅ D-06 Pending Validation preserved |
| A12 | Follow-up | 5 BD → 7 BD, max 2, Fri/Sat off, suppression consistent across PROJECT_OVERVIEW/DATA_LIFECYCLE/DATABASE_SCHEMA | ✅ aligned; anchor D-21 still Proposed |
| A13 | Email approval/reconciliation | D-11, `sendKey`, `unknown` state, Sent reconciliation consistent across DATA_LIFECYCLE/SECURITY/DATABASE_SCHEMA/INTEGRATIONS | ✅ aligned; reconciliation trigger (N-5) PENDING |
| A14 | GridFS/immutability | Bucket `careerpilotFiles`, `documents` metadata, snapshot `isSnapshot`, copy-on-submit consistent | ✅ aligned |
| A15 | AI grounding/quota/no paid fallback | Consistent across DATA_LIFECYCLE/DATABASE_SCHEMA/SECURITY/INTEGRATIONS | ✅ aligned; D-07/D-26 gate remains |
| A16 | Single-user/private | Self-service sign-up for provisioning only (D-31), no multi-tenancy, `userId` scoping consistent | ✅ aligned |
| A17 | Cost/free tier | DEPLOYMENT initially described Google assessment as "possible"; INTEGRATIONS documents current restricted classification | Corrected in DEPLOYMENT §10.10 to "likely required"; D-27 still PENDING |
| A18 | Cross-reference typos | SECURITY §5 pointed to INTEGRATIONS §4 (GitHub) instead of §5 (AI); SECURITY file-security pointed to threat T8 (cross-user) instead of T7 (upload); INTEGRATIONS §5.8 pointed to DATABASE_SCHEMA §6.13 instead of §7.5; SECURITY §2.7 pointed to §6.4 (CORS) instead of DEPLOYMENT §9.10 | All corrected during this review (documentation-only) |
| A19 | Backup wording | SECURITY T11 still said backup capability "PENDING validation" after DEPLOYMENT verified billed private preview | Corrected in SECURITY T11 |
| A20 | Docs hygiene | DEPLOYMENT contained duplicate `---` separator | Removed |
| A21 | API contract | No standalone endpoint contract/acceptance-criteria document | Gap recorded as R5; §6 is the summary, detailed contract PENDING at implementation |
| A22 | UI source of truth | Stitch designs documented as authoritative; AGENTS.md §5 implementation-state description stale versus expanded static shell | Stitch preserved; stale state flagged R20 (Low), not silently rewritten |
| A23 | Stack mismatch | Approved stack lists shadcn/ui + Lucide; repo has custom components/icons | D-15 Pending Validation preserved; no silent migration |

No approved decision was changed by these corrections; all were factual/reference fixes or explicitly documented precedence.

---

## Annex B — Release 1 scope verification

| # | Required module | Present in design? | Evidence |
|---|---|---|---|
| 1 | Personal Profile & Master CV Management | ✅ | DATABASE_SCHEMA §3.1/§3.5/§6; DATA_LIFECYCLE W9; ARCHITECTURE modules 2–3 |
| 2 | Account & Integration Management | ✅ | SECURITY §2; INTEGRATIONS §3/§4; DEPLOYMENT §9; ARCHITECTURE modules 1/16 |
| 3 | Job Collection & Management | ✅ | DATA_LIFECYCLE W1; D-08 manual-only preserved |
| 4 | AI Job Analysis & Matching | ✅ | DATA_LIFECYCLE W2; INTEGRATIONS §5; SECURITY §5 |
| 5 | AI Application Studio | ✅ | DATA_LIFECYCLE W4; five artifact types; D-12 immutability |
| 6 | Recruiter Intelligence | ✅ | DATA_LIFECYCLE W7; verified identity rule; duplicate warnings |
| 7 | Application Review & Delivery Center | ✅ | DATA_LIFECYCLE W4/W5; approval gate; `emailSendAttempts` |
| 8 | Application Tracker | ✅ | DATA_LIFECYCLE W3; statuses; D-09 one active per job |
| 9 | Smart Follow-up & Communication Tracking | ✅ | DATA_LIFECYCLE W6/W8; D-10 rules; suppression |
| 10 | Dashboard & Basic Analytics | ✅ | DATA_LIFECYCLE W10; bounded queries, no meaningless charts |

**Excluded features confirmed absent from Release 1 design:** multi-tenancy (self-service sign-up was later added by D-31); automated job-URL scraping; LinkedIn send automation; automatic email sending (no cron/auto-send path exists); paid AI/scheduler/storage/conversion; public holidays in follow-up math; email attachment storage; background workers/Redis/Kafka; soft-delete/trash. GitHub App is a *permission model option* for the approved GitHub integration, not a new feature.

---

## Annex C — Implementation readiness assessment

Classification: **READY** = consistent, documented, no decision gate outstanding · **NEEDS APPROVAL** = design exists but owner choice required · **BLOCKED** = cannot start before a specific unresolved decision/vendor verification · **PENDING VALIDATION** = documented as reported, must be verified against current vendor terms.

| # | Item | Classification |
|---|---|---|
| 1 | Product scope, principles, invariants | READY |
| 2 | Decision register structure and historical context | READY |
| 3 | Ten workflows W1–W10 with failure/idempotency matrices | READY |
| 4 | Database schema, indexes, GridFS, integrity rules | READY |
| 5 | Module boundaries and dependency rules | READY |
| 6 | UI/UX source of truth and token system documented | READY |
| 7 | Threat model and security design | READY |
| 8 | File upload/download security design | READY |
| 9 | Free-tier limits documented with references | READY |
| 10 | Environment variable inventory (placeholders) | READY |
| 11 | Consolidated Technical Blueprint v1.0 | READY |
| 12 | D-15 shadcn/ui + Lucide vs custom components | NEEDS APPROVAL |
| 13 | D-23 Gmail scope strategy (read now, incremental send) | NEEDS APPROVAL |
| 14 | D-24 GitHub permission model | **APPROVED (owner, 2026-12-12) — implemented in Step 22** |
| 15 | D-25 AI metadata-only logging | NEEDS APPROVAL |
| 16 | D-27 Google publishing/verification path | NEEDS APPROVAL |
| 17 | D-28 admin provisioning + manual recovery | NEEDS APPROVAL |
| 18 | D-03 Better Auth adapter/installation verification | BLOCKED |
| 19 | D-06 external scheduler product + limits + auth | BLOCKED |
| 20 | D-07 + D-26 AI provider and privacy due diligence | BLOCKED |
| 21 | D-16 PDF/DOCX libraries | BLOCKED |
| 22 | D-17 encryption mechanism/key rotation | BLOCKED |
| 23 | D-18 testing strategy/framework | BLOCKED |
| 24 | D-19 email send mechanism | BLOCKED |
| 25 | D-21 follow-up anchor date | BLOCKED |
| 26 | Google verification/security-assessment exception eligibility | PENDING VALIDATION |
| 27 | Preview-environment OAuth callback handling | PENDING VALIDATION |
| 28 | Atlas network access vs Vercel egress strategy | PENDING VALIDATION |
| 29 | Backup cadence + restore drill | PENDING VALIDATION |
| 30 | CSP nonce, timeouts, pool sizing tuning | PENDING VALIDATION |

**Readiness score:** 11 READY ÷ 30 total = **36.7% ≈ 37%**. Only items 1–11 (documentation/design artifacts) are READY; every item that gates actual implementation requires an owner decision, a blocked decision ID, or vendor validation. A documentation-complete blueprint is not the same as an implementation-ready project.

**Exact remaining blockers before implementation can start (minimum set):**
1. Owner decisions: D-06, D-07 (+D-26 evidence), D-15, D-16, D-17, D-18, D-19, D-21, D-23, D-24, D-25, D-27, D-28, D-29.
2. Vendor validation: scheduler free-tier limits; Google verification/assessment eligibility; Atlas/Vercel network strategy; current OAuth token behavior at registration.
3. Environment provisioning: Atlas cluster/databases, Vercel project/env vars, OAuth client registrations — none exist today.
4. D-03 adapter inspection and `userId` type verification before auth code is written.

**Step 15 readiness:** **NOT READY.** Do not begin implementation automatically; wait for explicit owner approval and the Phase 0 gates above.

---

## Change log

| Date | Change |
|---|---|
| 2026-12-12 | Step 22 consistency pass: D-24 marked **Approved** (OAuth App, zero scope + explicit `repo` opt-in) in the decision tables and §9; GitHub integration section marked implemented (callback path `/api/v1/integrations/github/callback`, AES-256-GCM tokens, manual sync, selected-only evidence boundary); deployment callback note updated. Documentation only — no application code changed. |
| 2026-12-07 | Final Technical Blueprint v1.0 (Step 14): consolidated 9 reviewed documents, 18 sections + 3 annexes, cross-document consistency audit (23 findings, 7 corrections), 20-item risk register, 10-module and exclusion verification, 30-item readiness checklist (37% READY). DECISIONS.md updated with finalized/proposed/pending entries and rejected alternatives. Documentation only — no application code changed. |



