# CareerPilot AI — Architecture Decision Register

Concise record of approved decisions. **When an architectural change is requested, add or amend an entry here — never silently override an existing decision.**

Status values: **Approved** (settled) · **Proposed** (needs owner confirmation) · **Pending Validation** (approved in principle, must be verified before implementation).

| ID | Decision | Status |
|---|---|---|
| D-01 | Modular monolith, single Next.js app | Approved |
| D-02 | MongoDB Atlas + native driver + GridFS (no ODM) | Approved |
| D-03 | Better Auth, single admin account | Approved |
| D-04 | Zero-investment / free-tier-only constraint | Approved |
| D-05 | Gmail sync design (15-day initial, 15-min incremental) | Approved |
| D-06 | External free scheduler for 15-min triggers | Approved (Step 24): protected endpoint implemented; cron-job.org documented free pattern (manual account setup) |
| D-38 | Scheduler provider pattern: cron-job.org free tier (every-minute POST, custom Authorization header, 30 s timeout caveat); endpoint is provider-agnostic Bearer `SYNC_TOKEN` | Approved (Step 24; owner manual setup) |
| D-39 | Follow-up anchors + approval/send binding: seq1 anchor `submittedAt`, seq2 anchor first-send instant; approval binds exact artifact version+hash via pending `emailSendAttempts` intent; `sending` claim state; unknown→reconcile-only | Approved (Step 24 implementation decision) |
| D-40 | Dashboard metric definitions (current-state vs period), Dhaka range bucketing, and derived recent-activity read model (no event sourcing, no fabricated events) | Approved (Step 25 implementation decision) |
| D-07 | AI provider abstraction, free-tier providers only | Approved — Groq free plan selected (Step 21) |
| D-08 | No automated job-URL extraction in Release 1 | Approved |
| D-09 | One active application per job (Release 1) | Approved |
| D-10 | Follow-up rules (5 BD → 7 BD, max 2, Fri/Sat off) | Approved |
| D-11 | No email ever sent without explicit user approval | Approved |
| D-12 | Submitted documents are immutable snapshots | Approved |
| D-13 | Private single-user product, no multi-tenant SaaS | Approved |
| D-14 | Google Stitch designs are the visual source of truth | Approved |
| D-15 | shadcn/ui + Lucide adoption vs. current custom components | Approved for foundation (Step 15 owner instruction): shadcn-style primitives + lucide-react added; custom shell icons retained |
| D-16 | PDF/DOCX generation libraries | Pending Validation |
| D-17 | OAuth token encryption at rest | Approved — mechanism implemented (Step 22: AES-256-GCM, `v1:` envelope) |
| D-18 | Testing strategy / framework | Pending Validation |
| D-19 | Email send mechanism | Approved/implemented Step 24: Gmail `users.messages.send` after explicit approval + incremental `gmail.send`; no automatic sending ever (D-11) |
| D-20 | Notification/reminder delivery mechanism | Pending Validation |
| D-21 | Follow-up anchor date (what "day 0" is) | **Resolved Step 24 (D-39):** seq 1 = application `submittedAt`; seq 2 = actual first-send instant |
| D-22 | Security & data-protection baseline (codifies AGENTS.md / PROJECT_OVERVIEW invariants) | Approved (consolidation, no new requirement) |
| D-23 | Gmail OAuth scope strategy: `gmail.readonly` at connect, incremental `gmail.send` at first approved send | Approved for Step 23 connect scope (owner brief 2026-12-12); `gmail.send` remains deferred to D-19/delivery step |
| D-37 | Gmail disconnect/cache lifecycle: revoke + clear tokens, retain minimal cache/cursor for same-account reconnect; different-account reconnect clears communications/sync state/runs; 10-min sync lock; metadata-only message fetches | Approved (Step 23 implementation decision) |
| D-24 | GitHub permission model (OAuth App + `repo` opt-in vs fine-grained GitHub App) | **Approved (owner, 2026-12-12)** — OAuth App with zero scope at connect + explicit `repo` opt-in for private repos |
| D-25 | `aiGenerations` stores metadata only (no prompt/response bodies) | Approved — implemented in Step 21 |
| D-26 | AI provider privacy due-diligence gate before any real data is sent | Evidence recorded for Groq (2026-12-12); live use still requires a configured free-plan key + D-34 consent |
| D-27 | Google consent-screen publishing status (Testing + 7-day refresh vs production verification/assessment) | Proposed — needs owner decision + vendor verification |
| D-28 | One-time local admin provisioning + manual owner account recovery (no self-service email reset in R1) | Proposed — needs owner decision |
| D-29 | Scheduler endpoint auth: bearer shared secret baseline, optional timestamped HMAC | Proposed — needs owner approval |
| D-30 | `documents` schema extension for the Document Library: `kind` += `upload`, nullable `replacedBy` + `applicationId` links, two partial indexes | Approved (owner, Step 20) |
| D-31 | Self-service email/password sign-up enabled (`disableSignUp: false` + `/signup` screen); no multi-tenancy | Approved (owner, 2026-12-12) |
| D-32 | `githubRepositories` Step 22 extension (`topics`, `isFork`, `isArchived`, `defaultBranch`, `githubUpdatedAt`, list index) + GitHub cache lifecycle rules | Approved (Step 22, additive; owner brief 2026-12-12) |
| D-33 | Match-score weights adopted from W2.8 proposal (`40/25/20/15`, method `weighted_v1`) | Approved (owner, Step 21) |
| D-34 | One-time explicit consent gate before external AI processing; server-owned disclosure; revocable in Settings | Approved (owner, Step 21) |
| D-35 | `jobs.analysis` additive fields (`analysisId`, `overview`, `recommendations`) + capped `analysisHistory[]` (10) | Approved (owner, Step 21) |
| D-36 | Per-call AI timeouts adopted from INTEGRATIONS §5.5 proposals (analysis 30 s, generation 60 s) | Approved (Step 21 implementation choice) |
| D-41 | Public sign-up disabled in production (`disableSignUp` via server-runtime `NODE_ENV` policy); dev/test keep local sign-up; first production account only via operator-run bootstrap script (exact-confirmation + no-existing-user guard) | **Approved (owner brief, Phase 2 Step 2 — supersedes D-31 for production)** |
| D-42 | Recruiter verification truthfulness: `verified_work_email` evidence-only (auto-set + `lastContactedAt` on confirmed send to the exact address; never via PATCH/draft); `stale` removed from the contract | **Approved (owner brief, Phase 2 Step 4)** |
| D-43 | Document `category` field (additive, no migration) + operator GridFS orphan sweep (dry-run default, grace period, referenced files never deleted); DOCX inline preview remains unsupported by design | **Approved (owner brief, Phase 2 Step 5)** |
| D-44 | AI model allowlist (approved free-tier Groq models only; unapproved `AI_MODEL` → not configured), 15k job-description prompt cap, project URLs excluded from prompt packs | **Approved (owner brief, Phase 3 Step 2)** |
| D-45 | Job-analysis truthfulness: server-validated `profile:<path>` evidence refs (bounded re-ask → 502), required/preferred classification (legacy = `unclassified`), `Evidence needed:` gap normalization, deterministic consistency notes (scores unchanged) | **Approved (owner brief, Phase 3 Step 3 fixes)** |
| D-46 | Application Studio hardening: save-time evidence-ref validation, requested section heading authoritative, recruiter context for application emails, plain-text artifact export (PDF/DOCX generation remains unsupported — no approved rendering library, D-16) | **Approved (owner brief, Phase 3 Step 4)** |
| D-47 | GitHub evidence wiring: separate AI-sharing consent (`githubEvidenceConsent`), selected-repo metadata only as unverified supplementary prompt context (URLs/stars stripped), profile evidence refs unchanged; follow-up drafts stay GitHub-free | **Approved (owner brief, Phase 4 Step 1)** |

