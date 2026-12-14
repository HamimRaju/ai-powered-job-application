# CareerPilot AI — Data Lifecycle & End-to-End Workflow Specification (Release 1)

> Companion document to [ARCHITECTURE.md](./ARCHITECTURE.md) (technical design) and [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md) (product requirements). Approved decisions live in [DECISIONS.md](./DECISIONS.md).
>
> **Status:** Documentation-only design specification. No code exists for any workflow described here (see ARCHITECTURE §17 — only the static UI shell is implemented). Items marked **PENDING** reference open decision-register entries or unstated design parameters — they are not requirements and must not be treated as decided.

---

## 0. Scope, conventions and global rules

### 0.1 Scope

This document specifies, for Release 1:

- 10 workflows (job collection → dashboard), each with its complete data lifecycle.
- 7 required Mermaid diagrams.
- Per-workflow consistency and failure handling: trigger, required data, API/service, collections affected, state transitions, success/failure conditions, retry behaviour, idempotency, user-visible result.
- Cross-cutting failure scenarios (duplicate Gmail messages, duplicate sends, concurrent sync, AI quota exhaustion, partial document generation, DB write failures, recruiter matching ambiguity, follow-up suppression, immutable artifacts).

### 0.2 Global conventions

| Convention | Rule |
|---|---|
| **User scoping** | Every read/write is filtered by the authenticated user id (Better Auth session). Single-user product (D-13); scoping discipline still applies. |
| **Validation** | All external input (client → API, API → third-party, third-party → app) validated with Zod. Zod is not yet installed — introduction happens in the implementation phase. |
| **Idempotency** | Every mutating workflow defines an idempotency key (§0.3). Retries re-use the same key; a repeated request with the same key must not create a second effect. |
| **State transitions** | All transitions are explicit, server-side, and recorded. The client never sets a state directly — it requests a transition via an API operation that validates preconditions. |
| **AI optionality** | No workflow requires AI to complete. If AI is unavailable/quota-exhausted, the user proceeds manually (D-07, product principle 7). |
| **Approval gate** | No outbound email of any kind is ever sent without explicit, per-message user approval (D-11). LinkedIn messages are generated for manual copy/paste only — never sent by the app. |
| **Immutability** | Approved/submitted document and artifact versions are immutable snapshots (D-12). Copy-on-submit; GridFS objects for snapshots are never overwritten in place. |
| **No invented guarantees** | Where a technical guarantee is not certain (free-tier limits, transaction availability, scheduler behaviour), this document says so and marks it **PENDING** rather than asserting it. |

### 0.3 Idempotency keys per workflow

| Workflow | Idempotency key | Enforced by |
|---|---|---|
| Job create | `(userId, normalizedUrl)` when URL present; otherwise client-generated `creationKey` | unique partial index + creation key |
| Application create | `activeJobKey = userId:jobId` while application is non-terminal | unique partial index on `activeJobKey` |
| AI analysis run | `analysisKey = jobId:inputHash` (input hash = description + profile + CV + selected repos version) | skip if identical key already succeeded |
| Artifact save | artifact id + version number | server-assigned version; optimistic concurrency on edit |
| Document generation | `generationKey = artifactVersionId:format` | one output row per key |
| Email send | `sendKey` (one per approved recipient+message) recorded in `emailSendAttempts` **before** the Gmail call | unique index on `sendKey`; state machine below |
| Gmail sync run | scheduler invocation = at most one active run | lock document in `emailSyncStates` |
| Gmail message ingest | `(integrationId, gmailMessageId)` | unique index; upsert-ignore |
| Follow-up suggestion | `reminders` unique on `(applicationId, followupSequence)` | unique index |

### 0.4 Shared state vocabularies

**Application status (D-09, PROJECT_OVERVIEW §4H):**
`Saved → Preparing → Ready for Review → Applied → Assessment → Interview → Offer`, plus terminal `Rejected` and `Withdrawn`.
*Active* = any non-terminal status. *Terminal* = `Rejected` or `Withdrawn`.

**Artifact states:** `draft → approved → snapshot (submitted, immutable)`; plus `superseded` when a later version replaces an unapproved one.

**Document states:** `uploading → stored → generating → ready → snapshot → deleted`.

**Sync run states:** `running → succeeded | partial | failed`.

**AI run states:** `running → succeeded | validation_failed | quota_exhausted | provider_error`.

**Send attempt states:** `pending → sent | failed | unknown` (§Workflow 5.6).

---

## Workflow 1 — Job Collection

**Goal:** The user manually captures a job opportunity; the job becomes a durable, editable, uniquely identifiable record.

### 1.1 Flow

1. **User creates a job.** Input (client → `POST /api/jobs`): title, company, location, employment type, work mode, salary range (optional), URL (optional), deadline (optional), description (required, pasted — **no URL scraping in Release 1**, D-08). Optional flags: `isDuplicateCandidate` acknowledgement if the UI warned about a possible duplicate.
2. **Input validation.** Zod schema validates types, lengths, enums (employment type / work mode), date formats, URL syntax, and description minimum length. Failure → `400` with field-level errors; nothing is written. Server re-validates; client-side validation is convenience only.
3. **Duplicate check (pre-write).**
   - *Hard duplicate:* normalized URL (lowercased host, stripped tracking params, trailing slash removed — **normalization rules PENDING**) already exists for this user → reject with `409 Conflict`, returning the existing job id so the UI can link to it.
   - *Soft duplicate:* normalized `(title, company)` similarity matches an existing job → write proceeds **only if** the user explicitly confirmed the warning in the entry form (confirmation flag required by the API schema).
   - Exact normalization/similarity thresholds are **PENDING** (proposed: exact normalized URL = hard; exact normalized title+company = soft warning).
4. **Persistence.** Insert into `jobs` with `userId`, `createdAt/updatedAt`, `status: saved`, `analysis: null`, `source: manual`. Create an `activityLogs` entry (`job_created`). Single-document insert → no cross-collection atomicity needed.
5. **Job detail retrieval.** `GET /api/jobs/:id` → the job document, plus (lazy, only when the detail view requests them) its latest analysis, linked application (if any), and linked reminders. Detail reads are by `_id` + `userId` (indexed), no unbounded scans.
6. **Editing.** `PATCH /api/jobs/:id` with optimistic concurrency (`updatedAt` or a version field must match; mismatch → `409` with fresh copy). Only user-editable fields; `userId`, `createdAt`, analysis results are not client-writable. Validation identical to create. Activity log entry for meaningful edits (optional, **PENDING** granularity).
7. **Deletion.** `DELETE /api/jobs/:id`.
   - If an application exists for the job (active or terminal) → refuse (`409`) unless the user explicitly chooses "delete job and its applications" (cascade confirmed in UI), which also deletes/arks linked reminders, artifacts and communications links in a **documented cascade** (see below).
   - If only analysis/artifacts exist → delete job, then cascade: analysis log stays in `aiGenerations` (audit), artifacts for a job with no application are deleted, `activityLogs` entries are retained (audit trail) with the job reference denormalized.
   - GridFS files are only touched by the document workflow (§Workflow 9); job deletion never deletes snapshot files referenced by a submitted application.
   - **Cascade order and partial-failure handling:** child deletes run after the parent delete; a failed child delete leaves an orphan row flagged for cleanup on next access (**orphan cleanup mechanism PENDING**, butphans must never be user-visible).
8. **Duplicate handling summary.** Hard duplicates blocked by unique index; soft duplicates user-confirmed; a later "this is the same job" merge feature is **out of scope for Release 1**.

### 1.2 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | User submits the job form / edits / deletes in the Jobs UI |
| Required data | Authenticated session; job fields per schema; `userId` |
| API / service | Next.js route handler `src/app/api/jobs/*` (planned); MongoDB `jobs` |
| Collections affected | `jobs` (write), `activityLogs` (write), `applications`/`reminders`/`applicationArtifacts` (read, delete cascade) |
| State transitions | (new job) `saved` → user may edit; job itself has no lifecycle state in Release 1 (status lives on applications) |
| Success | `201` with created job; `200` with updated job; `204` on delete |
| Failure | Validation `400`; duplicate `409`; concurrency conflict `409`; DB write error `500` (nothing partially visible — single-document writes) |
| Retry | Safe to re-submit create with the same `creationKey`/URL → returns existing record instead of duplicating; edits re-sent with fresh version token |
| Idempotency | Unique index on `(userId, normalizedUrl)`; `creationKey` for URL-less jobs |
| User-visible result | Success toast + navigate to detail; explicit error with field messages; duplicate shows a link to the existing job |

**Database write failure handling:** the insert/patch either commits or not (single document). If `activityLogs` write fails after the job insert, the job still exists — activity feed gap is acceptable (audit, not transactional data); log the failure server-side. No claim of multi-document atomicity is made — **cross-document transaction usage is PENDING validation** (Atlas free-tier transaction support must be confirmed before relying on it anywhere).

---

## Workflow 2 — AI Job Analysis

**Goal:** Evidence-based comparison of a job description against the verified profile/master CV/selected GitHub projects. AI never invents qualifications (product principle 4).

### 2.1 Flow

1. **Job description retrieval.** Load `jobs.description` (+title, company, requirements) by id + userId. If description missing/empty → block analysis with an explicit "add a job description first" state (no AI call).
2. **Profile and master CV retrieval.** Load `profiles` (structured sections) and the latest master CV document version from `documents` (metadata → GridFS text/PDF extraction — **CV text-extraction approach PENDING**, dependent on D-16). If either is absent → block with "complete your profile / upload a master CV" state; never analyze against empty evidence.
3. **Selected GitHub project retrieval.** Load rows from `githubRepositories` where `selected = true` for the user (name, description, language, stars, selected evidence note). Private repos only if explicitly consented (PROJECT_OVERVIEW §4E). If GitHub is not connected → analysis proceeds with profile+CV only (AI optional, GitHub optional). **Implemented in Step 22** as `getSelectedGitHubEvidence()` (selected-only, control-character sanitization, `untrustedSource: true`, empty list when disconnected) — it is a boundary only and is **not yet consumed by any AI pack**.
4. **AI provider selection.** Via the provider abstraction layer (D-07): Step 21 registers the Groq free plan (`groq`, default `openai/gpt-oss-120b`) in the central server-side registry. Provider identity + model + usage are recorded per attempt in `aiGenerations`. Switching provider/model is a manual registry/env change — Step 21 does not automatically try another provider, and there is never a paid fallback.
5. **Evidence preparation and privacy filtering.**
   - Assemble an *evidence pack*: numbered items — `P-…` profile sections, `CV-…` master CV sections, `G-…` selected GitHub projects, `J-…` job description clauses.
   - **Privacy filter:** exclude OAuth tokens/API keys/credentials, government identifiers, bank/payment data, and any non-professional PII not required for analysis (e.g., analysis does not need phone number or street address). Only the allow-listed professional content is serialized into the prompt.
   - Prompt content allow-list is **PENDING owner confirmation** (default proposal: name, professional title, summary, work experience, education, skills, projects, certifications, achievements, GitHub repo metadata, job description).
   - Evidence pack is hashed → `inputHash` (see idempotency).
6. **AI analysis.** Single structured request (JSON-schema-constrained output) asking for: overall match, skill-by-skill matched/missing with evidence refs, experience relevance, relevant projects (evidence refs), CV improvement suggestions (each traceable to evidence), qualification gaps, and short rationale. Every claim must cite evidence ids from the pack; the model is instructed that absent evidence = "not found in profile", never an invented fact.
7. **Output validation.**
   - Structural: Zod schema validates the JSON (ranges 0–100, required arrays, string limits).
   - Grounding: every cited evidence id must exist in the pack; citations to non-existent ids → the referencing claim is stripped and flagged.
   - Fabrication screen: claims about experience/education/achievements with no evidence ref are dropped. What remains is shown with per-claim evidence links.
   - Validation failure → one bounded regeneration attempt (same input, stricter instruction); second failure → `validation_failed` state, original request/response retained in `aiGenerations`, UI shows "analysis could not be validated — try again".
   - **Automatic claim-level verification beyond citation-existence is PENDING** (heuristics cannot prove truth; the user remains the final reviewer).
8. **Match score calculation and limitations.**
   - Proposed composition (weights **PENDING owner confirmation**):
     `overall = w1·skillMatch + w2·experienceRelevance + w3·projectEvidence + w4·qualificationCoverage` with `Σw = 1` (proposal: 0.40 / 0.25 / 0.20 / 0.15).
   - Sub-scores derive from the validated output: matched required skills ÷ total required skills; experience relevance rating from AI with evidence; project evidence availability; coverage of stated qualifications.
   - **Limitations (must be surfaced in UI):**
     1. Scores are an AI judgment over free-text, not a measurement — comparable only within CareerPilot, not against other tools.
     2. Score quality is bounded by the evidence pack: missing/outdated profile or CV data lowers or distorts it.
     3. Skills phrased differently in the JD vs. profile may be missed (synonym gaps); the evidence links, not the number, are authoritative.
     4. Salary/visa/remote constraints are not scored unless present in evidence.
     5. No guarantee of interview outcomes; never presented as an employer-visible metric.
   - The score is stored alongside the evidence-linked detail; the UI must never show a bare score without access to its breakdown.
9. **Analysis persistence.**
   - Latest result → `jobs.analysis` (result + `generatedAt` + `inputHash` + provider/model + evidence version ids).
   - Full request/response, usage, latency, outcome → `aiGenerations` (audit, quota accounting).
   - `activityLogs` entry (`analysis_generated`).
10. **Quota exhaustion and failure fallback.**
    - Detectable quota/rate-limit/provider errors → state `quota_exhausted` (with `retryAfter` when provided) or `provider_error`.
    - UI: feature-level banner "AI unavailable — [reason]. You can review the job manually."; the job page, tracker, and all non-AI features remain fully usable (product principle 7).
    - `aiGenerations` records the failed attempt; `integrations`/provider status record stores `lastOutcome` + `nextEligibleAt` to avoid hammering a known-quota provider (backoff).
    - No automatic paid fallback, ever (D-04). Manual retry button only. Quota state clears on a successful call or after `nextEligibleAt`.

### 2.2 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | User clicks "Run analysis" on a job detail page (never automatic on job creation) |
| Required data | Job with description; profile; master CV; optional selected GitHub repos; configured AI provider credentials (server-side) |
| API / service | `POST /api/jobs/:id/analyze` (planned); AI provider abstraction (D-07); MongoDB |
| Collections affected | `jobs` (analysis field), `aiGenerations` (write), `profiles`/`documents`/`githubRepositories` (read), `activityLogs` (write) |
| State transitions | AI run: `running → succeeded \| validation_failed \| quota_exhausted \| provider_error`; job: `analysis: null → analysis present` (re-run replaces latest, history in `aiGenerations`) |
| Success | Validated, grounded result persisted; `200` with result; UI renders breakdown with evidence links |
| Failure | Missing prerequisites → `422` with named gap; quota → `429`-equivalent app state (non-fatal); validation failure after retry → `422` with retained log; provider error → `502`-equivalent, non-fatal |
| Retry | One bounded regeneration on validation failure; manual user retry otherwise; backoff recorded for known quota state; identical `inputHash` + previous success → return cached result (no spend) |
| Idempotency | `inputHash` cache; `aiGenerations` written once per attempt; no client-side retry loops (button disables while `running`) |
| User-visible result | Result with evidence-linked breakdown; explicit AI-unavailable banner on failure; job page never blocks on AI |

**Concurrency:** one analysis run per job at a time (UI disables the button; server rejects a second `running` attempt for the same job with `409`).

---

## Workflow 3 — Application Creation

**Goal:** One active application per job (D-09), linked to job and optionally a recruiter, starting at `Saved` with an initialized status history.

### 3.1 Flow

1. **User selects a job** (from Jobs list/detail) and chooses "Create application".
2. **Application creation.** Server loads the job (must exist, belong to user). Computes `activeJobKey = userId:jobId`. Inserts `applications` document:
   - `jobId`, `userId`, `recruiterId: null`, `status: "Saved"`, `statusHistory: [{status:"Saved", at, reason:"created"}]`, `submittedDocumentVersions: []`, `nextFollowupDate: null`, `followupCount: 0`, `activeJobKey`, `createdAt/updatedAt`.
   - `activityLogs` entry (`application_created`).
3. **Duplicate application prevention.** Unique partial index on `activeJobKey` (exists → active applications only). Terminal applications set `activeJobKey: null`, so a *new* application for the same job is possible only after `Rejected`/`Withdrawn` (re-application semantics beyond that are **PENDING**, D-09 consequence). Insert with duplicate-key error → return `409` + existing application id (idempotent for double-clicks).
4. **Recruiter association.** At creation: optional — pick an existing recruiter or create one inline (recruiter validation per Workflow 7). Later: `PATCH` link/unlink. Association is `applications.recruiterId → recruiters._id`; recruiter side is read via index (no embedded duplication of recruiter data beyond a denormalized display snapshot **PENDING** — decision: store only `recruiterId`, derive display data on read).
5. **Initial status and history.** Status starts at `Saved`. `statusHistory` is append-only: every transition appends `{from, to, at, note}`. History rows are never rewritten.
6. **Application-to-job relationship.** `applications.jobId → jobs._id`, required. Deleting the job is blocked while an application exists unless explicit cascade (Workflow 1.7). The application detail view reads job data by reference (single lookup); job deletion cascade also removes/arks the application's reminders and unapproved artifacts.

### 3.2 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | User action "Create application" from a job |
| Required data | Session; existing job id; optional recruiter id |
| API / service | `POST /api/applications` (planned) |
| Collections affected | `applications` (write), `jobs` (read), `recruiters` (read/write link), `activityLogs` (write) |
| State transitions | New application enters `Saved`; `statusHistory[0]` written atomically with the insert (same document → single-document atomicity) |
| Success | `201` + application; duplicate click → `409` with existing application (no second document) |
| Failure | Job not found → `404`; existing active application → `409`; recruiter invalid → `422`; DB error → `500`, no partial state (single insert) |
| Retry | Safe: same request yields `409` + existing record rather than duplication |
| Idempotency | Unique partial index on `activeJobKey` |
| User-visible result | Navigate to application (tracker); duplicate shows the existing application with a link |