---

### D-01 — Modular monolith
- **Decision:** One Next.js App Router application; domain modules live inside it; no separate backend or message infrastructure.
- **Reason:** Single user, zero budget, minimal infrastructure; avoids operational complexity.
- **Consequences:** All server logic runs in route handlers/server code; scale-out and background processing rely on Vercel + external scheduler, not in-process workers. Adding Express/Redis/Kafka/microservices requires explicit approval and a new register entry.

### D-02 — MongoDB Atlas + native driver + GridFS
- **Reason:** Free tier, flexible document model, GridFS avoids paid object storage; native driver keeps dependencies light (no Mongoose/ODM).
- **Consequences:** Manual schema discipline and Zod validation at boundaries; manual connection caching in serverless; indexes/uniqueness must be defined explicitly (gmailMessageId per integration, active application per job).

### D-03 — Better Auth with a single admin account
- **Reason:** Open-source, TypeScript-native auth without paid providers; matches the private single-user model.
- **Consequences:** Better Auth owns its own collections (kept separate from app collections); OAuth (Gmail/GitHub) token handling is custom; no public signup flow to build. **Step 14 note:** package is not installed and no adapter is configured, so actual collection names/shape and the `userId` id type cannot be inspected yet — verification is a pending dependency of the auth module (DATABASE_SCHEMA §1.1/§2.2). **Amended by D-31 (2026-12-12):** a self-service email/password sign-up flow now exists (Better Auth built-in endpoint + `/signup` screen); the MongoDB adapter and auth collections are live.

### D-04 — Zero-investment constraint
- **Reason:** Owner wants no financial commitment.
- **Consequences:** Free-tier quotas/rate limits/outages are accepted risks; AI may be temporarily unavailable while non-AI features must keep working; **never silently upgrade to a paid tier** — any paid service needs explicit approval. **Step 14 note:** Atlas Free Cluster Backups are currently a billed private-preview subscription — **not selected**; manual dumps remain the baseline (DEPLOYMENT §10.1). No paid scheduler, APM, custom domain or storage upgrade is adopted.

### D-05 — Gmail sync design
- **Decision:** Initial sync of the last 15 days via message list/search; incremental sync via Gmail History API with a saved cursor; target cadence every 15 minutes; dedupe by unique message ID; track last successful sync; retry failures; controlled resync on expired history IDs; store minimal metadata, no attachments by default.
- **Reason:** Cheap, robust incremental sync that respects free-tier limits; Gmail is the authoritative message source.
- **Consequences:** Requires `emailSyncStates` + `syncRuns` collections; a scheduled external trigger (D-06); ambiguous matches always routed to manual review.

### D-06 — External free scheduler for 15-minute triggers
- **Decision:** Vercel Hobby Cron does not meet the 15-minute requirement; use an external free scheduler (or another approved free solution) to trigger Gmail sync.
- **Status:** Pending Validation — the 15-minute target must be validated against the chosen scheduler's actual free-tier limits **before implementation**; scheduler product and its endpoint-auth method are undecided.
- **Step 14 evaluation (not finalized):** cron-job.org is the best current external candidate (its service page advertises free execution up to 60×/hour and custom method/headers/body; terms are changeable). GitHub Actions scheduled workflows are a viable fallback. Vercel legacy Cron Jobs on Hobby are documented as **once per day** and are rejected as primary; Vercel Schedules (Beta) documents 15-minute Hobby cadence with jitter but is **not** a silent substitute for this approved decision — evaluating it requires owner approval and revalidation (INTEGRATIONS §8.3). UptimeRobot free is 5-minute but custom methods/headers are documented as Pro-only, so it is not selected as the trigger.
- **Consequences:** A secured, externally callable sync endpoint must exist; sync logic must be idempotent and safe to trigger repeatedly; 15 minutes remains a **target**, not a guaranteed interval.

### D-07 — AI provider abstraction, free tier only
- **Decision:** One provider-agnostic interface with pluggable free-tier cloud AI providers; no paid API, no automatic paid fallback.
- **Reason:** Free policies change; abstraction limits lock-in and allows graceful degradation.
- **Provider selected (Step 21, verified 2026-12-12):** **Groq free plan**, registry key `groq`, default pinned model `openai/gpt-oss-120b`, fixed endpoint `https://api.groq.com/openai/v1`. The central registry in `src/modules/ai/provider-config.ts` is the only place provider/model/limit values live; business logic receives normalized results and never provider-specific payloads. Official references: rate limits `https://console.groq.com/docs/rate-limits`, structured outputs `https://console.groq.com/docs/structured-outputs`, data handling `https://console.groq.com/docs/your-data`, terms `https://console.groq.com/docs/legal/services-agreement`.
- **Published free-plan limits for the pinned model (verified 2026-12-12):** 30 requests/minute, 1,000 requests/day, 8,000 tokens/minute, 200,000 tokens/day. The limits page also provides plan/account context, so these values are used only as a best-effort local gate; Groq remains authoritative and the UI displays the verification caveat. No number is treated as a capability guarantee.
- **Consequences:** quota exhaustion is a visible, non-fatal state; calls are logged metadata-only to `aiGenerations`; all prompts are grounded in verified data only; missing configuration disables AI without affecting non-AI features. D-26 evidence below must be rechecked before relying on changed provider terms.

### D-08 — No job-URL extraction in Release 1
- **Reason:** Avoids brittle scraping; manual entry/paste is reliable and free.
- **Consequences:** Users type/paste job descriptions; any future auto-extraction is a new, explicitly approved feature.

### D-09 — One active application per job (Release 1)
- **Reason:** Matches real single-user workflow; simplifies uniqueness and tracker logic.
- **Consequences:** DB uniqueness enforcement needed; re-applying to the same job later is a future consideration.

### D-10 — Follow-up rules
- **Decision:** First follow-up after 5 Bangladesh business days; second 7 business days after the first; maximum two; working days Sunday–Thursday; Friday and Saturday off; no public holiday calendar.
- **Reason:** Owner's working-week convention.
- **Consequences:** Business-day math utility needed; Gmail-based suppression (reply/rejection/interview) must run before any suggestion; anchor date for "day 0" is not yet specified (see D-21).

### D-11 — Explicit approval for all outgoing email
- **Decision:** No application or follow-up email is ever sent without explicit user approval; LinkedIn messages are generated for manual use only.
- **Reason:** Core product principle — user stays in control.
- **Consequences:** Send flow requires a review/approve step; `emailSendAttempts` idempotency; no auto-send cron jobs, ever.

### D-12 — Immutable submitted documents
- **Decision:** Approved/submitted documents become immutable snapshots referenced exactly by the application.
- **Reason:** Auditability — later CV edits must not alter what was actually submitted.
- **Consequences:** Version model in `documents`/`applicationArtifacts`; snapshot copy-on-submit; GridFS objects for submitted versions must not be overwritten.

### D-13 — Private single-user product
- **Reason:** Personal productivity tool; one configured administrator; no SaaS ambitions.
- **Consequences:** No signup/multi-tenancy/tenant isolation code; user-scoping discipline still applies (all queries filtered by user id).
- **Amended by D-31 (2026-12-12):** self-service sign-up now exists for account provisioning; the "no signup" clause no longer holds. Multi-tenancy/tenant isolation remain out of scope.

### D-14 — Google Stitch designs as visual source of truth
- **Decision:** The completed Stitch design system and 9 screen groups define the UI; approved screens are not casually redesigned.
- **Reason:** Design phase is finished; avoids inventing conflicting UI directions.
- **Consequences:** Tokens already live in `src/app/globals.css`; new UI must reuse them and the light-first, muted, minimal aesthetic.

### D-15 — shadcn/ui + Lucide adoption vs. current components
- **Issue:** The approved stack lists shadcn/ui and Lucide, but the repo ships hand-written Tailwind components and a custom SVG icon set (`src/components/icons.tsx`); neither package is installed.
- **Status:** Pending Validation until Step 15. The Step 15 owner instruction explicitly requires shadcn/ui and Lucide React, which resolves the direction for the foundation: local shadcn-style primitives (`Button`, `Input`, `Label`, `Card` using Radix Slot + CVA + `cn`) and `lucide-react` are now installed and used; the existing custom SVG icon set remains the shell's icon system (no wholesale rewrite of approved Stitch screens).
- **Consequences:** Migrating affects every shell component; keeping custom icons means documenting them as the approved icon system. Registry-generated shadcn components were not introduced; the locally written primitives follow the same API/conventions.

### D-16 — PDF/DOCX generation libraries
- **Status:** Pending Validation — open-source candidates not yet evaluated (must remain free/self-hosted; no paid conversion services).
- **Consequences:** Document module cannot be finalized; must support versioned output into GridFS.

### D-17 — OAuth token encryption at rest
- **Decision:** Integration credentials/tokens are encrypted at rest and never exposed to the frontend.
- **Status:** Approved. **Mechanism finalized and implemented (Step 22, 2026-12-12):** AES-256-GCM, key = SHA-256 of the server-side `APP_ENCRYPTION_KEY` env var (≥ 32 chars), 12-byte random IV + 16-byte auth tag, envelope `"v1:<base64url(iv|tag|ciphertext)>"`, stored alongside `integrations.encryptionMeta {alg: "AES-256-GCM", keyVersion: 1}`.
- **Consequences:** Requires a server-side encryption key in env vars; `keyVersion` is the rotation hook (bump the version and re-encrypt on read — the re-encryption pass itself is still PENDING). A wrong key or a tampered envelope throws and is mapped to `INTEGRATION_REAUTH_REQUIRED`, never to data. The key is never stored in MongoDB, logged, or sent to the client.

### D-18 — Testing strategy
- **Status:** Pending Validation — no test framework, script or CI exists (`package.json` has no test entry).
- **Consequences:** Until decided: lint (`npm run lint`) and type check (`npx tsc --noEmit`) are the only automated gates; never claim tests passed unless actually run.

### D-19 — Email send mechanism
- **Status:** Pending Validation — presumed Gmail API `users.messages.send` using the connected Gmail account, but not confirmed; SMTP/other approaches not discussed.
- **Consequences:** Affects OAuth scopes, `emailSendAttempts` design and the approval UI.

### D-20 — Notification/reminder delivery
- **Status:** Pending Validation — in-app notifications vs. external reminders undecided; the external scheduler (D-06) may be reused for reminder nudges.
- **Consequences:** Dashboard "upcoming follow-ups" works regardless; push/email notification design waits on this decision.

### D-21 — Follow-up anchor date
- **Issue:** Rules specify "first follow-up after 5 Bangladesh business days" but not day 0: submission date, last communication, or recruiter-contact date.
- **Status:** Proposed — needs owner confirmation before implementing the follow-up calculator.
- **Consequences:** Wrong anchor silently shifts every suggested follow-up date.

---

## Step 14 consolidation — new register entries

### D-22 — Security & data-protection baseline
- **Decision (Approved, consolidation only):** codify the already-approved invariants from AGENTS.md §3 and PROJECT_OVERVIEW §3/§8: server-only secrets/DB/API/AI calls; Zod validation at every boundary; `userId` scoping on every user-owned query; no email without explicit approval; AI grounding/no fabricated facts; token encryption at rest; no paid fallback. Adds **no new requirement**.
- **Reason:** make the non-negotiables discoverable in one register entry for implementation review; preserve historical context (they were approved earlier in AGENTS.md).
- **Consequences:** violations are architecture deviations, not style issues; detailed controls in [SECURITY.md](./SECURITY.md).

### D-23 — Gmail OAuth scope strategy
- **Decision (Approved for the Step 23 connect scope by the owner brief, 2026-12-12):** request only `https://www.googleapis.com/auth/gmail.readonly` at connect (needed for profile, 15-day backfill, History API sync and suppression checks). `gmail.send` is **not** requested in Step 23; it remains deferred to the delivery step together with D-19 and would be added incrementally at the first user-approved send.
- **Reason:** least privilege; send permission is unnecessary for sync. Google classifies `gmail.readonly` as **restricted** (verified against current official docs at implementation), so verification/security-assessment posture applies regardless (D-27 remains open).
- **Consequences:** one extra consent prompt at first send in the later delivery step; until then the app cannot send mail even accidentally. The callback additionally verifies the granted scope actually contains `gmail.readonly` before storing anything.
- **PKCE note (Step 23 research):** Google's web-server (confidential client) flow parameters do not include `code_challenge`; PKCE is documented for client-side/desktop public clients. Step 23 therefore protects the exchange with the client secret, the exact registered redirect URI, and the signed one-time state cookie instead of sending a PKCE challenge Google does not list for this flow.

### D-37 — Gmail sync lifecycle choices (Step 23)
- **Decision (Step 23):**
  1. **Disconnect** revokes the access token at Google (best effort), clears token material, and sets `status: reauth_required`, but retains the minimal `communications` cache and the `emailSyncStates` cursor so reconnecting the **same** account resumes idempotently without a duplicate backfill.
  2. **Different-account reconnect** (profile email differs from `config.gmail.emailAddress`) deletes that user's cached communications, sync state, and sync runs before the new connection is stored — one account's mail never survives into another account's session.
  3. **Sync lock TTL is 10 minutes** (the §3.11 proposal, now adopted); stale locks self-expire; a contended manual sync returns `202`/`skipped` and records a skipped run.
  4. **Message fetches use `format=metadata`** (headers + snippet). Bodies and attachment bytes are never requested or stored; attachment metadata is collected only if a payload carries MIME parts (Gmail metadata responses normally carry none, so `attachmentMeta` is usually empty). Labels are inspected transiently (`SENT` → outbound) and **not stored**, per §3.7/INTEGRATIONS §3.10 minimization.
  5. **Cursor safety:** initial sync stores the profile `historyId` baseline captured before listing; incremental sync advances only after every collected history page was processed; an expired cursor (`404`) triggers a bounded 15-day resync in the same run, deduped by the unique index.