---

## Workflow 4 — AI Application Studio

**Goal:** Lifecycle of the five artifact types — **tailored CV, cover letter, application email, recruiter introduction, LinkedIn message** — from generation through approval to immutable submitted snapshots.

### 4.1 Artifact lifecycle

1. **Generation (user-initiated, never automatic).**
   - Preconditions: application exists; job loaded; profile + master CV present; (for LinkedIn/intro) recruiter present if referenced.
   - Server assembles the evidence pack (Workflow 2.5, same privacy filter) **plus** the selected job description and, for CVs, the master CV structure.
   - AI call → draft content in the artifact's structured shape (sections for CV; blocks/paragraphs for letters; subject+body for email; fields for LinkedIn).
   - Output validation: Zod structure check + grounding check (claims must cite evidence; ungrounded claims dropped/flagged) — identical rules to Workflow 2. On failure: one regeneration, then `provider_error`/`validation_failed` with a usable manual "start from blank" path (AI optional).
   - Persist: `applicationArtifacts` document per artifact type per application: `{applicationId, type, currentVersion, versions:[…], updatedAt}`. Version 1 = `draft`, content, `evidenceRefs`, `provider/model`, `createdAt`.
   - `aiGenerations` log + `activityLogs` (`artifact_generated`).
2. **Editing.** User edits content in the studio. Every explicit save or autosave writes to the artifact document (see 4.2). Edits are allowed only on non-approved versions; an `approved` version can be edited only by creating a new draft version (approval is revoked explicitly if the user edits — **behaviour: edit-after-approval creates a new draft version and marks the previous `approved` version `superseded`; already-submitted snapshots remain untouched (D-12)**).
3. **Autosave / explicit save strategy (chosen design).**
   - **Autosave:** debounced (proposal: 2 s after last keystroke, **PENDING confirmation**) writes the working copy into `versions[working]` — marked `draft`, does **not** increment the version counter, debounced write skipped when content hash unchanged (avoids write spam).
   - **Explicit "Save version":** increments `currentVersion`, snapshots the working copy as an immutable *draft version* with a user-visible label.
   - **Status:** server returns last-saved timestamp; UI shows "Saved / Saving / Unsaved changes"; failures show a persistent retry banner — never silently claim saved.
   - **Conflict:** concurrent tabs → optimistic concurrency on the artifact's `updatedAt`; mismatch → `409`, UI offers reload (single-user, so this is rare but must not corrupt data).
4. **Versioning.** Versions are append-only: `{version, content, evidenceRefs, savedAt, kind: draft|approved|snapshot, generationMeta}`. Content of existing versions is never mutated (only `kind` may change draft → approved → snapshot, and only forward).
5. **Review.** The user reads the artifact with evidence highlights (claims linked to profile/CV/GitHub evidence). Ungrounded content, if any survived validation, is flagged "review required". Review is a UI state over `kind: draft` — no server transition by merely viewing.
6. **Approval.** Explicit "Approve" action → server sets that version `kind: approved` (previous approved → `superseded`), records `approvedAt`. Approval is required before: PDF/DOCX export-as-final, email send (Workflow 5), and submission snapshot creation. Approval never triggers sending (D-11).
7. **PDF/DOCX generation.** Triggered from an approved version (`generationKey = artifactVersionId:format`).
   - Open-source library renders bytes (choice **PENDING**, D-16); no paid conversion services.
   - **Partial generation handling:** write bytes to GridFS first → then insert `documents` metadata row with `state: ready`. If metadata insert fails → orphan GridFS file (flagged by missing metadata reference; swept by cleanup — **PENDING mechanism**). If byte write fails → no metadata row; state stays `generating` with an error field; UI offers retry with the same `generationKey` (idempotent: existing `ready` row for the key returns the existing file, no re-render).
   - Result: `documents` row `{artifactVersionId, format, gridFsFileId, sha256, sizeBytes, state}`; `activityLogs` (`document_generated`).
8. **Approval → submission snapshot (immutability, D-12).**
   - When the user marks the application `Applied` (or explicitly "archive submitted version"), the exact approved artifact versions used are **copied** into snapshot records (`kind: snapshot`, immutable content, `submittedAt`, referenced from `applications.submittedDocumentVersions[]`).
   - GridFS objects for snapshots are never overwritten; subsequent edits generate *new* files. Snapshot deletion is not offered in Release 1 (only whole-application cascade, which requires explicit confirmation).
9. **LinkedIn messages** are generated/edited/approved like other artifacts but have **no send path** — the UI exposes copy-to-clipboard only (product principle: no LinkedIn automation).

### 4.2 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | User opens studio, clicks Generate/Save/Approve/Export |
| Required data | Application + job + profile + master CV (+ recruiter for intro/LinkedIn); AI provider (generation only) |
| API / service | `POST/PATCH /api/applications/:id/artifacts/*`, `POST …/documents/generate` (planned) |
| Collections affected | `applicationArtifacts` (write), `documents` + GridFS `careerpilotFiles` (write), `aiGenerations`, `activityLogs` (write), `applications` (read; snapshot refs on submit) |
| State transitions | artifact version `draft → approved → snapshot` (+`superseded`); document `generating → ready` |
| Success | Autosave acknowledged with timestamp; approved version retrievable; export yields downloadable file; snapshot referenced by application |
| Failure | AI failure → banner + manual path (non-fatal); export failure → `generating` + error + retry; DB write failure on save → "not saved" state with retry (never claim saved); concurrent edit → `409` |
| Retry | Export retry reuses `generationKey`; autosave retries on next keystroke/timer; AI retry manual |
| Idempotency | `generationKey` unique per version+format; version numbers server-assigned; snapshot copy skipped if already referenced |
| User-visible result | Live save indicator; approval badge; export button state (working/ready/failed); immutable snapshot visible in application detail with submitted date |

**Partial document generation** is the sharpest edge: the two-phase write (GridFS → metadata) means the *only* durable orphan risk is a GridFS file without metadata; cleanup must exist before real usage (**cleanup design PENDING**, must run without a background worker — on-demand sweep at export/list time is the proposed free-tier-friendly approach).

---

## Workflow 5 — Application Submission (outbound email)

**Goal:** Send exactly one approved email per approved send attempt — never a duplicate, never unapproved (D-11).

### 5.1 Flow

1. **User reviews all content.** The send dialog shows the final approved artifact version (email), recipient(s), subject, body preview, attachments (generated documents), and the exact application/recruiter context. Unapproved content cannot reach this step.
2. **Recipient and attachment verification.**
   - Recipient email must exist on a recruiter record with `verificationStatus ∈ {verified, user_confirmed}` **or** be manually entered and explicitly confirmed by the user in the dialog (typed confirmation, not just prefilled).
   - Attachments must be `ready` documents linked to approved/snapshot versions; a `generating` or failed document blocks send with a link to retry.
   - Server re-validates all of the above; the client display is not trusted.
3. **Explicit approval.** User clicks "Approve & Send" — this is the per-message approval required by D-11. Approval records `approvedAt`, `approvedBy: user`, and the exact artifact version id + content hash into the send attempt.
4. **Gmail send request.** Server (never the client) calls the Gmail API — presumed `users.messages.send` on the connected account; **mechanism PENDING (D-19)** — with a `sendKey` (proposal: `applicationId:artifactVersionId:recipientHash:attemptNonce`; final format **PENDING**).
5. **Email send attempt persistence — the idempotency gate.**
   - **Before** calling Gmail: insert `emailSendAttempts {sendKey unique, state:"pending", payload:{to, cc, subject, bodyHash, attachmentIds}, artifactVersionId, applicationId, createdAt}`.
   - Duplicate-key on insert → an attempt already exists: if `sent` → return "already sent" (idempotent success, no second call); if `pending` → return `409` "a send is already in progress"; if `failed` → user may explicitly retry (new `attemptNonce` → new key, old row retained); if `unknown` → **no automatic resend** (see 5.6).
   - Only the holder of the freshly-inserted `pending` row proceeds to call Gmail.
6. **Success, failure and unknown states.**
   - **`sent`:** Gmail returned a message id → update attempt `{state:"sent", gmailMessageId, sentAt}`; write `communications` record (outbound, linked to application/recruiter); `activityLogs` (`email_sent`); application transitions to `Applied` (if it was pre-application) with `statusHistory` entry; `reminders` follow-up anchor logic re-evaluates (Workflow 8).
   - **`failed`:** definitive API error (validation, 4xx) → `{state:"failed", errorCode, errorMessage}`; user sees the reason and may fix + retry; no message exists in Gmail (per error semantics).
   - **`unknown`:** timeout / connection drop / 5xx after the request may have been processed → `{state:"unknown"}`. **The send is not retried automatically.** Recovery = reconciliation (5.7). UI shows "Send status unknown — verifying…" then either resolves to `sent` (reconciliation found it) or "not sent — safe to retry" after a successful negative reconciliation.