- **Reason:** these choices close the §3.7/§3.11 PENDING values with the smallest behavior that keeps dedupe, cursor integrity, and account privacy guarantees.
- **Consequences:** `gmail.send` (D-19), scheduling (D-06/Step 24), retention pruning, and AI-assisted matching remain future decisions; Gmail content stays out of AI packs.

### D-24 — GitHub permission model
- **Issue:** public repo listing needs no OAuth scope; private repo metadata via OAuth App requires the broad `repo` scope, while a GitHub App offers fine-grained, per-repository read access.
- **Decision (Approved by owner, 2026-12-12, Step 22):** **OAuth App with zero scope at connect, plus an explicit `repo` opt-in for private repositories** — i.e. the documented fallback rather than the GitHub App. Two separate consents: `GET /connect?access=public` sends **no `scope` parameter at all**; `GET /connect?access=private` (the "Grant private access" action) sends `scope=repo`.
- **Reason (owner):** simpler setup, one less app to maintain, and private access stays a deliberate second action; the broadness of `repo` is acceptable because it is only ever requested on explicit opt-in and the token is never used for writes.
- **Consequences:** the stored `scopes` array is the *granted* set (GitHub may silently carry an older grant into a later flow), and private visibility requires **both** `config.github.privateAccess === true` (this connection asked for it) **and** `scopes` containing `repo`. Re-running a *public* connect clears `privateAccess`, so an inherited grant is never treated as fresh consent. Consent for private repos remains mandatory (PROJECT_OVERVIEW §4E). No repository write/clone/content access exists anywhere in the codebase.

### D-25 — `aiGenerations` metadata only
- **Decision (Approved; implemented Step 21):** store provider, model, purpose, outcome, subject, input hash, evidence refs, provider-reported usage/latency and sanitized error messages — **not** full prompt or response bodies. Generated content of record already lives in `jobs.analysis` / `applicationArtifacts` working copies and versions.
- **Reason:** avoid duplicating S2 personal data and consuming limited free-tier storage for no query pattern.
- **Consequences:** failure debugging is limited to metadata and error messages; restoring full payload logging later is a new retention decision. Usage insertion is best-effort and never fails an otherwise completed AI operation.

### D-26 — AI provider privacy due-diligence gate
- **Status:** Evidence recorded for Groq on **2026-12-12**; implementation and mocked tests may proceed. Real personal data may be sent only when a free-plan API key is configured server-side **and** the D-34 consent has been granted. No live Groq call was executed during Step 21 verification.
- **Evidence:**
  1. **Retention/training:** Groq's “Your Data” page states inference inputs/outputs are not retained by default, temporary troubleshooting/abuse logs may be kept for up to 30 days, and zero-data-retention is available (not claimed as enabled here). The Groq Services Agreement §4.2 states customer data is not used to train or fine-tune models.
  2. **Free-plan applicability:** Groq publishes free-plan rate limits and structured-output support at the official URLs recorded under D-07. The rate-limit page's plan/account context means the exact organization limits must still be confirmed in the owner's Groq settings before operational use.
  3. **Jurisdiction/reputation:** Groq is the identified commercial operator behind `api.groq.com`; no jurisdiction-specific privacy guarantee is claimed beyond the linked official terms and data-handling documentation.
  4. **Pinned endpoint:** `https://api.groq.com/openai/v1` is a fixed registry constant; request input cannot select a host.
  5. **Rejected alternative:** Google Gemini's unpaid-service terms were not selected for CV/profile text because the official terms address improving Google products/ML models for unpaid services and warn against submitting sensitive/confidential/personal information to those services.
- **Consequences:** no claim of private/non-retained processing beyond the evidence above; provider terms must be rechecked if the registry model/provider changes. D-34 consent and data minimization remain mandatory even where provider terms are favorable.

### D-27 — Google consent-screen publishing status
- **Issue:** Testing mode avoids verification effort but refresh tokens reportedly rotate every 7 days (≤100 users); production publishing requires verification, privacy policy/domain proof, and restricted-scope server storage/transmission can require a security assessment.
- **Status:** Proposed — owner decision plus verification against current Google documentation required before real Gmail data flows.
- **Consequences:** affects sync reliability (re-login cadence), compliance posture and possible cost; personal-use status is not assumed exempt.
- **Amended by first live connect (2026-12-16):** deploying with the consent screen left in Testing produced Google's `Error 403: access_denied` (“app is currently being tested… only developer-approved testers”) on the owner's own account — confirming Testing mode admits only listed test users (`README.md` “OAuth setup” and INTEGRATIONS §3.2 now carry the step-by-step fix). Interim operating posture: stay in Testing and add the owner's Google account under **Audience → Test users** (same project as `GMAIL_OAUTH_CLIENT_ID`); accept the 7-day refresh-token expiry / weekly reconnect surfaced as `reauth_required`. Publishing + verification (incl. possible assessment for the restricted `gmail.readonly` scope) remains the permanent-removal path and is still an open owner decision/cost gate.

### D-28 — Admin provisioning and account recovery
- **Decision (Proposed):** one-time local server-side seed of a single admin with a generated strong password; no public signup; manual owner password reset (no self-service email reset in Release 1, since the app has no independent mail-sending identity); sign-out-all-devices and revocation available.
- **Reason:** private single-user tool; avoids new email scopes/providers and public attack surface.
- **Status:** needs owner decision; D-03 verification of Better Auth APIs required at implementation.
- **Amended by D-31 (2026-12-12):** self-service email/password sign-up is now the primary provisioning path; the bootstrap seed script remains as a fallback. Manual owner password reset (no self-service email reset) is unchanged.

### D-29 — Scheduler endpoint authentication
- **Decision (Proposed):** `Authorization: Bearer <SYNC_TOKEN>` with timing-safe comparison; optional `X-Sync-Timestamp` + HMAC-SHA256 for replay protection; no IP allowlisting (rotating scheduler IPs).
- **Reason:** a leaked token can only trigger sync (no data read/send), and the single-flight DB lock makes duplicate triggers harmless.
- **Status:** needs owner approval; coupled to D-06 final scheduler choice.

### D-30 — `documents` schema extension for the Document Library (Step 20)
- **Decision (Approved):** three minimal additions to `documents` (DATABASE_SCHEMA §3.5/§5.5), plus two partial indexes:
  1. `kind` enum gains **`upload`** — the existing enum (`master_cv|artifact_export`) had no value for generic library files.
  2. nullable **`replacedBy: ObjectId?`** — set on a superseded row pointing at its successor; `null`/absent = current version. This reuses the approved Master CV append-only pattern (W9.5: a replacement is always a new row, bytes are never overwritten) instead of introducing a second versioning system; version numbers are derived from the chain.
  3. nullable **`applicationId: ObjectId?`** → `applications._id` — soft document→application association; the pointer lives only on the document row, so deleting either side never leaves dangling data on the other. Allowed for `kind = upload` only (the Master CV stays a global baseline).
  4. Partial indexes `idx_doc_user_application` (`{userId, applicationId}`, `{applicationId: {$exists: true}}`) and `idx_doc_replaced_by` (`{userId, replacedBy}`, `{replacedBy: {$exists: true}}`).