7. **Gmail Sent reconciliation.** Query Gmail `messages.list` with `in:sent` restricted to a tight time window around the attempt, matching on recipient + subject + date tolerance (and the stored RFC `Message-ID` header when the send response provided one — **header capture depends on D-19**). Found → mark `sent` + link `gmailMessageId`; not found after a complete query → mark `failed:not_found`, enabling a safe manual retry. Reconciliation runs: immediately on entering `unknown`, then at most a bounded number of manual/scheduler-assisted re-checks (**reconciliation trigger source PENDING** — proposed: on next Gmail sync run, no new infrastructure).
8. **Application status update.** On `sent`: status → `Applied` (unless already terminal or further along), `submittedDocumentVersions` populated with snapshot refs, `submittedAt` set, `lastCommunicationAt` updated, `followupCount: 0`, next follow-up computed per Workflow 8. Manual "marked as applied without email" path exists (user applied via company portal) with the same status transition but no send attempt — flagged `appliedVia: portal|email`.

### 5.2 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | Explicit "Approve & Send" click only — never scheduled, never automatic |
| Required data | Approved email artifact; verified recipient; ready attachments; connected Gmail integration with send scope |
| API / service | `POST /api/applications/:id/send` (planned); Gmail API (D-19 pending) |
| Collections affected | `emailSendAttempts`, `communications`, `applications`, `reminders`, `activityLogs` (writes); `documents` (read) |
| State transitions | attempt `pending → sent \| failed \| unknown → (reconciled) sent \| failed`; application → `Applied` on success |
| Success | Attempt `sent` + communication recorded + status updated + follow-up scheduled |
| Failure | Pre-check failure → `422` (nothing written); Gmail definitive error → `failed` (visible, retryable); ambiguous → `unknown` (visible, reconciled, never auto-retried) |
| Retry | `failed` → user-initiated retry with new key; `unknown` → reconciliation only; `pending`/`sent` → no second call, ever |
| Idempotency | Unique `sendKey` insert **before** the external call; duplicate click is a no-op returning existing state |
| User-visible result | Progress → confirmation with message link; failure with reason; unknown with "we will verify" status and a follow-up prompt |

**Why duplicates become impossible-by-construction:** the unique insert is the gate; there is exactly one `pending` holder; the only paths to a second Gmail call are an explicit user retry after a *confirmed* `failed`/`not_found` state. Concurrent double-clicks race on the unique index — the loser gets `409`. This design does **not** depend on transactions.

---

## Workflow 6 — Gmail Synchronization

**Goal:** Keep `communications` current with a 15-day initial backfill and 15-minute incremental sync, without duplicates, without unbounded storage, and without assuming Vercel Hobby Cron (it cannot do 15-minute schedules — D-05/D-06).

### 6.1 Trigger model — external free scheduler

- A **free-tier external scheduler** (product **PENDING**, D-06) issues an HTTP request every 15 minutes to a server-side endpoint, e.g. `POST /api/gmail/sync` (planned).
- The endpoint is protected by a **shared-secret** (e.g., `Authorization: Bearer <SYNC_TOKEN>` or `x-sync-token` header) validated server-side against an env var; the token is never exposed to the client bundle. Exact scheme **PENDING (D-06)**.
- The endpoint must be safe to call repeatedly and concurrently: it acquires the sync lock (6.4), runs at most one sync, and returns a small JSON run summary (`200`) or `202` if another run holds the lock.
- **Do not assume Vercel Hobby Cron** — its frequency limits do not meet 15 minutes (D-05 consequence). Hobby cron, if used at all, may only be a coarse safety net (**PENDING**), not the primary trigger.
- The scheduler's actual free-tier cadence limits must be validated before implementation (D-06, Pending Validation). If the chosen scheduler can only do, e.g., 30 minutes, that is a documented deviation requiring owner approval — never silently accepted.

### 6.2 Connection & OAuth

1. User connects Gmail (OAuth consent, server-side flow). Scopes: minimal — read (`gmail.readonly`) for sync; send scope only if D-19 confirms Gmail-sends (**scope set PENDING**).
2. Tokens encrypted at rest (D-17 mechanism pending) into `integrations {provider:"gmail", userId, status:"connected", accessTokenRef, refreshTokenRef, createdAt}`.
3. Immediately after connect → **initial sync** runs (user-triggered or first scheduler tick).

### 6.3 Initial sync (last 15 days)

- `users.messages.list` with a time window = last 15 days (plus page tokens until exhausted, bounded — see 6.9 caps).
- For each message: fetch minimal metadata (`id`, `threadId`, `historyId`, `internalDate`, headers: From/To/Subject/Message-ID, snippet size-capped). **No attachment download** (PRODUCT_OVERVIEW §6F).
- Ingest with dedupe (6.5) → `communications`.
- On completion: set `emailSyncStates {integrationId, historyId: <latest>, lastSyncAt, lastSuccessAt, cursorState:"valid"}`; record a `syncRuns {type:"initial", outcome:"succeeded", counts}` row.
- Partial page failure → `outcome:"partial"`, cursor left at the last fully processed message's `historyId` (**PENDING: page-level checkpoint granularity**), next tick resumes.

### 6.4 Incremental sync (History API) and sync locking

1. **Lock acquisition:** `emailSyncStates` holds `{lockOwner, lockExpiresAt}`. Acquire with a single atomic `findOneAndUpdate` (filter: no lock or expired lock; set lock with a TTL, proposal 10 min — **PENDING value**) — single-document atomicity makes this a valid mutex without transactions.
2. **Read cursor.** If `cursorState:"expired"` → recovery path (6.8). If no cursor → fall back to initial-style bounded re-list.
3. **`users.history.list` with `startHistoryId = saved historyId`.**
   - `404 / 410` (invalid or expired historyId) → recovery (6.8).
   - Success → process `added`/`removed` message ids (removed → mark communication `deletedInGmail: true`, keep minimal row), fetch metadata for new ids, ingest (6.5), update cursor to response `historyId`, `lastSuccessAt`, append `syncRuns`.
4. **Release lock** in `finally` (clear `lockOwner/lockExpiresAt`). Stale locks self-expire so a crashed run never blocks forever.
5. Run outcome recorded: `succeeded` (nothing new is still success), `partial` (some batches failed), `failed` (nothing processed).

### 6.5 Unique message handling & thread mapping

- **Dedupe:** unique index on `{integrationId, gmailMessageId}`; ingest = insert-and-ignore-duplicate (duplicate-key → skip, count as `deduped`). Duplicate Gmail messages across pages/ticks are therefore impossible to double-store.
- **Thread mapping:** `communications.threadId` indexed; messages of one Gmail thread share `threadId`; the communication view groups by thread. A "known thread id" is also a recruiter/application matching signal (6.6).

### 6.6 Recruiter matching & application matching (priority order — PROJECT_OVERVIEW §7)

Applied in order; first match wins; anything unresolved after step 4 → step 5 (AI suggestion, **never auto-applied**) → manual review queue.

1. **Exact recruiter email match:** sender email == `recruiters.email` (normalized lowercase) → link communication to that recruiter (and, if the recruiter links to exactly one application, to it).
2. **Known Gmail thread ID:** `communications.threadId` already linked → same link for the new message.
3. **Confirmed application relationship:** user previously confirmed a link for this correspondent → reuse it.
4. **Company/title/subject context:** deterministic heuristics — sender domain vs. `jobs.company`, subject/title token overlap → match only above a confidence threshold (**threshold PENDING**).
5. **AI-assisted classification:** provider model proposes `{recruiterId?, applicationId?, confidence, reason}` from evidence (message headers/snippet + candidate list) → stored as a *suggestion* on the communication (`matchSuggestion`), surfaced for manual confirmation. **Never written as a confirmed link without user action.**

**Ambiguity:** multiple candidates within a confidence band, or any step-5 suggestion → `matchState: "needs_review"` in a manual review queue. Confirmed links become training context for step 3 next time.

### 6.7 Retry strategy

- Transient errors (429/5xx/network): bounded exponential backoff with jitter, max **3 attempts per run** (**values PENDING tuning**), each attempt logged in `syncRuns`. Exhausted → run `failed`, cursor unchanged, next scheduler tick naturally retries.
- Permanent errors (401 revoked token) → integration status `reauth_required`; sync stops attempting until the user reconnects; dashboard integration health shows it.
- No retry of individual message ingestion failures beyond the run budget — unprocessed ids remain covered because the cursor only advances past fully processed batches.

### 6.8 Expired history cursor recovery

- Gmail returns invalid/expired `historyId` → set `cursorState:"expired"`.
- **Controlled resynchronization (D-05):** bounded re-list of the last N days (proposal: the same 15-day window, **PENDING**) via `messages.list`, ingest with the same dedupe (existing messages are skipped by the unique index — this makes resync cheap and safe), then reset cursor to the newest observed `historyId` and resume incremental mode.
- Never a full-mailbox re-download; recovery recorded in `syncRuns {type:"resync"}`.

### 6.9 Storage & safety caps

- Only headers/snippet-sized metadata stored; no attachments; snippet truncation limit **PENDING** (proposal ≤ 2 KB).
- Bounded batches per run (proposal ≤ 100 message fetches/run) to stay inside free-tier rate limits — exact value **PENDING** validation against Gmail API quotas.