- **Reason:** reported as an exact schema gap before implementation and approved by the owner during Step 20. Without `kind = upload` there is no legal row for a library upload; without `replacedBy` there is no way to express "current version" or walk history; without `applicationId` the required application association would need a second source of truth.
- **Consequences:** rename uses the existing `originalName` (no schema change); classification update (`kind`) is **not** schema-legal and is reported as N/A; the job reference for a linked document is derivable via `applicationId → applications.jobId` (no `jobId` field added).

### D-31 — Self-service email/password sign-up enabled
- **Decision (Approved, owner 2026-12-12):** `emailAndPassword.disableSignUp` flipped from `true` to `false` in `ai-powered-job-application-server/src/auth/index.ts`, and a public `/signup` screen (`src/app/signup/page.tsx` + `src/components/auth/signup-form.tsx`) registers name/email/password through Better Auth's built-in `/sign-up/email` endpoint (already routed via `/api/auth/[...all]`). Users are stored by the MongoDB adapter in Better Auth's `user`/`account` collections. Sign-up creates the session automatically and redirects into the app. Password rules unchanged (min 12, max 128).
- **Amends:** D-13 and D-28's "no public signup" clauses — self-service registration is now available as the primary provisioning path (the local `scripts/bootstrap-admin.mjs` seed remains as a fallback). The product stays single-user in intent: **no multi-tenancy, no tenant isolation**; `userId` scoping discipline is unchanged.
- **Reason:** the owner must be able to create their own account through the UI and then sign in, instead of relying on a server-side seed script.
- **Consequences:** anyone with the deployment URL can register an account (mitigated by Better Auth's built-in sign-up rate limiting — SECURITY §2.7; residual risk noted in SECURITY §2.2). The "sign-up disabled at the framework level" control in SECURITY §2.2/TECHNICAL_BLUEPRINT no longer holds and was updated. Re-closing registration = set `disableSignUp: true` again (one line). Self-service password-reset email is still out of scope (D-28).

---

### D-32 — GitHub repository cache: Step 22 schema extension + lifecycle rules
- **Decision (Step 22, additive — no previously approved decision overridden):**
  1. **Five new columns** on `githubRepositories` (DATABASE_SCHEMA §3.10): `topics: String[]`, `isFork: Boolean`, `isArchived: Boolean`, `defaultBranch: String?`, `githubUpdatedAt: Date?`. All are provider-supplied display/filter metadata; none is required, so the existing documents remain valid with no migration.
  2. **One new index** (§5.10): `idx_github_repo_list {userId: 1, fullName: 1, _id: 1}` for the ordered list walk + keyset pagination. The two approved indexes are unchanged.
  3. **Sync semantics:** rows are upserted by `(userId, githubId)` with one shared `lastSyncedAt` per run; `$setOnInsert` owns `selected: false` and `$set` never mentions `selected`/`selectedAt`, so an explicit evidence selection survives every refresh. Rows the provider no longer returns are **kept** and surfaced as *stale* (`row.lastSyncedAt < integrations.lastSuccessAt`), never auto-deleted.
  4. **Disconnect keeps the cache** (implements the documented §4.7 default): the `integrations` row is deleted, `githubRepositories.integrationId` is nulled, and the cached list + selections stay readable (`connected: false`). A best-effort `DELETE /applications/{client_id}/token` revokes the token at GitHub first; a revocation failure never blocks the local teardown.
  5. **Account switch clears the cache:** if a callback authenticates a *different* GitHub account id than the stored `config.github.githubId`, all of that user's cached rows are deleted first — one account's private repository names must never survive into another account's session.
  6. **Evidence boundary:** `getSelectedGitHubEvidence()` returns only `selected` rows (private rows require an active `repo` grant), marks the payload `untrustedSource: true`, sanitises control characters out of provider text, and returns an empty list when GitHub is not connected. It performs **no AI provider call** — it is the boundary a later AI step consumes.
- **Reason:** the approved UI (Google Stitch) shows fork/archived/topic/default-branch context in the repository selector, and keyset paging needs a stable third sort key; the lifecycle rules are required to make "selection survives sync" and the disconnect/account-switch privacy behaviour explicit rather than implicit.
- **Consequences:** documents written by earlier steps stay valid (additive only); `selected` is only ever written by an explicit `PATCH`; the extra index costs a small write overhead on a ~10²-row single-user collection; stale rows are visible in the UI instead of silently vanishing.

---

### D-33 — Match-score weights (adopted W2.8 proposal)
- **Decision (Approved by owner, Step 21):** the model returns four 0–1 sub-scores; the server alone computes `overallMatch = round(100 × (0.40·skillMatch + 0.25·experienceRelevance + 0.20·projectEvidence + 0.15·qualificationCoverage))`, clamped to 0–100. The stored method identifier is `weighted_v1`.
- **Reason:** a fixed, transparent formula prevents the provider/model from silently changing the displayed score between calls and makes the calculation testable.
- **Consequences:** every score is labeled an estimate and shown with the breakdown plus `MATCH_SCORE_LIMITATIONS`. The weights are an adopted product proposal, not an empirically validated measurement model.

### D-34 — One-time explicit AI consent gate
- **Decision (Approved by owner, Step 21):** before any external AI processing, the user must accept a one-time, server-owned disclosure naming the provider/model, data categories sent, data categories never sent, free-tier limitations and revocation path. Consent is recorded server-side under `integrations.config.consent {grantedAt, version, provider}` for `provider = ai:<name>`; `AI_CONSENT_VERSION = "2026-12-12"`. AI endpoints return `403 AI_CONSENT_REQUIRED` until the current version is granted. Consent is revocable in Settings; revocation immediately blocks further AI calls. Stored analysis remains readable, but regeneration/generation requires consent again.
- **Check order:** configured provider → current consent → ownership/preconditions → persisted provider backoff → best-effort local quota gate → provider call. This avoids leaking job existence to a non-consenting caller and ensures no payload is transmitted before consent.
- **Consequences:** the client renders server-provided disclosure strings verbatim and never constructs a prompt. A material disclosure change requires bumping the consent version and obtaining fresh consent.

### D-35 — Job-analysis schema additions and capped history
- **Decision (Approved by owner, Step 21):** additively extend the §3.2 `jobs.analysis` object with `analysisId` (`ana_<16 hex>`), `overview {summary, keyRequirements[]}` and `recommendations {strategy, priorityActions[], tailoringAngles[], avoidClaims[]}`. Add `jobs.analysisHistory[]`, newest first and capped at 10 entries; the latest result remains in `jobs.analysis`. Analysis saves do not bump `jobs.updatedAt`, preserving it as the job-edit optimistic-concurrency token.
- **Reason:** the approved §3.2 flat shape had no stable public analysis identifier, overview, recommendations or retained regeneration history.
- **Consequences:** identical input hashes can be served from the latest stored analysis without spending quota; explicit regeneration creates a fresh result and moves the previous latest into history. Lookup by `analysisId` covers latest plus history and remains user-scoped.

### D-36 — AI timeout values
- **Decision (Step 21):** adopt the INTEGRATIONS §5.5 proposal values in the central provider registry: 30 seconds for job analysis and 60 seconds for artifact generation. Timeouts are normalized to `AI_TIMEOUT` and are not automatically retried.
- **Consequences:** provider/model changes can adjust timeouts centrally without touching business logic; the values remain operational choices, not provider guarantees.

### D-38 — External scheduler pattern for Gmail sync (Step 24)
- **Decision (Approved, Step 24):** implement the provider-agnostic endpoint `POST /api/v1/internal/scheduled/gmail-sync` authenticated solely by `Authorization: Bearer <SYNC_TOKEN>` (server env, timing-safe comparison) and document **cron-job.org** as the recommended free scheduler after verifying its official FAQ on 2026-12-12: entirely free, no stated job-count limit (fair use), executions every minute (≫ the 15-minute target), arbitrary custom headers and POST bodies supported, requests time out after **30 seconds**, execution history retained 2 days, jobs auto-disable after >25 consecutive failures, and **no punctuality/reliability guarantee**. Creating the cron-job.org account/job (every 15 minutes, POST, Authorization header) is a manual owner setup step.
- **Alternatives considered:** GitHub Actions scheduled workflows (free minutes, ≥5-minute cron, but requires a GitHub repo — this workspace is not one — and consumes Actions minutes); UptimeRobot free (custom HTTP methods are Pro-only per prior research); Vercel Hobby Cron (daily-only — rejected under D-06).
- **Consequences:** the 30-second scheduler timeout means a long initial sync may be cut off mid-run; the per-account lock + advance-only-after-processing cursor + dedupe make the next tick resume safely (documented limitation). No paid scheduler/tier is introduced or required (D-04); manual sync remains the fallback.

### D-39 — Follow-up anchors, approval binding, and send state machine (Step 24)
- **Decision (Step 24):** (1) Anchors (resolving D-21): sequence 1 anchors on `applications.submittedAt` (fallback `createdAt`); sequence 2 anchors on the actual first-send instant. Business-day math uses Asia/Dhaka calendar dates (Sun–Thu working, Fri/Sat excluded, no holidays in R1). (2) Approval binds an exact artifact version: approving appends/reuses an `approved` artifact version and inserts a `pending` `emailSendAttempts` intent (`sendKey = applicationId:artifactId:recipientNormalized:nonce`, unique) capturing recipient, subject, body hash, version, and sequence. Editing the working copy, changing the recipient, or re-approving different content invalidates/supersedes the intent. (3) Sending is a separate explicit action that atomically claims `pending → sending` (additive state), verifies hash/recipient/eligibility/scope, and calls Gmail `messages.send` exactly once per claim. Definite rejections → `failed`; network/5xx/invalid-response uncertainty → `unknown`, which is **never retried** and must be reconciled against Gmail Sent mail (`unknown → sent|failed` only). (4) `gmail.send` is requested incrementally at first send attempt via `include_granted_scopes` (D-19 mechanism now implemented; sending itself still requires D-11 approval + explicit send action).
- **Consequences:** `emailSendAttempts` gains additive fields (`sequence`, `version`, `contentHash`, `threadId`, `claimedAt`) and the `sending` state (DATABASE_SCHEMA §3.8); approval validity is derived from hash equality, so Studio/manual edits after approval automatically require re-approval; Gmail acceptance is reported as accepted, never inbox delivery.

### D-40 — Dashboard metrics, ranges, and derived activity (Step 25)
- **Decision (Step 25):** (1) Current-state metrics are all-time counts over live rows: in-progress = `applied+assessment+interview`, awaiting-response = `applied+assessment`, not-yet-submitted = `saved+preparing+ready_for_review`; status breakdown covers all nine approved statuses and is labeled current-state, never a historical snapshot. (2) Period metrics use Asia/Dhaka calendar ranges `[from, toExclusive)`: submissions by `submittedAt` (fallback first applied-family history instant), job collection by `createdAt`, and interview/offer/rejection counts from status-history transitions inside the range. Conversion rates are `100 × period outcome events / period submissions`, or `null` when submissions are zero. Series bucket daily (≤14d), weekly (≤366d), or monthly (longer/custom) with zero-filled Dhaka buckets. (3) Recent activity is a **derived read model** over real timestamped records and append-only histories (job/application/recruiter/document creation, status transitions, recruiter verification, artifact generation, follow-up draft/approval/send) merged newest-first with keyset pagination — no `activityLogs` writes were added in Steps 16–24, and no events are reconstructed from current state. (4) Follow-up overview reuses the Step 24 eligibility service verbatim; dashboard code never recalculates eligibility or sends mail.
- **Consequences:** one new partial index `idx_app_user_submitted` (DATABASE_SCHEMA §5.3); dashboard aggregations filter `userId` first; historical events before their records were hard-deleted cannot appear in the derived feed (documented limitation); a future verified `activityLogs` writer remains optional.

### D-41 — Public sign-up disabled in production; bootstrap-only first account
- **Decision (Approved, owner brief — Phase 2 Step 2):** `emailAndPassword.disableSignUp` is now driven by the pure server policy `isSignUpDisabled(env.NODE_ENV)` (`server/src/auth/signup-policy.ts`): `true` when `NODE_ENV=production`, `false` in development/test. The gate is at the Better Auth framework level (`/sign-up/email` is rejected), not just hidden UI; the `/signup` screen also withholds the form and the login page hides its sign-up link in production. **Supersedes D-31 for production only** — D-31's local-development self-provisioning path is preserved. Existing accounts and sign-in are unaffected.
- **First production account:** created out-of-band by `scripts/bootstrap-admin.mjs` run by the operator from a trusted shell with direct MongoDB credentials. Production runs require the exact transient `ALLOW_PRODUCTION_BOOTSTRAP=bootstrap-single-admin`, do not load `.env.local`, and the script refuses to create any account once a user exists (single-user invariant). The confirmation variable is deliberately **not** in the app env schema — the running app never reads it, so it cannot become a client- or runtime-controlled sign-up bypass. No secret may be committed; operators unset `ADMIN_SEED_*`/`ALLOW_PRODUCTION_BOOTSTRAP` afterwards.
- **Reason:** this is a private single-user tool; D-31 left registration open to anyone with the deployment URL.
- **Consequences:** production relies on the bootstrap script for initial provisioning (documented in SECURITY §2.2 / DEPLOYMENT / client `.env.example`); a deployment that runs with a non-production `NODE_ENV` would re-enable sign-up, so `NODE_ENV=production` on the platform (Vercel default) is a hard deployment requirement.

### D-42 — Recruiter verification: evidence-only `verified_work_email`; `stale` removed
- **Decision (Approved, owner brief — Phase 2 Step 4):** (1) `verified_work_email` is set **only** by the server-side evidence path `recordConfirmedContact`, invoked from `recordSentSideEffects` when a follow-up send is confirmed (Gmail acceptance or Sent-folder reconciliation) AND the confirmed recipient exactly matches the recruiter's recorded `emailNormalized`. The same path advances `lastContactedAt` (monotonic) and appends an append-only history row. PATCH can never set it (contract enum narrowed to `unverified|user_confirmed`; service guard retained as defence in depth). Drafts, approvals, and page opens never touch either field. (2) The `stale` status is **removed** from `RECRUITER_VERIFICATION_STATUSES`/labels (PATCH/list filters/badge styles): no staleness rule exists, so the state could never be set truthfully. Verified safe at implementation time: the live DB contained **zero** recruiter documents, so no stored row uses the removed value. (3) The static outreach demo (`/recruiters/[id]/outreach`, `recruiter-outreach.tsx`, `lib/recruiters.ts`) is **deleted** — general outreach sending is not implemented; the supported send path remains the follow-up composer (explicit approval + explicit send, D-11).
- **Consequences:** `lastContactedAt` is now truthful but populated only by confirmed follow-up sends (inbound Gmail matches do not stamp it — a deliberate narrower truth); a send to an override address different from the recruiter's recorded email neither verifies nor stamps the recruiter. Reintroducing `stale` requires an approved staleness rule + evidence mechanism.

### D-43 — Document category, GridFS orphan sweep, DOCX preview decision
- **Decision (Approved, owner brief — Phase 2 Step 5):** (1) **Additive `category`** on `documents` rows: `master_cv|tailored_cv|cover_letter|other`, stored only for `kind = upload` (Master CV is kind-derived; legacy uploads without the field read as `other` — **no migration/backfill**, lazily authoritative). Settable at upload (form field), via PATCH (uploads only, family-synced), inherited by replacements, and filterable server-side (`GET /documents?category=`). The UI's filename heuristics are deleted. (2) **Orphan sweep:** operator-run `cleanupOrphanedGridFsFiles` + `scripts/cleanup-orphaned-files.ts` (tsx; dry-run unless `--apply`). A file is a candidate only when **no** document row references it AND it is older than the grace window (`--grace-hours` > `GRIDFS_ORPHAN_GRACE_HOURS` > 24h). Referenced files are never deleted in any mode; the running app never sweeps automatically. (3) **DOCX preview remains download-only by design:** no safe zero-cost server-side DOCX→view converter exists in this stack, and rendering uploaded DOCX as HTML client-side would execute attacker-shaped markup — uploaded content is never rendered unsafely. PDF stays inline (authenticated, `nosniff`, private/no-store).
- **Consequences:** category is authoritative for new rows; pre-D-43 uploads classify as `other` until the owner re-categorizes them via PATCH (no destructive migration — rule 6 of the brief). Orphan cleanup requires an operator action (documented runbook in the script header); `503 + pendingFileCount` delete reports now have a remediation path.

### D-44 — AI model allowlist, description cap, project-URL exclusion
- **Decision (Approved, owner brief — Phase 3 Step 2, hardening D-07):** (1) Each provider config carries `allowedModels` (Groq: only `openai/gpt-oss-120b`); `resolveAiProviderConfig` returns null (→ `AI_NOT_CONFIGURED`) for any `AI_MODEL` outside the list — no silent paid/unapproved selection, ever. (2) Job descriptions are truncated to 15,000 chars in `prompts.ts` with an explicit `[...description truncated...]` marker (evidence refs are profile paths and unaffected). (3) `projects[].url` is removed from prompt packs (contact details and personal links were already excluded).
- **Consequences:** adding a future free model is a one-line registry change + test; an operator misconfiguration of `AI_MODEL` now fails closed (AI off, app unaffected) instead of risking metered usage.

### D-45 — Job-analysis truthfulness: validated evidence refs, requirement classification, gap semantics, consistency notes
- **Decision (Approved, owner brief — Phase 3 Step 3 targeted fixes):** (1) Every `evidenceRef` in a job analysis is resolved server-side against the actual prompt profile pack (`resolvePromptEvidenceRef`): format must be `profile:<path>` and every segment/index must exist and be non-empty; relevant projects must cite `profile:projects.<index>…`. Failures enter the existing bounded flow (one re-ask with field-path issues → `AI_INVALID_OUTPUT` 502, nothing persisted) — refs are never silently rewritten. (2) Requirements/missing skills carry `importance: required|preferred` in the model schema (prompt: `required` only when the posting supports a mandatory reading); pre-D-45 stored analyses normalize to `unclassified` at the DTO layer — classification unavailable, never invented; history remains readable. (3) `qualificationGaps` are normalized to the `Evidence needed:` prefix at persistence (idempotent) so gaps can never masquerade as verified facts. (4) `consistencyNotes` are computed deterministically at DTO time (e.g. high skill score + many missing skills) and rendered as warnings; sub-scores and the D-33 overall are never altered.
- **Consequences:** analyses generated before this change stay readable but classification-less until regenerated; evidence-pack hashing is unchanged (validation is against the same pack that was hashed/sent).

### D-46 — Application Studio hardening + plain-text export
- **Decision (Approved, owner brief — Phase 3 Step 4):** (1) `saveArtifactVersion` validates client-claimed `evidenceRefs` against the user's actual prompt profile pack (invalid → `400` with `details.invalidEvidenceRefs`, nothing appended). Generated artifact *content* carries no citation fields by schema design, so generation-time grounding remains prompt-enforced (verified-data-only rules + placeholders) — stated honestly, not overstated. (2) Section improvement keeps the **requested** heading (model-returned renames ignored). (3) Application-email generation now receives linked-recruiter context (name/designation/company only), matching its prompt rules. (4) Artifacts gain a plain-text download (`GET /api/v1/ai/artifacts/:id/export`, authenticated, ownership-scoped, `text/plain` attachment from validated structured content). **PDF/DOCX generation remains unsupported**: no approved rendering library exists in this stack (D-16 pending) and hand-rolled document writers were rejected as unsafe/low-quality; `artifact_export` document kind stays reserved/unused.
- **Consequences:** Studio drafts are editable/versioned exactly as before (draft versions only — no approve action in Studio; approval+send live exclusively in the follow-up flow); nothing sends from generation or save.

### D-47 — GitHub evidence: separate AI-sharing consent, supplementary-only context
- **Decision (Approved, owner brief — Phase 4 Step 1):** `getSelectedGitHubEvidence()` is now consumed by job analysis and Studio generation ONLY when the user has separately granted `githubEvidenceConsent` (versioned record in the AI provider state; managed via `POST /api/v1/ai/github-evidence-consent` and the Integrations toggle). GitHub OAuth scopes (incl. private `repo` access) and the main D-34 AI consent never substitute for it. Items are stripped to repository/name/description/language/topics/private-flag (no URLs, stars, tokens, source code) and rendered as a distinct **unverified supplementary** prompt section: allowed uses are relevance hints, user-confirmation questions, and advising the user to add verified profile details — never claims of experience, employment, skills, achievements or metrics. No `github:` evidence-reference namespace: no structured output field consumes GitHub citations (`matchedSkills`/`relevantProjects` remain profile-ref-validated), so GitHub context cannot bypass D-45 validation. Follow-up draft generation stays GitHub-free.
- **Consequences:** accepted limitations documented — no global GitHub-account uniqueness (single-user product), disconnect retains cached metadata hidden per D-32 (no purge feature), stale rows retained-and-flagged. Live OAuth verification remains an owner-operated step (see IMPLEMENTATION_STATUS §27 sequence).

---

## Rejected alternatives and reasons (preserved for historical context)

| Alternative | Reason for rejection | Governing decision |
|---|---|---|
| Public signup / multi-tenant SaaS | Product is private, single-user (the "no public signup" clause was later amended by D-31 for owner self-provisioning; multi-tenancy itself remains rejected) | D-13, D-31 |
| Separate Express backend, microservices, Redis, Kafka, paid queues | Unnecessary infrastructure; violates zero-investment and modular-monolith choice | D-01 |
| Automated job-URL scraping/extraction | Brittle and unnecessary; manual paste is reliable | D-08 |
| Vercel Hobby Cron as the 15-minute trigger | Documented Hobby cron cadence is once per day | D-05/D-06 |
| Vercel Schedules Beta as silent replacement | Beta feature; would change approved direction — requires explicit owner approval and revalidation | D-06 (Step 14) |
| UptimeRobot free as authenticated POST trigger | Custom HTTP method/headers documented as Pro-only | D-06 (Step 14) |
| Full Gmail / `gmail.modify` / `gmail.labels` scopes | Scope minimization; restricted scope increases verification/assessment burden | D-23 |
| Automatic email sending of any kind (incl. follow-ups) | Core product principle — explicit approval required | D-11 |
| Paid AI fallback / automatic provider upgrade | Zero-investment constraint | D-04 |
| Paid Atlas backups, paid APM, paid scheduler, custom domain by default | Zero-investment constraint; optional only with explicit approval | D-04 |
| Self-service password-reset email | No independent mail-sending identity in R1; manual reset instead | D-28 (Proposed) |
| Soft deletion / trash-and-restore | No product requirement; audit snapshots and append-only logs cover history | DATABASE_SCHEMA §1.6 |
| Server-side fetching of job/LinkedIn URLs | No scraping in R1; also removes SSRF vector | D-08, SECURITY §6.10 |
| Silently migrating to shadcn/ui + Lucide | Package not installed; owner decision pending | D-15 |
| Re-application to same job after terminal status | Deferred future consideration, not rejected outright | D-09 |

---

## Step 14 change log

| Date | Change |
|---|---|
| 2026-12-07 | Added D-22 (Approved consolidation of security baseline), D-23–D-29 (Proposed/Pending as labeled), Step 14 notes on D-03/D-04/D-06/D-07, rejected-alternatives table. No previously approved decision was overridden; all new proposals require owner confirmation or validation. |

---

## Step 20 change log

| Date | Change |
|---|---|
| 2026-12-11 | Added D-30 (Approved): `documents` schema extension — `kind` += `upload`, nullable `replacedBy` + `applicationId`, partial indexes `idx_doc_user_application` / `idx_doc_replaced_by`; reflected in DATABASE_SCHEMA §3.5 and §5.5. Gap was reported with the exact smallest compatible change and approved by the owner before implementation. No previously approved decision was overridden. |

---

## Sign-up enablement change log

| Date | Change |
|---|---|
| 2026-12-12 | Added D-31 (Approved by owner): self-service email/password sign-up enabled — `emailAndPassword.disableSignUp: false` in `server/src/auth/index.ts` plus a `/signup` screen (`signup/page.tsx`, `signup-form.tsx`); login page now links to it. Amends the "no public signup" clauses of D-03/D-13/D-28; SECURITY §2.2, PROJECT_OVERVIEW §1/§8 and TECHNICAL_BLUEPRINT auth notes updated to match. Multi-tenancy/tenant isolation remain rejected (D-13). |

---

## Step 22 change log

| Date | Change |
|---|---|
| 2026-12-12 | **D-24 resolved (Approved by owner):** OAuth App with **zero scope at connect** + explicit `repo` opt-in for private repositories (the documented fallback, chosen over the GitHub App); body rewritten with the two-consent rule and the "inherited grant is never fresh consent" consequence. **D-17 mechanism finalized:** AES-256-GCM `v1:` envelope keyed from `APP_ENCRYPTION_KEY`, `keyVersion` rotation hook, fail-closed decryption → `INTEGRATION_REAUTH_REQUIRED` (DATABASE_SCHEMA §7.4 updated). **Added D-32 (Step 22, additive):** `githubRepositories` gains `topics`/`isFork`/`isArchived`/`defaultBranch`/`githubUpdatedAt` plus the `idx_github_repo_list` index, and the cache lifecycle rules (selection survives sync, stale rows retained, disconnect keeps cache + selections while revoking at GitHub, different-account reconnect clears the cache, selected-only untrusted-source evidence boundary). Reflected in DATABASE_SCHEMA §3.9/§3.10/§5.10/§7.4. No previously approved decision was overridden. |

---

## Step 21 change log

| Date | Change |
|---|---|
| 2026-12-12 | **D-07 provider selected:** Groq free plan (`openai/gpt-oss-120b`) behind the provider abstraction; published limits and official references recorded with verification date. **D-26 evidence recorded** for Groq retention/training terms and pinned endpoint; Gemini unpaid-service terms rejected for profile/CV personal data. **D-25 approved/implemented:** `aiGenerations` remains metadata-only. **Added D-33:** adopted W2.8 match-score weights (`weighted_v1`). **Added D-34:** one-time explicit AI consent gate, versioned server-side and revocable in Settings. **Added D-35:** additive `jobs.analysis` fields plus capped `analysisHistory[]`. **Added D-36:** adopted 30 s analysis / 60 s generation timeouts. No paid fallback or local AI was introduced.

---

## Step 23 change log

| Date | Change |
|---|---|
| 2026-12-12 | **D-23 resolved for the connect scope (Approved by owner brief):** Gmail connects with `gmail.readonly` only (restricted scope; verification posture unchanged, D-27 open); `gmail.send` stays deferred to D-19/delivery. **Added D-37:** Gmail disconnect/cache lifecycle (revoke + clear tokens, retain cache/cursor for same-account reconnect, clear on different-account reconnect), adopted 10-minute sync-lock TTL, metadata-only fetches with transient label use, and cursor-safety rules (profile baseline for initial sync, advance-only-after-processing for incremental, bounded resync on expired cursor). Google PKCE-not-applicable finding for the confidential web-server flow recorded under D-23. No scheduler, sending, or paid service was introduced. |

---

## Step 24 change log

| Date | Change |
|---|---|
| 2026-12-12 | **D-06 scheduler pattern approved/implemented:** protected `POST /api/v1/internal/scheduled/gmail-sync` (Bearer `SYNC_TOKEN`, timing-safe) running the existing Step 23 sync for every connected account; **D-38** records cron-job.org's verified free pattern (every-minute POST, custom headers, 30 s timeout, fair-use/no SLA — manual owner setup, no paid tier). **D-19 implemented:** Gmail `users.messages.send` behind explicit exact-version approval + separate explicit send (D-11 unchanged), with incremental `gmail.send` authorization at first send. **D-21 resolved by D-39:** seq-1 anchor `submittedAt`, seq-2 anchor first-send instant, Asia/Dhaka Sun–Thu business days; approval binds exact artifact version/hash via pending `emailSendAttempts` intents, additive `sending` claim state, and unknown→reconcile-only handling. **Added D-38/D-39.** AI consent disclosure expanded for capped Gmail snippet lines in follow-up drafts (consent version `2026-12-12-followup-v2`, fresh consent required). No automatic sending, paid scheduler, or paid AI fallback was introduced. |

---

## Step 25 change log

| Date | Change |
|---|---|
| 2026-12-12 | **Added D-40:** dashboard metric definitions (current-state vs period), Dhaka range bucketing (daily/weekly/monthly, zero-filled), period conversion-rate formulas with null-on-zero-submissions, and the derived recent-activity read model over real timestamped records/histories (no event sourcing, no fabricated events, no `activityLogs` writes added). Dashboard follow-up summaries reuse the Step 24 eligibility service verbatim. One additive partial index `idx_app_user_submitted` (DATABASE_SCHEMA §5.3). |