### 6.10 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | External free scheduler every 15 min (PENDING product/auth, D-06); manual "Sync now" button; post-OAuth initial sync |
| Required data | Connected Gmail integration (valid tokens); `emailSyncStates` cursor |
| API / service | Gmail API (`messages.list`, `messages.get`, `history.list`); secured `POST /api/gmail/sync` |
| Collections affected | `communications`, `emailSyncStates`, `syncRuns`, `integrations`, `recruiters`/`applications` (link fields), `activityLogs` (on confirmed matches) |
| State transitions | run `running → succeeded \| partial \| failed`; cursor `valid → expired → (resync) valid`; integration `connected → reauth_required` |
| Success | Cursor advanced, `lastSuccessAt` updated, no duplicate messages, `syncRuns.succeeded` |
| Failure | Auth error → integration degraded (visible); transient → bounded retry then failed run; expired cursor → controlled resync; lock contention → `202`, run skipped (not an error) |
| Retry | Per-run bounded backoff; next tick retries naturally; cursor unchanged on failure so no data is skipped |
| Idempotency | Unique `(integrationId, gmailMessageId)`; single-run lock; cursor advance only after processing |
| User-visible result | Integration health tile (last success, counts, state); messages appear in Communications; review queue badge for ambiguous matches |

**Concurrent synchronization** is prevented by the atomic lock; two schedulers or manual+scheduler overlap → one runs, the other gets `202`. **Duplicate Gmail messages** are impossible at storage level via the unique index even if a resync re-lists them.

---

## Workflow 7 — Recruiter Intelligence

**Goal:** Verified recruiter records, correct application relationships, evidence-based outreach with duplicate prevention, and a communication history. Never fabricate identity or contact data.

### 7.1 Flow

1. **Recruiter creation.** Two entry paths, both server-validated:
   - *Manual:* full name, designation, company, work email (format-validated), LinkedIn URL (optional), contact source (where the user found them — required, free text/enum), notes. **Every field comes from the user; the app never generates or enriches identity/contact fields.** AI may only *draft message body text* from verified context — never names, titles, emails or companies that aren't in the record.
   - *From a Gmail message:* sender header values are prefilled **verbatim** from the message (source = that gmailMessageId) — this is copying observed data, not invention; the user confirms before the record is created (`verificationStatus: "pending_user_confirm"` → `user_confirmed`).
2. **Verification status.**
   - `unverified` — user-entered, not yet cross-checked.
   - `user_confirmed` — user explicitly confirmed the details.
   - `verified_work_email` — email confirmed by an actual successful communication (inbound message from that address) or a successful send/receipt.
   - `stale` — no communication in > **PENDING** days or bounced/failed send.
   - Status changes are append-only events on the recruiter timeline.
3. **Duplicate detection.**
   - *Hard:* normalized email unique per user (unique partial index) → `409` with existing recruiter on create.
   - *Soft:* identical normalized `(name, company)` → warning with side-by-side confirm; user chooses link-existing or create-anyway (explicit override flag required).
   - Merge feature: **PENDING** for Release 1 (proposal: not built; soft duplicates acknowledged manually).
4. **Recruiter-to-application relationships.** `applications.recruiterId` (many applications → one recruiter). Removing a link never deletes the recruiter or its communication history. A recruiter's detail view aggregates applications by indexed lookup.
5. **Outreach generation.** User picks context (application + purpose: follow-up, intro, post-interview thanks, etc.) → AI drafts from the evidence pack (verified recruiter fields + application/job facts + prior communication subjects). Grounding/validation as Workflow 2. Output lands as an artifact of type `recruiter_intro`/`linkedin_message`/`followup_email` in `applicationArtifacts` (Workflow 4 lifecycle: edit → approve → send-or-copy). LinkedIn → clipboard only.
6. **Duplicate outreach prevention.**
   - Before generating: scan `communications` (outbound) + `applicationArtifacts` (approved/sent) for the same recruiter+application+purpose.
   - *Warning (soft):* an outreach of the same purpose exists within **N days** (**N PENDING**, proposal: 14) → banner "You already contacted this recruiter about this application on <date>" with the prior content linked.
   - *Hard block:* an identical content hash for the same recruiter+purpose already `sent` → generation/save allowed, but send flow raises a confirm-override (send itself still obeys Workflow 5 gates).
   - Warnings never fabricate — they cite the exact prior record.
7. **Communication history.** Every confirmed-linked `communications` row (inbound + outbound) forms the recruiter timeline: direction, date, subject, application link, match source (which priority step linked it), and follow-up count context. Manual notes can be appended (user-authored only).

### 7.2 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | User creates/edits recruiter; Gmail ingest proposes a match; user generates outreach |
| Required data | Session; user-provided or message-derived recruiter fields; linked application for outreach |
| API / service | `POST/PATCH /api/recruiters/*`; Gmail API (read, for prefill); AI provider (outreach draft only) |
| Collections affected | `recruiters`, `applications` (link), `communications` (links), `applicationArtifacts`, `aiGenerations`, `activityLogs` |
| State transitions | recruiter `unverified → user_confirmed → verified_work_email` (+`stale`); match `needs_review → confirmed` |
| Success | Record stored with source provenance; outreach drafted with evidence refs; timeline renders |
| Failure | Duplicate email → `409`; invalid fields → `422`; AI unavailable → manual compose path (non-fatal) |
| Retry | AI draft manual retry; match re-evaluation on next sync tick |
| Idempotency | Unique normalized email; outreach warnings keyed by existing records; confirmed match links written idempotently (same link re-applied = no-op) |
| User-visible result | Recruiter detail with status badge, linked applications, timeline; duplicate warning; "already contacted" banner |

---

## Workflow 8 — Smart Follow-up

**Confirmed rules (D-10, PROJECT_OVERVIEW §7):** first follow-up **5 Bangladesh business days** after the anchor; second follow-up **7 business days after the first**; **maximum two**; **Friday & Saturday = weekend**; **Sunday–Thursday = working days**; no public-holiday calendar; **never sent automatically**; suppression checks before any suggestion.

**Anchor (day 0): RESOLVED Step 24 (D-39).** Sequence 1 anchors on the application submission instant (`submittedAt`, the first `applied` transition; `createdAt` fallback); sequence 2 anchors on the actual first-send instant. The remainder of this workflow implements exactly that; `anchorDate` below is the decided value, not a placeholder.

### 8.1 Scheduling model

- Business-day arithmetic utility (Sun–Thu count, Fri/Sat skipped, no holidays):
  - `dueDate₁ = addBusinessDays(anchorDate, 5)`
  - `dueDate₂ = addBusinessDays(sentFollowup₁At, 7)` (anchor for the second = the actual send time of follow-up 1; if follow-up 1 was never sent, the second is not scheduled)
- Stored in `reminders {applicationId, followupSequence (1|2), dueDate, state, unique(applicationId, followupSequence)}`.
- Recomputed only on relevant events (submission, follow-up sent, status change) — not on every page load.

### 8.2 Eligibility & suppression (checked immediately before a suggestion is *shown*, and again before send)

A follow-up suggestion is shown only if **all** hold:

1. Application is in an active, follow-up-eligible status (`Applied`, `Assessment`; `Preparing`/`Ready for Review` = not yet submitted → no follow-up; `Interview`/`Offer` → suppressed by rule 4 below; terminal → suppressed).
2. `followupCount < 2`.
3. `dueDate` reached (or overdue).
4. **No suppression signal** from Gmail history / application state:
   - **Recruiter replied** — any inbound `communications` linked to the application (or recruiter, if the application link is unconfirmed — conservative: a reply from the recruiter's confirmed email counts) with `internalDate > lastOutboundAt` → suppress generic follow-up; UI switches to "Recruiter replied — respond instead".
   - **Application rejected** — status `Rejected` (from synced mail classified/confirmed, or manual) → suppress and archive the reminder.
   - **Interview scheduled** — status `Interview`, or a confirmed inbound message classified as interview-scheduling → suppress.
   - Sync freshness: if the last successful Gmail sync is older than **PENDING** (proposal: 2 hours), the suppression check shows "based on data as of <lastSyncAt>" and, for send-gating, forces a manual "check now" sync first — **never claim up-to-date suppression from stale data**.
5. Not already sent for this sequence (`reminders.state`).

**Suppression outcomes are first-class states on the reminder** (`active → suppressed:<reason>`), not silent disappearance — the dashboard explains why nothing is due.

### 8.3 Reminders & visibility

- Dashboard "Upcoming follow-ups": due today/overdue + scheduled within the next N days (**N PENDING**, proposal: 7) from `reminders` (indexed by `dueDate`).
- Delivery mechanism (in-app vs. external) is **PENDING (D-20)**; the dashboard list works regardless.

### 8.4 Draft generation

- User clicks "Prepare follow-up" (never automatic) → evidence pack = application + recruiter + prior thread subjects/bodies (metadata) + follow-up number → AI drafts subject/body citing only verified facts (no invented interactions; the model is given the exact prior thread to avoid "as discussed" fabrications when nothing was discussed).
- Validation/grounding as Workflow 2; AI failure → blank compose box (manual path).
- Result stored as artifact (`followup_email` sequence N) → Workflow 4 lifecycle (edit/approve).

### 8.5 Approval, sending, history

- Same gates as Workflow 5: review → recipient re-verification → explicit "Approve & Send" → `sendKey` insert → Gmail send → `sent/failed/unknown` (+ reconciliation).
- On `sent`: `reminders.state = sent`, `applications.followupCount += 1`, `lastOutboundAt` updated; if `followupCount == 1` → schedule `followupSequence 2` at `addBusinessDays(sentAt, 7)`; if `2` → no further reminders (hard cap).
- Every follow-up (sent or suppressed) appends to `applications.followupHistory[]` and `activityLogs` — audit of what was sent, when, and why a suggestion disappeared.
- **LinkedIn follow-ups:** copy-only, never sent (D-11).

### 8.6 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | Dashboard/timer UI shows due suggestions; user action generates/sends; events (send, status change) reschedule |
| Required data | Application status/history; `reminders`; fresh-enough Gmail sync; recruiter/application-linked communications |
| API / service | `GET /api/followups/due`, `POST /api/applications/:id/followups/:n/generate`, `/send` (planned); Gmail API (suppression check + send) |
| Collections affected | `reminders`, `applications` (followupCount/history/anchor), `communications`, `applicationArtifacts`, `emailSendAttempts`, `activityLogs` |
| State transitions | reminder `active → due → generating → draft_ready → sent` or `active → suppressed:<reason>`; count `0 → 1 → 2 (stop)` |
| Success | Due suggestion rendered with computed date; send recorded exactly once; cap enforced |
| Failure | Stale sync → gated check, honest "as of" label; AI failure → manual compose; send failure → Workflow 5 states; DB failure → no state claimed (reminder stays `active`) |
| Retry | Send retries only per Workflow 5 rules; suppression re-evaluated on every sync tick and before send |
| Idempotency | Unique `(applicationId, sequence)`; send key per attempt; `followupCount` incremented only on confirmed `sent` (server-side transition guarded by expected current value) |
| User-visible result | Due/overdue list with dates and reasons; suppression explanations; send confirmation; follow-up history timeline |

**Follow-up suppression** is deliberately conservative: uncertain freshness or ambiguous reply classification → show the suggestion but gate the send behind a fresh sync + explicit confirmation, rather than silently skipping or silently sending.

---

## Workflow 9 — Document Lifecycle

**Goal:** One master CV source of truth; GridFS bytes + metadata rows; versioned exports; immutable submitted snapshots; safe deletion and quota behaviour.

### 9.1 Master CV upload

1. User uploads (PDF/DOCX/MD — accepted set **PENDING**, tied to D-16 parsing support) via `POST /api/profile/master-cv` (multipart, server-side).
2. Size/type validated (magic-byte check + extension + max size **PENDING**, proposal ≤ 10 MB) → rejected with explicit error otherwise.
3. Write bytes to GridFS bucket `careerpilotFiles` → `files` row (no metadata row yet) → insert `documents {userId, kind:"master_cv", state:"stored", gridFsFileId, sha256, sizeBytes, version, createdAt}`.
4. **Ordering:** GridFS first, metadata second (metadata is the commit point). Failure between → orphan file swept later; failed metadata write → user-visible "upload failed, retry" (retry re-uploads; dedupe by sha256 optional **PENDING**).
5. New master CV version increments `version`; previous versions retained (history) until user deletes them explicitly.
6. `activityLogs` (`master_cv_uploaded`).

### 9.2 Storage model

- Bytes: GridFS `careerpilotFiles` (`.files`/`.chunks`). Metadata: `documents` only — no document bytes in Mongo collections.
- Referencing: `documents.gridFsFileId`; exports additionally store `sha256` + `sizeBytes` for integrity display and idempotent regeneration.

### 9.3 PDF/DOCX generation

Cover: Workflow 4.7 (artifact exports) — plus **master CV re-export** (render the master CV into PDF/DOCX without an application) using the same `generationKey = documentVersionId:format` idempotency.

### 9.4 Preview & download

- `GET /api/documents/:id/content` streams from GridFS with `Content-Type` per format, `Content-Disposition` for download, and cache headers keyed by `sha256`.
- Preview: in-browser render for PDF; DOCX preview **PENDING** (no free client renderer approved yet — proposal: download-only for DOCX in Release 1).
- Access is session-gated and user-scoped (file id alone is insufficient — the query must match `userId`).

### 9.5 Versioning & immutable submitted versions

- `documents` rows are append-only per artifact version; a re-export creates a new row, never overwrites bytes (D-12 consequence).
- Submitted snapshots: referenced from `applications.submittedDocumentVersions[]` with `{documentId, format, sha256, submittedAt}`. Snapshot rows and their GridFS files are **never** updated or deleted while the application exists; they survive later CV edits by construction (copy-on-submit, Workflow 4.8).

### 9.6 Deletion and cleanup

- *Delete a non-snapshot document:* delete metadata row → then GridFS file (reverse of creation). If GridFS delete fails → orphan file (invisible; swept later). If metadata delete fails first → nothing lost, error surfaced, retry.
- *Delete master CV version:* allowed unless it is the source of an existing snapshot (snapshot files are separate copies — so allowed; the *artifact* it fed remains linked by id with content preserved).
- *Cascade delete (job/application, confirmed by user):* remove non-snapshot documents + artifacts + reminders; **retain** `aiGenerations`, `activityLogs`, `emailSendAttempts`, `syncRuns` (audit trail).
- *Orphan sweep:* on-demand (export/list time) — find GridFS files with no `documents.gridFsFileId` reference older than **PENDING** (proposal: 24 h) → delete. No background worker exists on the free tier (**PENDING** design confirmation).

### 9.7 Storage quota handling

- Atlas free-tier total storage limits are a real constraint — **exact limits PENDING validation (D-04)**; the app must not assert a specific number it hasn't verified.
- Design: track total bytes per user (sum of `documents.sizeBytes` + cached `careerpilotFiles` size, maintained incrementally on write/delete) against a configurable soft threshold (proposal: warn at 80% of the validated limit).
- Behaviour: warn banner + "largest documents" list with delete suggestions; **block new uploads only when the write itself fails** (never pre-block on estimates); never auto-delete anything the user still references; snapshots are last-resort-never-deleted (warn instead).
- If a GridFS write fails for quota → surface "storage full" with cleanup guidance; no partial file remains visible (metadata is the commit point).

### 9.8 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | User uploads master CV; generates export; previews/downloads; deletes; application submit references |
| Required data | Session; artifact approved version (exports); parser/renderer library (D-16) |
| API / service | `POST /api/profile/master-cv`, `POST …/documents/generate`, `GET …/documents/:id/content`, `DELETE …/documents/:id` (planned); GridFS |
| Collections affected | `documents`, GridFS `careerpilotFiles`, `applicationArtifacts`, `applications` (snapshot refs), `activityLogs` |
| State transitions | document `uploading → stored`, `generating → ready → snapshot`, `→ deleted`; master CV `version n → n+1` |
| Success | Upload stored + listed; export downloadable with matching sha256; snapshot immutable and referenced |
| Failure | Type/size → `422`; GridFS failure → no metadata row (clean retry); metadata failure after bytes → orphan (swept); quota → explicit storage-full error |
| Retry | Re-upload/regenerate with same key is safe (idempotent by `generationKey`/optional sha256 dedupe) |
| Idempotency | `generationKey` unique; sha256 integrity; metadata row = commit point for every write path |
| User-visible result | Document list with versions/dates/sizes; download/preview; storage usage indicator; explicit errors, never silent data loss |

---

## Workflow 10 — Dashboard and Analytics

**Goal:** One-glance job-search state with minimal database load and honest empty states.

### 10.1 Data aggregation design (avoid unnecessary queries)

Single dashboard load targets a **bounded, fixed query budget** (proposal: ≤ 6 queries, **PENDING confirmation at implementation**):

| Panel | Query |
|---|---|
| Totals (saved jobs, applications, interviews, offers) | **1** aggregation on `applications` (`$group` by status, plus `$facet` with jobs count) |
| Pipeline (stage → count) | folded into the same `$facet` above |
| Upcoming follow-ups (next 7 days + overdue) | **1** indexed range query on `reminders {state:"active", dueDate: {$lte: horizon}}`, sorted, limit |
| Deadlines (job deadlines in window) | **1** indexed range query on `jobs.deadline` |
| Pending reviews (artifacts awaiting approval; applications in `Ready for Review`) | **1** indexed query on `applicationArtifacts {kind:"draft"}` or application status — combined |
| Recent activity | **1** indexed query on `activityLogs` sorted desc, limit 10 |
| Integration health | **1** read of `integrations` + latest `syncRuns` per integration (covered by an index on `{integrationId, startedAt}`) — or a stored denormalized `integrations.lastSync*` (preferred: zero extra query) |

- All counts come from aggregation/indexed lookups — **no client-side scanning, no per-row N+1**.
- Refresh: on navigation + manual refresh; no polling loops. Optional client cache **PENDING**.
- Analytics beyond these (trends over time) are explicitly out of scope for Release 1 (no meaningless charts — product principle).

### 10.2 Application pipeline calculations

- Pipeline = count of applications grouped by current `status`, using the same `$facet` aggregation; terminal statuses shown separately (Rejected/Withdrawn not in the active funnel).
- "Interview rate" etc.: **not** computed in Release 1 (small numbers, misleading precision) — **PENDING if ever added**.

### 10.3 Upcoming actions & follow-up counts

- Upcoming = active reminders in window (overdue first) + job deadlines in window + applications in `Ready for Review` (pending user action).
- Follow-up counts = `reminders` grouped by state (`due`, `scheduled`, `sent`, `suppressed`) — one indexed query, folded into the `$facet`/combined read where practical.

### 10.4 Recent activity

- From `activityLogs` (written by every workflow), denormalized `{at, type, title, ref}` — feed only, never used for correctness. Retention/pruning policy **PENDING** (proposal: keep 90 days).

### 10.5 Integration health

- Per integration: `status` (connected/degraded/reauth_required), `lastSuccessAt`, last run outcome, consecutive failure count (from `syncRuns`), AI provider state (from `aiGenerations` recent outcomes / quota flag), Gmail scope state.
- Degraded states must be actionable links (reconnect Gmail, retry sync, check AI quota) — health is never shown without a remedy path.

### 10.6 Empty states

Every panel has a designed empty state (first-run user): "No jobs yet → Add your first job", "No applications → create one from a job", "Gmail not connected → Connect", "No activity yet", etc. Empty ≠ error; errors are shown only for failed loads (with retry). Demo/hardcoded data in the current shell is placeholder and is **not** what the real dashboard reads (no backend exists yet).

### 10.7 Consistency & failure table

| Aspect | Specification |
|---|---|
| Trigger | Dashboard route load (server render) / manual refresh |
| Required data | Session; rows written by workflows 1–9 |
| API / service | Server-side reads over MongoDB (no public API needed for v1 server components) |
| Collections affected | `applications`, `jobs`, `reminders`, `activityLogs`, `integrations`/`syncRuns`, `applicationArtifacts` (all read-only) |
| State transitions | None (read-only workflow) |
| Success | Full panel render within fixed query budget |
| Failure | Any panel query failing → panel-level error + retry, **never** blank page; partial data renders with per-panel errors |
| Retry | User-initiated reload; reads are naturally idempotent |
| Idempotency | Read-only — trivially idempotent |
| User-visible result | Numbers, lists, health tiles, honest empty states |

---

## Required diagrams

### Diagram 1 — Complete application lifecycle

```mermaid
stateDiagram-v2
    [*] --> Saved: user creates application (W3)
    Saved --> Preparing: user starts preparation (W4)
    Preparing --> ReadyForReview: artifacts approved + docs generated
    ReadyForReview --> Applied: send confirmed (W5) OR manual portal mark
    Applied --> Assessment: assessment invited
    Applied --> Interview: interview scheduled
    Assessment --> Interview: interview scheduled
    Interview --> Offer: offer received
    Offer --> [*]
    Applied --> Rejected: rejection confirmed
    Assessment --> Rejected: rejection confirmed
    Interview --> Rejected: rejection confirmed
    Offer --> Withdrawn: user withdraws
    Saved --> Withdrawn: user withdraws
    Preparing --> Withdrawn: user withdraws
    ReadyForReview --> Withdrawn: user withdraws
    Applied --> Withdrawn: user withdraws
    Rejected --> [*]
    Withdrawn --> [*]

    note right of Saved
      Terminal = Rejected | Withdrawn.
      activeJobKey is cleared on terminal
      states so a new application for the
      same job becomes possible (D-09).
    end note

    note right of Applied
      Every transition appends an
      immutable statusHistory entry;
      submitted document snapshots
      freeze at this point (D-12).
    end note
```

### Diagram 2 — AI job analysis workflow (W2)

```mermaid
flowchart TD
    A[User clicks Run analysis] --> B{Job has description?}
    B -- no --> B1[Block: add description - no AI call]
    B -- yes --> C[Load profile + master CV + selected GitHub repos]
    C --> D{Prerequisites present?}
    D -- no --> D1[Block: complete profile / CV - no AI call]
    D -- yes --> E[Build evidence pack P-/CV-/G-/J- ids]
    E --> F[Privacy filter: strip credentials, tokens, non-professional PII]
    F --> G[Compute inputHash - check aiGenerations cache]
    G --> H{Identical input already succeeded?}
    H -- yes --> I[Return cached analysis - no spend]
    H -- no --> J[Provider abstraction selects configured FREE provider]
    J --> K[AI call: structured, evidence-ref required output]
    K --> L{Zod + grounding validation}
    L -- invalid --> M[One bounded regeneration]
    M --> L
    L -- invalid again --> N[validation_failed: log retained, UI error, manual retry]
    K -- quota/rate limit --> O[quota_exhausted: banner, backoff, non-AI features intact]
    K -- provider error --> P[provider_error: banner, manual retry]
    L -- valid --> Q[Drop claims with missing/foreign evidence refs]
    Q --> R[Compute sub-scores + weighted overall (weights PENDING)]
    R --> S[Persist jobs.analysis + aiGenerations + activityLogs]
    S --> T[UI: evidence-linked breakdown, limitations shown]

    style O fill:#fff3cd
    style P fill:#fff3cd
    style N fill:#fff3cd
    style T fill:#d1e7dd
```

### Diagram 3 — Application creation and submission (W3 + W5)

```mermaid
flowchart TD
    subgraph Creation [Creation - W3]
        A1[User selects a job] --> A2[POST /api/applications]
        A2 --> A3{activeJobKey exists?<br/>unique partial index}
        A3 -- yes --> A4[409: return existing application]
        A3 -- no --> A5[Insert application: status Saved<br/>statusHistory[0], activeJobKey set]
        A5 --> A6[Optional: link recruiter]
    end

    subgraph Preparation [Preparation - W4]
        A6 --> B1[Studio: generate/edit artifacts]
        B1 --> B2[Approve artifact versions]
        B2 --> B3[Generate PDF/DOCX exports<br/>generationKey idempotent]
    end

    subgraph Submission [Submission - W5 - never automatic]
        B3 --> C1[Send dialog: review content]
        C1 --> C2{Recipient verified?<br/>attachments ready?}
        C2 -- no --> C1
        C2 -- yes --> C3[Explicit user approval: Approve and Send]
        C3 --> C4[Insert emailSendAttempts sendKey = pending<br/>UNIQUE - the gate]
        C4 -- duplicate key --> C5[Return existing state: sent / pending / failed / unknown<br/>NO second Gmail call]
        C4 -- created --> C6[Gmail API send]
        C6 --> C7{Gmail response}
        C7 -- message id --> C8[state sent + communications row<br/>snapshots frozen + status Applied<br/>follow-up scheduled W8]
        C7 -- definitive error --> C9[state failed: visible, user may retry with NEW key]
        C7 -- timeout / 5xx --> CA[state unknown: NEVER auto-retry]
        CA --> CB[Reconcile against Gmail Sent<br/>window + recipient + subject]
        CB -- found --> C8
        CB -- not found --> CC[failed:not_found - safe manual retry]
    end

    style C5 fill:#fff3cd
    style CA fill:#f8d7da
    style C8 fill:#d1e7dd
```

### Diagram 4 — Gmail synchronization (W6)

```mermaid
flowchart TD
    S[External free scheduler<br/>every 15 min - product PENDING D-06] -->|HTTPS + shared secret| E[POST /api/gmail/sync]
    M[Manual Sync now / post-OAuth] --> E
    E --> L{Atomic lock acquire<br/>findOneAndUpdate on emailSyncStates}
    L -- held --> R1[202: run skipped - not an error]
    L -- acquired --> C{Cursor state?}

    C -->|none / first run| I[INITIAL: messages.list last 15 days<br/>paged, batch-capped, no attachments]
    C -->|valid| H[INCREMENTAL: history.list startHistoryId]
    C -->|expired| X[CONTROLLED RESYNC: bounded re-list 15 days<br/>dedupe makes it cheap - never full mailbox]

    H -->|404 / 410 expired| X
    H -->|success| P[Process added/removed ids<br/>fetch minimal metadata]
    I --> P
    X --> P
    P --> D[Dedupe: unique integrationId+gmailMessageId<br/>insert-and-ignore]
    D --> N[Store communications: headers, snippet capped,<br/>threadId, no attachments]
    N --> MT[MATCHING: 1 exact recruiter email<br/>2 known thread 3 confirmed application<br/>4 company/title/subject 5 AI suggestion only]
    MT --> MR{Ambiguous?}
    MR -- yes --> Q[needs_review queue - manual confirmation]
    MR -- no --> OK[Confirmed link]
    Q --> OK
    OK --> U[Advance cursor + lastSuccessAt<br/>release lock, write syncRuns]
    X --> U

    U --> T{Transient errors?}
    T -- yes --> RB[Bounded backoff, max 3 per run<br/>cursor unchanged on failure]
    RB --> U
    T -- no --> F[succeeded / partial / failed<br/>next tick retries naturally]
    T -->|401 revoked| AU[reauth_required: sync stops,<br/>dashboard shows reconnect action]

    style R1 fill:#fff3cd
    style AU fill:#f8d7da
    style Q fill:#fff3cd
    style F fill:#d1e7dd
```

### Diagram 5 — Recruiter communication matching (W6.6)

```mermaid
flowchart TD
    M[New Gmail message ingested<br/>deduped by unique index] --> S1{1. Sender email ==<br/>recruiters.email?}
    S1 -- yes --> LINK[Link to recruiter<br/>+ application if recruiter has exactly one active]
    S1 -- no --> S2{2. threadId already<br/>linked to application?}
    S2 -- yes --> LINK
    S2 -- no --> S3{3. Confirmed prior link<br/>for this correspondent?}
    S3 -- yes --> LINK
    S3 -- no --> S4{4. Deterministic context:<br/>domain vs company,<br/>subject/title overlap<br/>above threshold?}
    S4 -- clear single match --> LINK
    S4 -- multiple / none --> S5{5. AI-assisted suggestion<br/>NEVER auto-applied}
    S5 --> SUG[matchSuggestion stored<br/>shown to user]
    SUG --> REV{User confirms?}
    REV -- confirmed --> LINK
    REV -- rejected / ignored --> NR[needs_review / dismissed<br/>recorded for future runs]
    LINK --> DONE[Communication linked:<br/>recruiter + application timeline updated<br/>suppression signals refreshed W8]

    style SUG fill:#fff3cd
    style NR fill:#fff3cd
    style DONE fill:#d1e7dd
```

### Diagram 6 — Smart follow-up workflow (W8)

```mermaid
flowchart TD
    A[Anchor date - D-39 resolved<br/>seq1 submittedAt / seq2 first send] --> B[dueDate1 = addBusinessDays anchor, 5<br/>Sun-Thu working, Fri/Sat skipped]
    B --> C[reminders: sequence 1 active<br/>unique applicationId+sequence]

    C --> D{Due and eligible?<br/>active status, followupCount < 2}
    D -- no --> C
    D -- yes --> E{SUPPRESSION CHECK<br/>fresh Gmail data?}
    E -->|stale sync| ES[Show with as-of label;<br/>send gated behind fresh sync]
    E --> F{Recruiter replied?}
    F -- yes --> SUP[Suppressed: reply received<br/>show respond-instead action]
    F -- no --> G{Rejected?}
    G -- yes --> SUP2[Suppressed: rejected - archive reminder]
    G -- no --> H{Interview scheduled?}
    H -- yes --> SUP3[Suppressed: interview scheduled]
    H -- no --> I[Follow-up suggestion SHOWN<br/>with computed date and reason]

    I --> J[User clicks Prepare follow-up]
    J --> K[AI draft from verified context<br/>grounding validation - manual compose fallback]
    K --> L[Artifact lifecycle: edit - approve]
    L --> M[Send gates W5: recipient check,<br/>explicit approval, sendKey insert]
    M --> N{Gmail result}
    N -- sent --> O[followupCount += 1<br/>reminder state sent]
    O --> P{Count == 1?}
    P -- yes --> Q[dueDate2 = addBusinessDays<br/>send time, 7 - schedule sequence 2]
    P -- no --> R[HARD CAP: max 2, no further reminders]
    N -- failed / unknown --> S[Workflow 5 states:<br/>visible, reconciled, never auto-retried]

    style SUP fill:#f8d7da
    style SUP2 fill:#f8d7da
    style SUP3 fill:#f8d7da
    style ES fill:#fff3cd
    style R fill:#d1e7dd
```

### Diagram 7 — Document lifecycle (W9)

```mermaid
stateDiagram-v2
    [*] --> uploading: user upload (master CV)
    [*] --> generating: export requested (generationKey)

    uploading --> stored: GridFS bytes written THEN metadata commit
    uploading --> [*]: validation/size/quota failure - nothing visible

    generating --> ready: bytes to GridFS THEN documents row (commit point)
    generating --> failed: render or write error - retry with same key
    failed --> generating: user retry
    generating --> orphan: metadata write failed after bytes - invisible, swept

    ready --> snapshot: user submits / approves (D-12 copy-on-submit)
    ready --> [*]: user deletes non-snapshot document (metadata first, then file)
    stored --> [*]: user deletes old master CV version

    snapshot --> [*]: NEVER deleted individually;<removed only with confirmed application cascade>

    orphan --> [*]: on-demand orphan sweep (24h proposal, PENDING)

    note right of snapshot
      Immutable: content and GridFS
      bytes never overwritten;
      application references exact
      {documentId, sha256, submittedAt}.
    end note

    note right of ready
      generationKey = artifactVersionId:format
      makes re-export idempotent.
    end note
```

---

## Cross-cutting failure scenarios (special attention)

| Scenario | Defence | Residual handling |
|---|---|---|
| **Duplicate Gmail messages** | Unique index `(integrationId, gmailMessageId)`; insert-and-ignore; dedupe survives re-list/resync | Counted as `deduped` in `syncRuns`; never user-visible |
| **Duplicate email sending** | Unique `sendKey` insert *before* the Gmail call; single `pending` holder; `sent`/`pending` short-circuit; `unknown` never auto-retried; reconciliation before any retry | Manual retry only after confirmed `failed`/`not_found`, with a new key and full review gates |
| **Concurrent synchronization** | Atomic lock via `findOneAndUpdate` (single-document atomicity — no transactions needed); stale-lock TTL; manual + scheduler overlap → `202` skip | `syncRuns` shows skipped runs; lock always released in `finally` |
| **AI quota exhaustion** | Detect → `quota_exhausted` state + backoff + visible banner; cached prior results; manual retry only; no paid fallback (D-04) | Non-AI features unaffected (hard requirement); `aiGenerations` audit |
| **Partial document generation** | Two-phase write with metadata as commit point; `generationKey` idempotent retry; orphan files invisible | On-demand orphan sweep (**PENDING**); quota failures surface as explicit storage errors |
| **Database write failures** | Single-document writes per step wherever possible; commit points identified per workflow; optimistic concurrency on edits | Failures surfaced honestly ("not saved"); audit writes are best-effort; **cross-document transactions PENDING validation — not assumed** |
| **Recruiter matching ambiguity** | Fixed 5-step priority; step 5 is suggestion-only; confidence threshold; `needs_review` queue; confirmed links reused (step 3) | User confirms/rejects; conservative suppression in follow-ups when links are unconfirmed |
| **Follow-up suppression** | Checked at suggestion time *and* send time; suppression = explicit reminder states; stale-sync guard labels data age and gates sends | Honest "as of" timestamps; suppressed reasons visible, never silent |
| **Immutable application artifacts** | Copy-on-submit snapshots; append-only version arrays; GridFS snapshot objects never overwritten; edits after approval create new versions | Only confirmed application cascade may remove snapshots, with explicit UI confirmation |

---

## PENDING register for this document

Open items referenced here (all already tracked unless noted):

| Ref | Item | Status |
|---|---|---|
| D-06 | External scheduler product + endpoint auth scheme | Pending Validation |
| D-07 | AI provider choice + abstraction interface | Approved — Groq free plan selected Step 21; evidence in DECISIONS D-26 |
| D-16 | PDF/DOCX generation **and parsing** libraries | Pending Validation |
| D-17 | OAuth token encryption mechanism | Approved — AES-256-GCM implemented Step 22 |
| D-19 | Email send mechanism (`users.messages.send` presumed) | Pending Validation |
| D-20 | Reminder/notification delivery mechanism | Pending Validation |
| D-21 | Follow-up anchor date ("day 0") | **Resolved Step 24 (D-39):** seq 1 `submittedAt`, seq 2 first-send instant |
| D-33 | Match-score component weights (W2.8) | **Approved Step 21:** 40/25/20/15, method `weighted_v1`, always shown as estimate with limitations |
| — | Job URL normalization + soft-duplicate threshold (W1.3) | **PENDING (new, proposed here)** |
| — | AI prompt content allow-list (W2.5) | **PENDING owner confirmation (new, proposed here)** |
| — | Autosave debounce interval + save-conflict UX (W4.3) | **PENDING (new, proposed here)** |
| — | Outreach duplicate window N days (W7.6) | **PENDING (new, proposed here)** |
| — | Sync batch caps, snippet limit, lock TTL, retry budgets (W6.7/6.9) | **PENDING tuning + free-tier validation** |
| — | Suppression sync-freshness threshold (W8.2) | **PENDING (new, proposed here)** |
| — | Orphan GridFS sweep design + activity-log retention (W9.6, W10.4) | **PENDING (new, proposed here)** |
| — | Atlas free-tier storage/quota exact limits (W9.7) | **PENDING validation (D-04)** |
| — | Cross-document MongoDB transaction usage | **PENDING validation — deliberately not assumed anywhere** |
| — | Dashboard fixed query budget (W10.1) | **PENDING confirmation at implementation** |
| — | Recruiter merge feature; DOCX in-browser preview; master-CV sha256 dedupe | **PENDING / Release 1 scope decisions** |

None of the "new, proposed here" items are decisions — they require owner confirmation before implementation and are intentionally **not** written into DECISIONS.md.

---

## Change log

| Date | Change |
|---|---|
| 2026-12-12 | Step 22: W2.3 step 3 annotated — the selected-GitHub-evidence read is now implemented (`getSelectedGitHubEvidence()`, selected-only + consent-gated + `untrustedSource`), but remains unwired to any AI pack. Documentation only — no application code changed. |
| 2026-12-07 | Initial specification (Step 11): 10 workflows, 7 diagrams, failure/consistency matrix, PENDING register. Documentation only — no application code changed. |
