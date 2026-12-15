# CareerPilot AI — Final Database Schema & Index Design (Release 1)

> Companion to [ARCHITECTURE.md](./ARCHITECTURE.md) (stack/modules), [DATA_LIFECYCLE.md](./DATA_LIFECYCLE.md) (workflows) and [DECISIONS.md](./DECISIONS.md) (approved decisions). Product requirements: [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md).
>
> **Status:** Documentation-only design. No application code exists for anything described here. Items marked **PENDING** are undecided or unverifiable at this time and must not be treated as requirements.

---

## 0. Scope, prerequisites and current repository state

### 0.1 Prerequisites

| Dependency | Status |
|---|---|
| Step 11 — `docs/DATA_LIFECYCLE.md` | ✅ Present and reviewed; this document is consistent with its workflows and calls out three schema-level refinements (§1.10) |
| `docs/ARCHITECTURE.md` §5 collection list | ✅ Present; the 15 collections below are finalized from it |
| Existing database-related code | ✅ None found — no `src/app/api/`, no DB client, no auth code. `zod` exists in `node_modules` only as a **transitive** dependency of `eslint-config-next`; it is not yet a project dependency |
| Better Auth installed / adapter configured | ❌ **Not installed** (not in `package.json`). Its actual collection requirements therefore **cannot be inspected from the repo** — see §2.2. This is a **pending dependency** of D-03, not a blocker for this document: app-owned collections are independent of auth's collections |

### 0.2 What this document finalizes

- The 15 application-owned collections (names, fields, types, validation, examples).
- Conventions (references, timestamps, enums, email normalization, sensitivity classes).
- Relationship and integrity rules, including immutability of submitted documents.
- Index design per collection with query patterns and overhead notes.
- GridFS layout for bucket `careerpilotFiles`.
- Validation, security, retention and free-tier constraints.

### 0.3 What remains PENDING (summary — full register in §10)

- Better Auth adapter installation and its actual collection names/shape (D-03).
- OAuth token encryption mechanism (D-17), email send mechanism (D-19), AI provider choice (D-07), PDF/DOCX libraries (D-16).
- Data-retention windows (communications, audit logs), Atlas free-tier storage cap, backup strategy.

---

## 1. Global conventions

### 1.1 Identifier and reference conventions

| Convention | Rule |
|---|---|
| Document id | `_id`: BSON `ObjectId` (MongoDB default) on every application-owned collection |
| Entity references | Cross-entity references are `ObjectId` fields named `<entity>SingularId` — e.g. `jobId`, `applicationId`, `recruiterId`, `documentId`, `artifactVersionId`, `integrationId`, `sendAttemptId`. Never embed another entity's full document as a substitute for a reference except where §1.9 explicitly allows it |
| Auth user reference | `userId` — **BSON type `String`** (matches Better Auth's default string user id). **PENDING:** verify against the installed Better Auth MongoDB adapter (D-03); if the adapter is configured with ObjectId ids, every `userId` field changes type — no other design impact. `userId` is **required, non-nullable** on every application-owned document |
| Referential integrity | MongoDB has no foreign keys; integrity is enforced **application-side** (every query filters by `userId` + id; every write validates that referenced parents exist) plus cascade rules in §4.11 |
| Id formats in examples | Example documents use uuid-style strings for `userId` and 24-hex strings for `ObjectId` fields |

### 1.2 Timestamp conventions

- `createdAt`, `updatedAt`: BSON `Date`, **always UTC** (`new Date()`), set server-side only; never client-supplied. Native driver → maintained explicitly by application code (no ODM `timestamps` helper, per D-02).
- Event instants (`sentAt`, `approvedAt`, `internalDate`, `dueDate`, `startedAt`): BSON `Date`, UTC.
- **Date-only semantics** (job deadlines, follow-up due days): stored as BSON `Date` at **UTC midnight of the stated calendar day**; the UI renders the day in the user's timezone (Asia/Dhaka) without shifting it. Comparisons are day-granular.
- **Month-precision periods** (profile experience/education dates): stored as `String` in `YYYY-MM` (optional `YYYY-MM-DD`), **not** BSON `Date` — a `Date` would imply a false instant precision that CV entries do not have. Exception documented here; all other temporal fields are `Date`.

### 1.3 Status enum storage convention

Storage uses **lowercase snake_case**; the UI maps to the approved display names. This is a storage-format convention, not a change to any approved requirement (the lifecycle itself is unchanged: D-09, PROJECT_OVERVIEW §4H).

| Storage value | Display (per PRODUCT_OVERVIEW / DATA_LIFECYCLE) |
|---|---|
| `saved` | Saved |
| `preparing` | Preparing |
| `ready_for_review` | Ready for Review |
| `applied` | Applied |
| `assessment` | Assessment |
| `interview` | Interview |
| `offer` | Offer |
| `rejected` | Rejected |
| `withdrawn` | Withdrawn |

*Active* = any value except `rejected`/`withdrawn`; *terminal* = `rejected` or `withdrawn`. All other enums in this document follow the same lowercase snake_case rule.

### 1.4 Normalized email addresses

Any field used for matching or uniqueness stores two values:

- `email` — as provided/for display (trimmed).
- `emailNormalized` — `email.trim().toLowerCase()` (no other transformation). Required whenever `email` is present; unique indexes and Gmail matching (W6.6 step 1) use only `emailNormalized`.

### 1.5 External provider identifiers

Gmail message/thread ids, GitHub repo ids and provider names are stored as **opaque strings exactly as the provider returns them** — never parsed, renumbered or assumed portable across accounts. Provider-scoped ids are always paired with `integrationId` (or `userId`) so two accounts can never collide.

### 1.6 Soft deletion policy

**Release 1 has no soft deletion (`deletedAt`) fields.** Rationale: the product has no trash/restore requirement in PROJECT_OVERVIEW; audit needs are met by append-only audit collections (`activityLogs`, `aiGenerations`, `emailSendAttempts`, `syncRuns`) which retain denormalized snapshots (§1.9) after the entity itself is deleted. User content (`jobs`, `applications`, `recruiters`, non-snapshot `documents`, artifacts) is **hard-deleted** with the cascade rules of §4.11. *(If a trash/restore feature is ever requested, it is a new, explicitly approved feature.)*

### 1.7 Sensitivity classification

| Class | Meaning | Handling |
|---|---|---|
| **S1 — Secret** | OAuth access/refresh tokens, API keys, encryption material | Encrypted at rest (D-17); server-only; never in API responses, logs or client bundles |
| **S2 — Confidential** | Personal PII: profile contact details, recruiter contact data, message content, generated personal documents, send recipients | Server-side only; returned to the browser only through session-authenticated, user-scoped endpoints |
| **S3 — Internal** | Operational/audit data and non-sensitive content: jobs, sync state, reminders, activity feed, repo metadata | Not public; normal session gating |
| **S4 — Derived index helpers** | Normalized/derived fields (`emailNormalized`, `urlNormalized`, `activeJobKey`) | Classified exactly like their parent document |

### 1.8 Ownership and userId scoping

Every application-owned collection carries required `userId`. **Every** query includes `userId` (from the authenticated session, never from the request body); lookups by `_id` are `findOne({_id, userId})` and return *not found* when either mismatches (no existence leak). Even though Release 1 is single-user (D-13), this discipline is non-negotiable per AGENTS.md security rules.

### 1.9 Redundancy policy

Redundant (denormalized) data is stored **only** where an explicit justification exists. Approved justifications used in this design:

| Redundancy | Justification |
|---|---|
| `activityLogs.{type,title,entityType,entityId}` | Historical snapshot — the feed must still render after the entity is deleted (§1.6) |
| `emailSendAttempts.subject`, `bodyHash` | Audit snapshot of exactly what was approved and sent (D-11) |
| `communications` headers/snippet | Gmail is the authoritative source; this is an approved minimal cache (D-05) |
| `applications.submittedDocumentVersions[]` (`documentId, format, sha256, submittedAt`) | Immutable historical snapshot of what was submitted (D-12) |
| `jobs.analysis` | Latest analysis result — the content of record for the job page (full call metadata in `aiGenerations`) |
| `recruiters.emailNormalized`, `jobs.urlNormalized` | Derived index/matching helpers (§1.4) |
| `integrations.lastSuccessAt/lastOutcome/consecutiveFailures` | Dashboard health without querying `syncRuns` on every load |
| `applications.followupCount/lastOutboundAt/lastInboundAt` | Suppression and scheduling checks without scanning `communications` (W8) |

Everything else is referenced, not copied.

### 1.10 Schema-level refinements vs DATA_LIFECYCLE.md (Step 11)

Called out explicitly so nothing changes silently:

1. **`applications.nextFollowupDate` is dropped.** DATA_LIFECYCLE W3.2 lists it on the initial application document; the final schema uses `reminders` as the **single source of truth** for follow-up dates (W8.1 already stores `dueDate` there) — keeping both would be unapproved redundancy (§1.9). No workflow behaviour changes.
2. **Terminal applications `$unset activeJobKey` (field removed), not `activeJobKey: null`.** DATA_LIFECYCLE W3.3 says "set to null"; with a partial unique index on `{activeJobKey: {$exists: true}}`, a *present* `null` would still be indexed and multiple nulls would violate uniqueness. Removing the field is the correct realization of the same rule (D-09 unchanged).
3. **Artifact autosave lives in a top-level `working` subdocument, not `versions[working]`** (DATA_LIFECYCLE W4.3). Behaviour identical — autosave never increments the version counter and never mutates saved versions — but `versions[]` stays strictly append-only, which makes immutability (D-12) enforceable by inspection.
4. **Submitted-document immutability is a flag, not a document `state`.** DATA_LIFECYCLE Diagram 7 shows `ready → snapshot`; the final schema stores `documents.isSnapshot: true` while `state` remains `generating|stored|ready|failed` (§3.5). This keeps the render state machine independent of the submission event and lets the application's `submittedDocumentVersions[]` be the single reference for what was submitted (D-12 unchanged).

---

## 2. Collection inventory

### 2.1 Application-owned collections (finalized — 15)

| # | Collection | Purpose (one line) | Volume expectation (single user) |
|---|---|---|---|
| 1 | `profiles` | Structured professional profile; AI grounding source | 1 document |
| 2 | `jobs` | Manually captured job opportunities | 10² – 10³ |
| 3 | `applications` | Application lifecycle + status history + submitted snapshot refs | 10² – 10³ |
| 4 | `recruiters` | Verified recruiter/contact records | 10² |
| 5 | `documents` | Document **metadata** (bytes live in GridFS) | 10² – 10³ |
| 6 | `applicationArtifacts` | Generated content per type per application, with versions | 10² – 10³ |
| 7 | `communications` | Normalized Gmail message cache + match state | 10³ – 10⁴ |
| 8 | `emailSendAttempts` | Idempotency records preventing duplicate sends | 10¹ – 10² |
| 9 | `integrations` | Per-provider connection state + encrypted credentials | single digits |
| 10 | `githubRepositories` | Cached GitHub repos + user selection | 10² |
| 11 | `emailSyncStates` | Gmail sync cursor + lock (1 per Gmail integration) | 1 |
| 12 | `syncRuns` | Sync run log (type, counts, outcome) | 10³ – 10⁴ (highest churn) |
| 13 | `reminders` | Follow-up due dates (max 2 per application) | 10² |
| 14 | `activityLogs` | Recent-activity feed / audit trail | 10³ – 10⁴ (high churn) |
| 15 | `aiGenerations` | AI call metadata log (provider, outcome, usage, evidence refs) | 10² – 10³ |

**No additional collections are introduced.** Specifically rejected, with reasons:

| Candidate | Why not |
|---|---|
| `threads` (Gmail threads) | Derived — `communications.threadId` + index answers every thread query (§3.7) |
| `matchSuggestions` | Embedded in the communication it belongs to (`matchSuggestion`, §3.7) |
| `followups` | `reminders` already models sequences 1–2; follow-up *history* is embedded on `applications.followupHistory[]` |
| `notifications` | Reminder **delivery** mechanism is undecided (D-20); no delivery = no queue to store. Revisit only if D-20 approves an external channel |
| `settings` | Single user: appearance preferences are client-side (`localStorage`); server-side config stays in env vars. Revisit only if a server-persisted setting is actually required |
| `documentOrphans` | Orphans are detected on demand by comparing GridFS files to `documents.gridFsFileId` (§6.6) — no bookkeeping collection needed |
| `usageCounters` | Quota/usage answers come from indexed aggregations over `documents`/`aiGenerations`; a counter would be a second thing that can drift |

### 2.2 Better Auth-managed collections (separate — not designed here)

- **Inspection result:** Better Auth is **not installed** and no adapter is configured in this repository, so the *actual* collection requirements of the configured adapter **cannot be determined from the repo today**. This is reported as a **pending dependency of D-03**, not invented.
- Per Better Auth's published MongoDB adapter documentation, defaults are the collections **`user`, `session`, `account`, `verification`** (configurable via `collectionNames`). **PENDING:** verify against the exact Better Auth version installed at implementation time, and decide whether to keep defaults or rename — then record any deviation in DECISIONS.md.
- **Separation rules (approved, D-03):** auth collections live in the same database but are **never read or written by application code**; application collections are **never read or written by Better Auth**. The only link is `userId` (§1.1). Auth indexes/ownership are the adapter's responsibility.
- Better Auth's `user.id` is a string by default → `userId: String` (§1.1), **PENDING** verification at adapter installation.

---

## 3. Collection schemas

Type legend: `ObjectId` · `String` · `Int` (int32) · `Long` (int64) · `Double` · `Boolean` · `Date` · `Array` · `Object`.
Columns: **Req** = required · **Null** = nullable · **Default** = applied server-side at insert.

### 3.1 `profiles`

**Purpose:** The single structured professional profile per user — source of truth for AI grounding (W2) and CV generation (W4).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | auth user id (§1.1); unique |
| `personal.fullName` | String | ✓ | ✗ | — | 1–120 chars |
| `personal.headline` | String | ✗ | ✓ | null | ≤ 200 |
| `personal.email` | String | ✗ | ✓ | null | format-validated (own contact email for CV) |
| `personal.phone` | String | ✗ | ✓ | null | ≤ 40, free-form |
| `personal.location` | String | ✗ | ✓ | null | ≤ 200 |
| `personal.links.linkedin` / `.github` / `.portfolio` | String | ✗ | ✓ | null | URL format, ≤ 500 each |
| `summary` | String | ✗ | ✓ | null | ≤ 5 000 (professional summary) |
| `experience` | Array\<Object\> | ✓ | ✗ | `[]` | each: `{id String, title String(1–120), company String(1–160), location?, start String(YYYY-MM), end String?(YYYY-MM), current Boolean, description?, bullets [String(≤1000)]}`; `end` null when `current: true` (§1.2) |
| `education` | Array\<Object\> | ✓ | ✗ | `[]` | `{id, institution, degree, fieldOfStudy?, start?, end?, current, details?}` |
| `skills` | Array\<Object\> | ✓ | ✗ | `[]` | `{category String?, items [String(1–80)]}` — no array-field index (§5.16) |
| `projects` | Array\<Object\> | ✓ | ✗ | `[]` | `{id, name, description?, tech [String], url?}` |
| `certifications` | Array\<Object\> | ✓ | ✗ | `[]` | `{id, name, issuer?, issued String?(YYYY-MM), expires?, credentialId?, url?}` |
| `achievements` | Array\<Object\> | ✓ | ✗ | `[]` | `{id, title, date String?(YYYY-MM), description?}` |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC (§1.2) |

- **Validation:** `$jsonSchema` requires `_id, userId, personal, experience, education, skills, projects, certifications, achievements, createdAt, updatedAt`; `personal.fullName` required; array item shapes enforced at depth by **Zod** (application level) — DB validates array-of-object, not deep item fields (§7.1).
- **Example:**

```json
{
  "_id": "670000000000000000000001",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "personal": {
    "fullName": "Alex Rivera",
    "headline": "Senior Product Designer",
    "email": "alex.rivera@example.com",
    "phone": "+880 1700 000000",
    "location": "Dhaka, Bangladesh",
    "links": { "linkedin": "https://linkedin.com/in/alexrivera", "github": "https://github.com/alexrivera", "portfolio": null }
  },
  "summary": "Product designer with 8 years building design systems and keyboard-first interfaces.",
  "experience": [
    { "id": "exp-1", "title": "Senior Product Designer", "company": "Acme Corp", "location": "Remote",
      "start": "2021-03", "end": null, "current": true,
      "description": "Owned checkout and billing UX.", "bullets": ["Led redesign that cut drop-off 12%"] }
  ],
  "education": [ { "id": "edu-1", "institution": "BUET", "degree": "BSc", "fieldOfStudy": "CSE", "start": "2013", "end": "2017", "current": false } ],
  "skills": [ { "category": "Design", "items": ["Design Systems", "Figma", "Prototyping"] } ],
  "projects": [], "certifications": [], "achievements": [],
  "createdAt": "2026-12-07T09:00:00Z", "updatedAt": "2026-12-07T09:00:00Z"
}
```

- **Relationships:** 1:1 with auth user; 1:1 with the master CV (`documents.kind = "master_cv"` for same `userId`); referenced *by value* (evidence ids) from `jobs.analysis` and artifact versions.
- **Sensitivity:** S2 (contact details). **Scoping:** `userId` required + unique (§5.1).
- **Step 16 implementation note:** PUT replaces the profile content fields from the validated payload while preserving `createdAt`/`userId` and refreshing `updatedAt`; `personal.links` is an optional sub-object; the unique `userId` index is created lazily by the repository. No demo profile data is seeded.

### 3.2 `jobs`

**Purpose:** Manually captured job opportunities (W1); holds the latest AI analysis (W2).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `title` | String | ✓ | ✗ | — | 1–200 |
| `company` | String | ✓ | ✗ | — | 1–160 |
| `location` | String | ✗ | ✓ | null | ≤ 200 |
| `employmentType` | String | ✓ | ✗ | — | enum `full_time\|part_time\|contract\|internship\|temporary\|other` |
| `workMode` | String | ✓ | ✗ | — | enum `remote\|hybrid\|onsite` |
| `salaryRange` | String | ✗ | ✓ | null | verbatim ≤ 200 — **no structured salary parsing in Release 1** (no query pattern needs it) |
| `url` | String | ✗ | ✓ | null | URL format ≤ 2000 |
| `urlNormalized` | String | ✗ | ✓ | — | present **iff** `url`; derived per §5.2 normalization (PENDING rules) |
| `deadline` | Date | ✗ | ✓ | null | UTC midnight of stated day (§1.2) |
| `description` | String | ✓ | ✗ | — | 10–100 000 chars (pasted text; cap is a **PENDING** size proposal) |
| `source` | String | ✓ | ✗ | `"manual"` | Release 1 = `manual` only (D-08); forward-compatible |
| `analysis` | Object? | ✗ | ✓ | null | latest result (D-35): `{analysisId String("ana_"+16hex), overallMatch Int(0–100), skillMatch Double(0–1), experienceRelevance Double(0–1), projectEvidence Double(0–1), qualificationCoverage Double(0–1), overview {summary String, keyRequirements [{label, importance: required|preferred}] (D-45; legacy rows store [String] and read as importance `unclassified`)}, matchedSkills [{skill, evidenceRef}], missingSkills [{skill, note, importance}], relevantProjects [{name, evidenceRef}], cvImprovements [String], qualificationGaps [String], recommendations {strategy String, priorityActions [{action, rationale}], tailoringAngles [String], avoidClaims [String]}, inputHash String, provider String, model String, generatedAt Date}`. Overall score is server-computed with adopted weights `weighted_v1` (D-33); the DTO adds `scoreMethod`/`scoreLimitations` at read time |
| `analysisHistory` | Array\<Object\> | ✗ | ✗ | `[]` | prior `analysis` objects, newest first, **capped at 10** (D-35). Saving a new latest pushes the previous latest here; no history is destroyed by regeneration except entries beyond the cap |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Validation:** `$jsonSchema` required set + enums; `description` length bounds; deep `analysis`/`analysisHistory` shape owned by strict Zod (appears only via server-side AI write, never client input). Analysis saves deliberately do **not** bump `updatedAt`, preserving it as the job-edit optimistic-concurrency token (D-35).
- **Example:**

```json
{
  "_id": "670000000000000000000010",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "title": "Staff Product Designer", "company": "Linear", "location": "US / EU",
  "employmentType": "full_time", "workMode": "remote",
  "salaryRange": "$185,000 – $215,000",
  "url": "https://linear.app/careers/staff-product-designer?ref=hn",
  "urlNormalized": "https://linear.app/careers/staff-product-designer",
  "deadline": "2026-12-15T00:00:00Z",
  "description": "Lead core workflow architecture and design systems at Linear…",
  "source": "manual",
  "analysis": {
    "analysisId": "ana_0123456789abcdef",
    "overview": { "summary": "Strong design-systems fit.", "keyRequirements": ["Design systems ownership"] },
    "overallMatch": 87, "skillMatch": 0.9, "experienceRelevance": 0.85,
    "projectEvidence": 0.8, "qualificationCoverage": 0.88,
    "matchedSkills": [ { "skill": "Design Systems", "evidenceRef": "profile:skills.0.items.0" } ],
    "missingSkills": [ { "skill": "Figma Tokens", "note": "not present in profile" } ],
    "relevantProjects": [], "cvImprovements": ["Quantify token-architecture impact"],
    "qualificationGaps": [],
    "recommendations": { "strategy": "Lead with documented design-system work.", "priorityActions": [ { "action": "Put design-system ownership first", "rationale": "First stated requirement" } ], "tailoringAngles": [], "avoidClaims": ["Do not claim Figma Tokens experience"] },
    "inputHash": "b1946ac92492d234", "provider": "groq", "model": "openai/gpt-oss-120b",
    "generatedAt": "2026-12-07T10:15:00Z"
  },
  "analysisHistory": [],
  "createdAt": "2026-12-07T09:30:00Z", "updatedAt": "2026-12-07T10:15:00Z"
}
```

- **Relationships:** referenced by `applications.jobId` (n:1); feeds recruiter/context matching (W6.6 step 4) via `company`.
- **Sensitivity:** S3. **Scoping:** `userId` in every query; URL duplicate key is per-user (§5.2).

### 3.3 `applications`

**Purpose:** Application lifecycle, status history, submitted snapshot references, follow-up counters (W3, W5, W8).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `jobId` | ObjectId | ✓ | ✗ | — | → `jobs._id`; must exist at create (W3.2) |
| `activeJobKey` | String | cond. | ✗ | — | `"{userId}:{jobId}"` **present only while non-terminal**; `$unset` on terminal transition (§1.10.2); unique partial index = D-09 |
| `status` | String | ✓ | ✗ | `"saved"` | enum §1.3; transitions validated server-side against the approved lifecycle |
| `statusHistory` | Array\<Object\> | ✓ | ✗ | `[]` | append-only `{from String? (null on first), to String, at Date, note String?(≤500)}`; **never rewritten** |
| `recruiterId` | ObjectId? | ✗ | ✓ | null | → `recruiters._id`; single recruiter per application |
| `submittedDocumentVersions` | Array\<Object\> | ✓ | ✗ | `[]` | snapshot refs `{documentId ObjectId, format pdf\|docx, sha256 String(64 hex), submittedAt Date}`; **append-only, immutable** (D-12) |
| `submittedAt` | Date? | ✗ | ✓ | null | first submission instant |
| `appliedVia` | String? | ✗ | ✓ | null | enum `email\|portal` (W5.1) |
| `followupCount` | Int | ✓ | ✗ | `0` | 0–2 (D-10 hard cap) |
| `followupHistory` | Array\<Object\> | ✓ | ✗ | `[]` | append-only `{sequence Int(1\|2), at Date, artifactId ObjectId?, outcome sent\|suppressed, reason?}` |
| `lastCommunicationAt` / `lastOutboundAt` / `lastInboundAt` | Date? | ✗ | ✓ | null | suppression/scheduling helpers (§1.9) |
| `notes` | String? | ✗ | ✓ | null | ≤ 5 000 |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Validation:** status enum + `followupCount` range in `$jsonSchema`; lifecycle transition legality, append-only rules and `activeJobKey` set/unset discipline are **Zod + service-layer** rules (DB cannot express them).
- **Example:**

```json
{
  "_id": "670000000000000000000020",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "jobId": "670000000000000000000010",
  "activeJobKey": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607:670000000000000000000010",
  "status": "applied",
  "statusHistory": [
    { "from": null, "to": "saved", "at": "2026-11-26T08:00:00Z", "note": "created" },
    { "from": "saved", "to": "preparing", "at": "2026-11-26T09:10:00Z" },
    { "from": "preparing", "to": "ready_for_review", "at": "2026-11-27T11:00:00Z" },
    { "from": "ready_for_review", "to": "applied", "at": "2026-11-28T14:32:00Z", "note": "email sent" }
  ],
  "recruiterId": "670000000000000000000030",
  "submittedDocumentVersions": [
    { "documentId": "670000000000000000000040", "format": "pdf",
      "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "submittedAt": "2026-11-28T14:32:00Z" }
  ],
  "submittedAt": "2026-11-28T14:32:00Z", "appliedVia": "email",
  "followupCount": 0, "followupHistory": [],
  "lastCommunicationAt": "2026-11-28T14:32:00Z", "lastOutboundAt": "2026-11-28T14:32:00Z", "lastInboundAt": null,
  "notes": "Highlight Checkout UI latency improvements if Elena replies.",
  "createdAt": "2026-11-26T08:00:00Z", "updatedAt": "2026-11-28T14:32:00Z"
}
```

- **Relationships:** n:1 `jobs`; 0..1 `recruiterId`; 1:n artifacts, documents (snapshots), reminders, communications, send attempts.
- **Sensitivity:** S3 (metadata) — submitted content lives in `documents`. **Scoping:** `userId` everywhere; uniqueness key includes `userId` (§5.3).

### 3.4 `recruiters`

**Purpose:** Verified recruiter/contact records with provenance and verification state (W7). Identity/contact fields are **user-entered or verbatim-copied from a real Gmail message — never generated**.

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `fullName` | String | ✓ | ✗ | — | 1–120 |
| `designation` | String? | ✗ | ✓ | null | ≤ 160 |
| `company` | String | ✓ | ✗ | — | 1–160 |
| `email` | String? | ✗ | ✓ | null | format-validated |
| `emailNormalized` | String? | ✗ | ✓ | — | present iff `email` (§1.4); unique per user |
| `linkedinUrl` | String? | ✗ | ✓ | null | URL ≤ 500 |
| `contactSource` | String | ✓ | ✗ | — | 1–300: where the user found them (e.g. `"Careers page"` or `"gmail:<gmailMessageId>"`) |
| `createdVia` | String | ✓ | ✗ | `"manual"` | enum `manual\|gmail_prefill` (W7.1) |
| `sourceMessageId` | String? | ✗ | ✓ | null | Gmail message id for prefill provenance (opaque string, §1.5) |
| `verificationStatus` | String | ✓ | ✗ | `"unverified"` | enum `unverified\|user_confirmed\|verified_work_email` (W7.2 as narrowed by D-42 — `stale` removed: no staleness rule exists) |
| `verificationHistory` | Array\<Object\> | ✓ | ✗ | `[]` | append-only `{status, at Date, reason String?}` — historical snapshot (§1.9) |
| `lastContactedAt` | Date? | ✗ | ✓ | null | set from confirmed outbound communications |
| `notes` | String? | ✗ | ✓ | null | ≤ 5 000 |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Validation:** `$jsonSchema` required set + enum; email format + `emailNormalized` consistency (`emailNormalized === email.trim().toLowerCase()`) enforced by Zod.
- **Example:**

```json
{
  "_id": "670000000000000000000030",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "fullName": "Elena Rostova", "designation": "Design Recruiting Lead", "company": "Stripe",
  "email": "erostova@stripe.com", "emailNormalized": "erostova@stripe.com",
  "linkedinUrl": "https://linkedin.com/in/elenarostova",
  "contactSource": "gmail:670000000000000000000099",
  "createdVia": "gmail_prefill", "sourceMessageId": "670000000000000000000099",
  "verificationStatus": "verified_work_email",
  "verificationHistory": [
    { "status": "unverified", "at": "2026-11-20T10:00:00Z", "reason": "created from Gmail prefill" },
    { "status": "user_confirmed", "at": "2026-11-20T10:02:00Z" },
    { "status": "verified_work_email", "at": "2026-11-28T15:10:00Z", "reason": "inbound reply from this address" }
  ],
  "lastContactedAt": "2026-11-28T14:32:00Z",
  "notes": null,
  "createdAt": "2026-11-20T10:00:00Z", "updatedAt": "2026-11-28T15:10:00Z"
}
```

- **Relationships:** referenced by `applications.recruiterId` (1:n) and `communications.recruiterId` (1:n).
- **Sensitivity:** S2 (third-party personal contact data). **Scoping:** `userId` everywhere; email uniqueness per user (§5.4).

### 3.5 `documents`

**Purpose:** **Metadata only** for every stored file — master CV uploads, library uploads (Step 20) and rendered exports. Bytes live in GridFS bucket `careerpilotFiles` (§6). This collection is never renamed and never holds file content.

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `kind` | String | ✓ | ✗ | — | enum `master_cv\|artifact_export\|upload` — `upload` = generic Document Library file (D-30) |
| `state` | String | ✓ | ✗ | — | enum `generating\|stored\|ready\|failed` — `stored` = committed raw upload (master CV, library upload); `ready` = committed rendered export; **`snapshot` is a flag, not a state** (see `isSnapshot`) |
| `gridFsFileId` | ObjectId? | ✗ | ✓ | null | → `careerpilotFiles.files._id`; null while `generating`/`failed` (commit point, §6.4) |
| `artifactVersionId` | ObjectId? | cond. | ✗ | — | required when `kind = artifact_export`; → `applicationArtifacts._id` (the version exported) |
| `masterCvVersion` | Int? | cond. | ✗ | — | required when `kind = master_cv`; ≥ 1, monotonically increasing per user |
| `format` | String | ✓ | ✗ | — | enum `pdf\|docx\|md\|txt` — exports: `pdf\|docx` only; final accepted upload set **PENDING (D-16)** |
| `originalName` | String? | ✗ | ✓ | null | sanitized ≤ 255 (display only; never used as a GridFS key) |
| `mimeType` | String? | ✗ | ✓ | null | allow-list: `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `text/plain`, `text/markdown` (**PENDING D-16**) |
| `sizeBytes` | Long? | ✗ | ✓ | null | > 0; ≤ max upload (**PENDING**, proposal 10 MB) |
| `sha256` | String? | ✗ | ✓ | null | 64 lowercase hex; computed server-side over the bytes (§6.3) |
| `generationKey` | String? | cond. | ✗ | — | required when `kind = artifact_export`: `"{artifactVersionId}:{format}"`; unique per user (W4.7 idempotency) |
| `replacedBy` | ObjectId? | ✗ | ✓ | null | **D-30:** set on a superseded `kind = upload` row → `_id` of its successor; null/absent = current version of the logical document. Mirrors the Master CV append-only pattern (W9.5): a replacement is always a **new row**, bytes are never overwritten |
| `applicationId` | ObjectId? | ✗ | ✓ | null | **D-30:** soft document → application link (association); → `applications._id`. Pointer lives only on this row, so deleting either side never leaves dangling data on the other. Allowed for `kind = upload` only — the Master CV stays a global baseline |
| `category` | String? | ✗ | ✓ | null | **D-43:** enum `master_cv\|tailored_cv\|cover_letter\|other`; stored for `kind = upload` only, absent on legacy rows (read as `other`; `master_cv` rows read kind-derived). No migration — additive + lazy |
| `isSnapshot` | Boolean | ✓ | ✗ | `false` | set `true` when referenced by `applications.submittedDocumentVersions`; **deletion blocked while true** (D-12) |
| `error` | Object? | ✗ | ✓ | null | only when `state = failed`: `{code String(≤64), message String(≤500)}` |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |
| `readyAt` | Date? | ✗ | ✓ | null | when `state` became `ready`/`stored` |

- **Validation:** `$jsonSchema` enforces required/conditional basics (`kind`, `state`, enums, size bounds). Cross-field rules (export ⇒ `artifactVersionId` + `generationKey`; upload ⇒ `gridFsFileId` + `sha256`) are **Zod** rules (§7.1).
- **Example (exported CV):**

```json
{
  "_id": "670000000000000000000040",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "kind": "artifact_export", "state": "ready",
  "gridFsFileId": "670000000000000000000041",
  "artifactVersionId": "670000000000000000000051",
  "masterCvVersion": null,
  "format": "pdf", "originalName": "Alex_Rivera_Stripe_CV_v3.pdf",
  "mimeType": "application/pdf", "sizeBytes": 184320,
  "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "generationKey": "670000000000000000000051:pdf",
  "isSnapshot": true, "error": null,
  "createdAt": "2026-11-28T13:50:00Z", "updatedAt": "2026-11-28T13:51:00Z",
  "readyAt": "2026-11-28T13:51:00Z"
}
```

- **Relationships:** 0..1 → GridFS file; n:1 `applicationArtifacts` (exports); n:1 `applications` via optional `applicationId` (D-30 soft link, `kind = upload` only); version chains for `kind = upload` linked by `replacedBy` (self-reference); referenced by `applications.submittedDocumentVersions[]`.
- **Versioning (D-30):** a logical document's history is the `replacedBy` chain — newest row reachable from any older row, and the list endpoint shows only the chain tip (superseded rows are served exclusively by `GET /documents/:id/versions`). Version numbers are derived from the chain, not stored.
- **Sensitivity:** S2 (CV content is personal data — classified with the bytes it describes). **Scoping:** `userId` everywhere (§5.5).

### 3.6 `applicationArtifacts`

**Purpose:** One document per (application, artifact type) holding all saved versions of generated content — tailored CV, cover letter, application email, recruiter introduction, LinkedIn message, follow-up email (W4, W7, W8).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK — this id is what `artifactVersionId`-style references resolve to for the *artifact*; individual versions are addressed as `{_id, version}` (see §4.4) |
| `userId` | String | ✓ | ✗ | — | scope |
| `applicationId` | ObjectId | ✓ | ✗ | — | → `applications._id` |
| `type` | String | ✓ | ✗ | — | enum `tailored_cv\|cover_letter\|application_email\|recruiter_intro\|linkedin_message\|followup_email` |
| `currentVersion` | Int | ✓ | ✗ | `0` | ≥ 0; count of **explicitly saved** versions; `0` = only autosaved working copy exists |
| `working` | Object? | ✗ | ✓ | null | autosave target (§1.10.3): `{content Object, contentHash String(64 hex), savedAt Date, basedOnVersion Int?}` — **never counts as a version** |
| `versions` | Array\<Object\> | ✓ | ✗ | `[]` | **append-only**; each `{version Int(≥1, strictly increasing), kind String(draft\|approved\|superseded\|snapshot), content Object, contentHash String, evidenceRefs [String], savedAt Date, approvedAt Date?, submittedAt Date?, label String?(≤120), generation Object?{provider, model, at}}` |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Immutability rules (D-12):** `versions[i].content`, `contentHash`, `evidenceRefs`, `savedAt` are **never modified after insert**. Only `kind` moves forward (`draft → approved → superseded`, and `draft/approved → snapshot` on submission) with `approvedAt`/`submittedAt` set once. Enforced by the service layer; `$jsonSchema` cannot express it.
- **Content typing:** `content` is an **object** whose deep shape differs per `type` (sections for CV; subject+body for email; …). MongoDB validates `type: object` only; **Zod owns the per-type deep schema** (§7.1). `content` size bounded by Zod (proposal ≤ 200 KB serialized).
- **Step 21 generation behavior:** generation/revision writes only `working`; an explicit save appends the next immutable version by CAS on `currentVersion`; regeneration replaces `working` and never rewrites `versions[]`. The `section` AI kind improves one section inside the existing `tailored_cv` working copy and does not create a separate type. Step 21 does **not** populate `versions[].generation`; provider/model provenance for a call is retained in the metadata-only `aiGenerations` log (§3.15). Approval/submission kind transitions remain outside Step 21.
- **Example:**

```json
{
  "_id": "670000000000000000000050",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "applicationId": "670000000000000000000020",
  "type": "tailored_cv",
  "currentVersion": 3,
  "working": null,
  "versions": [
    { "version": 1, "kind": "superseded",
      "content": { "sections": [ { "heading": "Experience", "blocks": ["…"] } ] },
      "contentHash": "1b16b7f5a0d5a5a0", "evidenceRefs": ["CV-1", "CV-3", "G-2"],
      "savedAt": "2026-11-26T10:00:00Z", "approvedAt": null, "submittedAt": null,
      "label": "First draft", "generation": { "provider": "groq", "model": "openai/gpt-oss-120b", "at": "2026-11-26T09:55:00Z" } },
    { "version": 3, "kind": "snapshot",
      "content": { "sections": [ { "heading": "Experience", "blocks": ["…final…"] } ] },
      "contentHash": "a3f9c2e18b4d5670", "evidenceRefs": ["CV-1", "CV-3", "G-2", "J-4"],
      "savedAt": "2026-11-28T13:40:00Z", "approvedAt": "2026-11-28T13:45:00Z",
      "submittedAt": "2026-11-28T14:32:00Z", "label": "Submitted version",
      "generation": { "provider": "groq", "model": "openai/gpt-oss-120b", "at": "2026-11-26T09:55:00Z" } }
  ],
  "createdAt": "2026-11-26T09:55:00Z", "updatedAt": "2026-11-28T14:32:00Z"
}
```

- **Relationships:** n:1 `applications`; 1:n `documents` (exports of a version); version-level snapshot refs mirrored in `applications.submittedDocumentVersions[]`.
- **Sensitivity:** S2 (generated personal content). **Scoping:** `userId` + unique per `(userId, applicationId, type)` (§5.6).

### 3.7 `communications`

**Purpose:** Normalized cache of Gmail messages (inbound and outbound) with thread linkage, match state and minimal content (W5.7, W6, W7.7). Gmail remains authoritative; this is an approved minimal cache (D-05).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `integrationId` | ObjectId | ✓ | ✗ | — | → `integrations._id` (the Gmail account this message belongs to) |
| `gmailMessageId` | String | ✓ | ✗ | — | opaque provider id (§1.5); **unique per integration** = dedupe key |
| `threadId` | String | ✓ | ✗ | — | opaque Gmail thread id; grouping + matching step 2 |
| `internalDate` | Date | ✓ | ✗ | — | message timestamp from Gmail (UTC) |
| `direction` | String | ✓ | ✗ | — | enum `inbound\|outbound` |
| `from` | String | ✓ | ✗ | — | sender address (display/original) |
| `fromName` | String? | ✗ | ✓ | null | ≤ 200 |
| `to` / `cc` | Array\<String\> | ✓ | ✗ | `[]` | address strings ≤ 320 each; capped at 20 entries |
| `subject` | String | ✓ | ✗ | `""` | ≤ 500 |
| `snippet` | String | ✓ | ✗ | `""` | ≤ 2 048 chars (**adopted Step 23**) — no full bodies, no attachments (D-05) |
| `rfcMessageId` | String? | ✗ | ✓ | null | `Message-ID` header when present — used for send reconciliation (W5.7) |
| `attachmentMeta` | Array\<Object\> | ✓ | ✗ | `[]` | metadata only: `{name ≤255, mimeType ≤120, sizeBytes Long}` — **bytes are never downloaded or stored** |
| `recruiterId` | ObjectId? | ✗ | ✓ | null | confirmed link (W6.6) |
| `applicationId` | ObjectId? | ✗ | ✓ | null | confirmed link |
| `matchState` | String | ✓ | ✗ | `"unmatched"` | enum `unmatched\|needs_review\|confirmed` |
| `matchSource` | String? | ✗ | ✓ | null | enum `email\|thread\|application\|context\|ai\|manual` — which priority step produced the link |
| `matchSuggestion` | Object? | ✗ | ✓ | null | AI proposal (never auto-applied, W6.6): `{recruiterId?, applicationId?, confidence Double(0–1), reason String(≤500), suggestedAt Date}` |
| `sendAttemptId` | ObjectId? | ✗ | ✓ | null | set for outbound messages created by our send flow → `emailSendAttempts._id` |
| `deletedInGmail` | Boolean | ✓ | ✗ | `false` | set when Gmail History reports the message removed; row retained (§4.7) |
| `processedAt` | Date | ✓ | ✗ | `now` | when ingest+matching completed |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Validation:** `$jsonSchema` enums/lengths; address/snippet caps also enforced by Zod at ingest (untrusted external input).
- **Step 23 ingest:** Gmail `messages.get` is called with `format=metadata` only (From/To/Cc/Subject/Date/Message-ID headers + snippet + labels). Labels are used transiently (`SENT` → `direction: outbound`) and **not stored**; `attachmentMeta` is collected only when a payload carries MIME parts (metadata responses normally carry none). Dedupe is insert-and-ignore on `uniq_gmail_msg_per_integration`; History deletions set `deletedInGmail: true` and keep the row. Matching follows W6.6 steps 1–4 in Step 23 (exact email/thread/confirmed-relationship auto-confirm; context suggestions and everything unresolved go to `needs_review`; AI matching is not implemented).
- **Example:**

```json
{
  "_id": "670000000000000000000060",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "integrationId": "670000000000000000000070",
  "gmailMessageId": "18f2a9c0b7d4e5a3",
  "threadId": "18f2a9c0b7d4e5a1",
  "internalDate": "2026-11-28T15:10:00Z",
  "direction": "inbound",
  "from": "erostova@stripe.com", "fromName": "Elena Rostova",
  "to": ["alex.rivera@example.com"], "cc": [],
  "subject": "Re: Staff Product Designer application",
  "snippet": "Thanks Alex — your background looks strong. Are you available for a call Tuesday?",
  "rfcMessageId": "<CA+9x2@mail.gmail.com>",
  "attachmentMeta": [],
  "recruiterId": "670000000000000000000030",
  "applicationId": "670000000000000000000020",
  "matchState": "confirmed", "matchSource": "email",
  "matchSuggestion": null, "sendAttemptId": null,
  "deletedInGmail": false,
  "processedAt": "2026-11-28T15:11:00Z",
  "createdAt": "2026-11-28T15:11:00Z", "updatedAt": "2026-11-28T15:11:00Z"
}
```

- **Relationships:** n:1 `integrations`; 0..1 → `recruiters`, `applications`, `emailSendAttempts`; thread grouping by `threadId` (no thread collection).
- **Sensitivity:** S2 (message content + addresses). **Scoping:** `userId` on every query; dedupe key is integration-scoped (§5.7).

### 3.8 `emailSendAttempts`

**Purpose:** The duplicate-send gate (W5.5): one document per approved send intent, inserted **before** Gmail is called; unique `sendKey` makes a second send impossible.

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `sendKey` | String | ✓ | ✗ | — | idempotency key **adopted Step 24**: `"{applicationId}:{artifactId}:{recipientNormalized}:{attemptNonce}"`; **unique index** |
| `attemptNonce` | String | ✓ | ✗ | — | fresh per *user-approved* attempt; a retry after confirmed failure uses a new nonce → new key (old row retained) |
| `applicationId` | ObjectId | ✓ | ✗ | — | → `applications._id` |
| `artifactVersionId` | ObjectId | ✓ | ✗ | — | the exact approved artifact document; `version` + `contentHash` below bind the exact version |
| `version` | Int | ✓ | ✗ | — | approved artifact version number (**Step 24 additive**) |
| `contentHash` | String | ✓ | ✗ | — | sha256 of the approved version content (**Step 24 additive**; mirrors `bodyHash`) |
| `sequence` | Int | ✓ | ✗ | — | follow-up sequence `1\|2` (**Step 24 additive**) |
| `recipient` | Object | ✓ | ✗ | — | `{email String, emailNormalized String}` (§1.4) |
| `subject` | String | ✓ | ✗ | — | ≤ 500 — audit snapshot (§1.9) |
| `bodyHash` | String | ✓ | ✗ | — | sha256 of approved body — proves what was approved vs. sent |
| `attachmentDocumentIds` | Array\<ObjectId\> | ✓ | ✗ | `[]` | → `documents._id`; all must be `ready` at approval |
| `state` | String | ✓ | ✗ | `"pending"` | enum `pending\|sending\|sent\|failed\|unknown` (W5.6 + Step 24 `sending` claim); transitions only forward except `unknown → sent\|failed` via reconciliation |
| `failureCode` | String? | ✗ | ✓ | null | enum `precheck_failed\|gmail_error\|not_found\|timeout\|unknown_error`; required when `state = failed` |
| `failureMessage` | String? | ✗ | ✓ | null | ≤ 1 000, sanitized (no credentials) |
| `gmailMessageId` | String? | ✗ | ✓ | null | provider id on success |
| `threadId` | String? | ✗ | ✓ | null | Gmail thread id returned on send (**Step 24 additive**) |
| `rfcMessageId` | String? | ✗ | ✓ | null | captured header used by Sent-folder reconciliation (W5.7) |
| `approvedAt` | Date | ✓ | ✗ | — | explicit user approval instant (D-11 evidence) |
| `claimedAt` | Date? | ✗ | ✓ | null | atomic `pending → sending` claim instant (**Step 24 additive**) |
| `sentAt` / `reconciledAt` | Date? | ✗ | ✓ | null | set on `sent` / after reconciliation |
| `reconcileChecks` | Int | ✓ | ✗ | `0` | bounded reconciliation attempts (W5.7) |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Validation:** `$jsonSchema` required set, enums, `state/failureCode` consistency at the service layer; `sendKey` uniqueness is the DB guarantee.
- **Example:**

```json
{
  "_id": "670000000000000000000080",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "sendKey": "670000000000000000000020:670000000000000000000051:erostova@stripe.com:n4x9q2",
  "attemptNonce": "n4x9q2",
  "applicationId": "670000000000000000000020",
  "artifactVersionId": "670000000000000000000051",
  "recipient": { "email": "erostova@stripe.com", "emailNormalized": "erostova@stripe.com" },
  "subject": "Staff Product Designer application — Alex Rivera",
  "bodyHash": "5d41402abc4b2a76b9719d911017c592",
  "attachmentDocumentIds": ["670000000000000000000040"],
  "state": "sent", "failureCode": null, "failureMessage": null,
  "gmailMessageId": "18f2a9c0b7d4e5a9", "rfcMessageId": "<CA+7y1@mail.gmail.com>",
  "approvedAt": "2026-11-28T14:31:00Z", "sentAt": "2026-11-28T14:32:00Z",
  "reconciledAt": null, "reconcileChecks": 0,
  "createdAt": "2026-11-28T14:31:30Z", "updatedAt": "2026-11-28T14:32:05Z"
}
```

- **Relationships:** n:1 `applications`; → the approved artifact version; 0..1 → `communications` (outbound row via `sendAttemptId`).
- **Sensitivity:** S2 (recipient + content hashes). **Scoping:** `userId` + unique `sendKey` (§5.8).

### 3.9 `integrations`

**Purpose:** Per-provider connection state and **encrypted** credentials (Gmail, GitHub, AI providers), plus operational health counters (W6.2, W10.5).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `provider` | String | ✓ | ✗ | — | Release 1 values: `gmail`, `github`; AI providers as `ai:<name>`. Step 21 registry contains `ai:groq` (D-07); Zod-owned enum, DB checks `String` only (future providers must not require a migration) |
| `status` | String | ✓ | ✗ | `"connected"` | enum `connected\|reauth_required\|error` (absence of the document = not connected) |
| `scopes` | Array\<String\> | ✓ | ✗ | `[]` | granted OAuth scopes (the set GitHub/Google actually returned, never the requested set); GitHub: `[]` for the zero-scope public connect, `repo` only after the explicit private-repository consent (D-24); Gmail: `gmail.readonly` only in Step 23 (D-23/D-37; `gmail.send` deferred to D-19) |
| `accessTokenEncrypted` | String? | ✗ | ✓ | null | **S1** — encrypted envelope (§7.4); for AI providers this holds the API key |
| `refreshTokenEncrypted` | String? | ✗ | ✓ | null | **S1** — Gmail/GitHub only |
| `apiKeyEncrypted` | String? | ✗ | ✓ | null | **S1** — alternate slot if a provider uses a distinct key field |
| `tokenExpiresAt` | Date? | ✗ | ✓ | null | plaintext expiry (not secret) |
| `encryptionMeta` | Object? | ✗ | ✓ | null | `{alg String, keyVersion Int}` — rotation support; **mechanism implemented in Step 22**: `AES-256-GCM`, `keyVersion: 1`, `v1:` envelope (D-17) |
| `config` | Object? | ✗ | ✓ | null | non-secret settings, Zod-owned: GitHub stores the account slot `{githubId Int, login String, name String?, avatarUrl String?, profileUrl String?, privateAccess Boolean}`; Gmail stores `{emailAddress String, messagesTotal Int?, threadsTotal Int?}` (Step 23, stable account identity from `users.getProfile`); AI providers use `{quotaExhaustedUntil Date?, preferredModel String?, consent {grantedAt Date, version String, provider String}}` (D-34). The Step 21 AI API key lives only in server env and is **not** stored in this row |
| `lastOutcome` | String? | ✗ | ✓ | null | last sync/send/call outcome (operational cache §1.9) |
| `lastSuccessAt` | Date? | ✗ | ✓ | null | |
| `consecutiveFailures` | Int | ✓ | ✗ | `0` | drives `reauth_required`/backoff decisions |
| `connectedAt` | Date? | ✗ | ✓ | null | |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Validation:** required set; **all secret fields rejected by any API projection** (§7.5). For Step 21 AI state rows, `status: "connected"` means current D-34 consent is granted; revocation removes `config.consent` and sets `status: "reauth_required"`. `config.quotaExhaustedUntil` is persisted only for reliable provider backoffs >30 s. For Gmail (Step 23/D-37), disconnect clears token columns and sets `reauth_required` while retaining the row, minimal cache, and cursor; a different-account reconnect deletes the old account's communications/sync state/runs first.
- **Example:**

```json
{
  "_id": "670000000000000000000070",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "provider": "gmail", "status": "connected",
  "scopes": ["https://www.googleapis.com/auth/gmail.readonly"],
  "accessTokenEncrypted": "v1:base64(iv|tag|ct)…", "refreshTokenEncrypted": "v1:base64(iv|tag|ct)…",
  "apiKeyEncrypted": null, "tokenExpiresAt": "2026-12-07T12:00:00Z",
  "encryptionMeta": { "alg": "AES-256-GCM", "keyVersion": 1 },
  "config": { "quotaExhaustedUntil": null },
  "lastOutcome": "succeeded", "lastSuccessAt": "2026-12-07T11:45:00Z",
  "consecutiveFailures": 0, "connectedAt": "2026-11-15T08:00:00Z",
  "createdAt": "2026-11-15T08:00:00Z", "updatedAt": "2026-12-07T11:45:00Z"
}
```

- **Relationships:** 1:1 `emailSyncStates` (Gmail); 1:n `syncRuns`, `communications`, `githubRepositories`.
- **Sensitivity:** **S1** (credentials) + S3 (status). **Scoping:** unique per `(userId, provider)` (§5.9).

### 3.10 `githubRepositories`

**Purpose:** Cached GitHub repositories with the user's explicit evidence selection (W2.3, PRODUCT_OVERVIEW §4E).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `integrationId` | ObjectId? | ✗ | ✓ | null | → `integrations._id`; optional so a cached list survives disconnect |
| `githubId` | Long | ✓ | ✗ | — | provider's numeric repo id, stored as int64 (opaque, §1.5) |
| `fullName` | String | ✓ | ✗ | — | `owner/repo` ≤ 200 |
| `name` | String | ✓ | ✗ | — | ≤ 100 |
| `description` | String? | ✗ | ✓ | null | ≤ 1 000 |
| `htmlUrl` | String | ✓ | ✗ | — | ≤ 500 |
| `language` | String? | ✗ | ✓ | null | ≤ 50 |
| `topics` | Array\<String\> | ✗ | ✗ | `[]` | ≤ 50 entries × ≤ 100 (Step 22, D-32) |
| `stars` | Int | ✓ | ✗ | `0` | ≥ 0 |
| `isPrivate` | Boolean | ✓ | ✗ | `false` | private repos only with consent (§4) |
| `isFork` | Boolean | ✓ | ✗ | `false` | display-only filter (Step 22, D-32) |
| `isArchived` | Boolean | ✓ | ✗ | `false` | display-only (Step 22, D-32) |
| `defaultBranch` | String? | ✗ | ✓ | null | ≤ 255 (Step 22, D-32) |
| `githubUpdatedAt` | Date? | ✗ | ✓ | null | provider's `updated_at`; display-only, **not** an app timestamp (Step 22, D-32) |
| `selected` | Boolean | ✓ | ✗ | `false` | user's explicit evidence selection — written only by an explicit PATCH, never by a sync |
| `selectedAt` | Date? | ✗ | ✓ | null | when selected |
| `lastSyncedAt` | Date | ✓ | ✗ | `now` | last GitHub API refresh |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Validation:** required set, ranges; deep response validation of GitHub payloads by Zod at ingest.
- **Example:**

```json
{
  "_id": "670000000000000000000090",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "integrationId": "670000000000000000000071",
  "githubId": 812345678, "fullName": "alexrivera/design-tokens", "name": "design-tokens",
  "description": "Open-source token pipeline used by my portfolio site.",
  "htmlUrl": "https://github.com/alexrivera/design-tokens", "language": "TypeScript",
  "topics": ["design-systems", "tokens"], "stars": 42,
  "isPrivate": false, "isFork": false, "isArchived": false, "defaultBranch": "main",
  "githubUpdatedAt": "2026-11-30T18:12:00Z",
  "selected": true, "selectedAt": "2026-11-16T09:00:00Z",
  "lastSyncedAt": "2026-12-01T07:30:00Z",
  "createdAt": "2026-11-16T08:00:00Z", "updatedAt": "2026-12-01T07:30:00Z"
}
```

- **Lifecycle (Step 22):** upserted by `(userId, githubId)` on a manual sync with one shared `lastSyncedAt`; `$setOnInsert` owns `selected: false`, so an explicit selection survives every refresh. Rows the provider no longer returns are **kept** and flagged stale by comparing `lastSyncedAt` with `integrations.lastSuccessAt` (never deleted automatically). Disconnect sets `integrationId` to null and keeps the rows; reconnecting a **different** GitHub account deletes the user's cached rows so one account's private repository names never survive into another account's session (D-32).
- **Relationships:** n:1 `integrations`; referenced by evidence ids (`G-*`) inside `jobs.analysis` / artifact `evidenceRefs` (by value).
- **Sensitivity:** S3 (private-repo names are consent-gated). **Scoping:** unique per `(userId, githubId)` (§5.10).

### 3.11 `emailSyncStates`

**Purpose:** Exactly one document per Gmail integration: sync cursor, last-success tracking and the sync lock (W6.4). This is the *only* mutable sync control record.

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `integrationId` | ObjectId | ✓ | ✗ | — | → `integrations._id`; **unique** (1:1) |
| `cursorState` | String | ✓ | ✗ | `"none"` | enum `none\|valid\|expired` (W6.4/W6.8) |
| `historyId` | String? | ✗ | ✗* | null | Gmail history cursor; opaque string; required when `cursorState = valid` (service-layer rule) |
| `lastSyncAt` | Date? | ✗ | ✓ | null | any run finish |
| `lastSuccessAt` | Date? | ✗ | ✓ | null | last `succeeded` run — dashboard health |
| `lastOutcome` | String? | ✗ | ✓ | null | `succeeded\|partial\|failed\|skipped` |
| `initialSyncCompleted` | Boolean | ✓ | ✗ | `false` | gates W6.3 vs W6.4 path selection |
| `lockOwner` | String? | ✗ | ✓ | null | run id holding the lock; null = free |
| `lockExpiresAt` | Date? | ✗ | ✓ | null | stale-lock expiry (**adopted 10 min, Step 23/D-37**) |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Example:**

```json
{
  "_id": "6700000000000000000000a0",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "integrationId": "670000000000000000000070",
  "cursorState": "valid", "historyId": "1284573",
  "lastSyncAt": "2026-12-07T11:45:00Z", "lastSuccessAt": "2026-12-07T11:45:00Z",
  "lastOutcome": "succeeded", "initialSyncCompleted": true,
  "lockOwner": null, "lockExpiresAt": null,
  "createdAt": "2026-11-15T08:00:05Z", "updatedAt": "2026-12-07T11:45:00Z"
}
```

- **Relationships:** 1:1 `integrations` (Gmail only).
- **Sensitivity:** S3. **Scoping:** `userId` + unique `integrationId` (§5.11).
- ⚠️ **No TTL index may ever be placed on `lockExpiresAt` or any field of this collection** — TTL deletes *whole documents*; it would destroy the cursor (§5.17).

### 3.12 `syncRuns`

**Purpose:** Append-only run log for every sync attempt — retries, outcomes and counters (W6). Highest-churn collection alongside `activityLogs`.

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `integrationId` | ObjectId | ✓ | ✗ | — | → `integrations._id` |
| `type` | String | ✓ | ✗ | — | enum `initial\|incremental\|resync\|reconcile` |
| `trigger` | String | ✓ | ✗ | — | enum `scheduler\|manual\|oauth` |
| `startedAt` | Date | ✓ | ✗ | `now` | |
| `finishedAt` | Date? | ✗ | ✓ | null | |
| `outcome` | String | ✓ | ✗ | `"running"` | enum `running\|succeeded\|partial\|failed\|skipped` |
| `counters` | Object | ✓ | ✗ | zeros | `{messagesSeen Int, added Int, deduped Int, matched Int, needsReview Int, batches Int}` all ≥ 0 |
| `error` | Object? | ✗ | ✓ | null | `{code String?(≤64), message String?(≤500)}` on `failed`/`partial` |
| `durationMs` | Int? | ✗ | ✓ | null | ≥ 0 |

- **Example:**

```json
{
  "_id": "6700000000000000000000b0",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "integrationId": "670000000000000000000070",
  "type": "incremental", "trigger": "scheduler",
  "startedAt": "2026-12-07T11:45:00Z", "finishedAt": "2026-12-07T11:45:04Z",
  "outcome": "succeeded",
  "counters": { "messagesSeen": 6, "added": 2, "deduped": 4, "matched": 2, "needsReview": 0, "batches": 1 },
  "error": null, "durationMs": 4120
}
```

- **Relationships:** n:1 `integrations`.
- **Sensitivity:** S3. **Scoping:** `userId` (§5.12).

### 3.13 `reminders`

**Purpose:** Follow-up scheduling per application (W8) — max two sequences, business-day due dates, suppression reasons.

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `applicationId` | ObjectId | ✓ | ✗ | — | → `applications._id` |
| `followupSequence` | Int | ✓ | ✗ | — | `1` or `2` only (D-10 cap) |
| `dueDate` | Date | ✓ | ✗ | — | Dhaka midnight of the computed due day (§1.2); computed with Sun–Thu working days, Asia/Dhaka (D-10); **anchor resolved Step 24 (D-39)**: seq 1 = application `submittedAt` (fallback `createdAt`), seq 2 = actual first-send instant |
| `state` | String | ✓ | ✗ | `"active"` | enum `active\|due\|generating\|draft_ready\|sent\|suppressed\|cancelled` (W8.6); `due` reached when `dueDate` passes and eligibility holds |
| `suppressionReason` | String? | ✗ | ✓ | null | required when `state = suppressed`: enum `recruiter_replied\|rejected\|interview_scheduled\|stale_sync` |
| `artifactId` | ObjectId? | ✗ | ✓ | null | → `applicationArtifacts._id` holding the draft (states `generating`/`draft_ready`) |
| `sentAt` | Date? | ✗ | ✓ | null | set on `sent` |
| `createdAt` / `updatedAt` | Date | ✓ | ✗ | `now` | UTC |

- **Example:**

```json
{
  "_id": "6700000000000000000000c0",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "applicationId": "670000000000000000000020",
  "followupSequence": 1,
  "dueDate": "2026-12-06T00:00:00Z",
  "state": "due", "suppressionReason": null,
  "artifactId": null, "sentAt": null,
  "createdAt": "2026-11-28T14:32:00Z", "updatedAt": "2026-12-07T06:00:00Z"
}
```

- **Relationships:** n:1 `applications`; 0..1 → `applications.followupHistory[]` entry on send.
- **Sensitivity:** S3. **Scoping:** unique `(userId, applicationId, followupSequence)` = W8 idempotency (§5.13).

### 3.14 `activityLogs`

**Purpose:** Append-only recent-activity feed / audit trail (W10.4). Denormalized snapshots keep it renderable after entity deletion (§1.9).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `type` | String | ✓ | ✗ | — | Zod-owned enum, e.g. `job_created\|application_created\|status_changed\|analysis_generated\|artifact_generated\|document_generated\|email_sent\|followup_sent\|recruiter_confirmed\|master_cv_uploaded\|integration_connected` |
| `title` | String | ✓ | ✗ | — | ≤ 200 — display snapshot (survives entity deletion) |
| `entityType` | String | ✓ | ✗ | — | enum `job\|application\|recruiter\|document\|artifact\|integration\|profile\|send` |
| `entityId` | ObjectId? | ✗ | ✓ | null | nullable for account-level events (e.g. `integration_connected`) |
| `data` | Object? | ✗ | ✓ | null | small type-specific context (no secrets, no PII beyond the title) |
| `createdAt` | Date | ✓ | ✗ | `now` | feed sort key; UTC |

- **Example:**

```json
{
  "_id": "6700000000000000000000d0",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "type": "email_sent",
  "title": "Application email sent to Elena Rostova (Stripe)",
  "entityType": "application", "entityId": "670000000000000000000020",
  "data": { "sendAttemptId": "670000000000000000000080" },
  "createdAt": "2026-11-28T14:32:05Z"
}
```

- **Relationships:** polymorphic reference (`entityType` + `entityId`) — no FK.
- **Sensitivity:** S3. **Scoping:** `userId` (§5.14).

### 3.15 `aiGenerations`

**Purpose:** Metadata log of every AI call — provider, outcome, usage, evidence references (W2.9, D-07). **Stores no prompt or response bodies** (see decision note below).

| Field | Type | Req | Null | Default | Validation / notes |
|---|---|---|---|---|---|
| `_id` | ObjectId | ✓ | ✗ | auto | PK |
| `userId` | String | ✓ | ✗ | — | scope |
| `purpose` | String | ✓ | ✗ | — | enum `job_analysis\|artifact_generation\|outreach_draft\|followup_draft\|gmail_classification` |
| `provider` | String | ✓ | ✗ | — | normalized registry name as reported by the abstraction layer (`groq` in Step 21, D-07) |
| `model` | String? | ✗ | ✓ | null | |
| `outcome` | String | ✓ | ✗ | — | enum `succeeded\|validation_failed\|quota_exhausted\|provider_error` |
| `inputHash` | String? | ✗ | ✓ | null | evidence-pack hash; cache/dedupe key for job analysis and artifact generation (Step 21) |
| `subjectType` | String | ✓ | ✗ | — | enum `job\|application\|artifact\|communication` |
| `subjectId` | ObjectId | ✓ | ✗ | — | polymorphic target (§4.10) |
| `evidenceRefs` | Array\<String\> | ✓ | ✗ | `[]` | evidence ids supplied to the model (not content) |
| `usage` | Object? | ✗ | ✓ | null | `{promptTokens Int?, completionTokens Int?, latencyMs Int?}` — whatever the provider reports |
| `errorMessage` | String? | ✗ | ✓ | null | ≤ 1 000, sanitized (never contains prompts or credentials) |
| `createdAt` | Date | ✓ | ✗ | `now` | UTC |

- **Decision note (Approved D-25; implemented Step 21):** prompt and response **bodies are deliberately not stored**. The generated content of record already lives in `jobs.analysis` / `applicationArtifacts.working` and saved versions; storing bodies again would duplicate S2 personal data and consume free-tier storage for no query pattern. Consequence: failure debugging is limited to `errorMessage` + `usage`. If fuller AI auditing is later required, it is a new retention decision. One row is written per provider HTTP attempt (including bounded retry/re-ask attempts); insertion is best-effort and never fails the user operation.
- **Example:**

```json
{
  "_id": "6700000000000000000000e0",
  "userId": "9ab12f3c-4d5e-4f60-8a71-b2c3d4e5f607",
  "purpose": "job_analysis", "provider": "groq", "model": "openai/gpt-oss-120b",
  "outcome": "succeeded", "inputHash": "b1946ac92492d234",
  "subjectType": "job", "subjectId": "670000000000000000000010",
  "evidenceRefs": ["J-1", "J-2", "CV-1", "CV-3", "G-2"],
  "usage": { "promptTokens": 4210, "completionTokens": 890, "latencyMs": 6120 },
  "errorMessage": null, "createdAt": "2026-12-07T10:15:00Z"
}
```

- **Relationships:** polymorphic → jobs / applications / artifacts / communications.
- **Sensitivity:** S3 (metadata only). **Scoping:** `userId` (§5.15).

---

## 4. Relationships and data integrity

### 4.1 Profile ↔ master CV

- `profiles` (structured data) and the master CV file (`documents.kind = "master_cv"`, same `userId`) are **two representations of the same source of truth**: the profile is the structured/queriable form used for AI grounding; the file is the canonical uploaded document used for rendering exports.
- They are linked **by `userId` + `kind`**, not by a foreign key — there is exactly one profile and one *current* master CV version per user (`masterCvVersion` max). Old CV versions remain as history.
- Neither is deleted automatically: deleting a CV version never touches `profiles`; a profile edit never rewrites an uploaded CV (the user re-uploads to create a new version).

### 4.2 Jobs ↔ applications

- `applications.jobId → jobs._id`, required at creation (W3.2). A job **cannot** be deleted while any application references it unless the user confirms the explicit cascade (§4.11).
- **One active application per job (D-09)** is enforced by the unique partial index on `activeJobKey` (§5.3) — the database, not application logic alone, guarantees it. Terminal applications unset the key (§1.10.2), permitting a future re-application feature (out of scope, D-09 consequence).
- Job detail reads: `jobs._id` → applications via `idx_app_job`.

### 4.3 Applications ↔ recruiters

- `applications.recruiterId → recruiters._id` (0..1); one recruiter relates to many applications (PRODUCT_OVERVIEW §4G).
- Unlinking never deletes the recruiter or its communication history; recruiter deletion while linked applications exist is **blocked** unless the user confirms unlinking first (soft precondition, service layer).
- Denormalized recruiter display fields are **not** stored on the application — the detail view resolves them by id (§1.9).

### 4.4 Applications ↔ artifacts

- `applicationArtifacts.applicationId → applications._id`, unique per `(userId, applicationId, type)` (§5.6) — at most one artifact document per type per application, holding all versions.
- **Version addressing:** an "artifact version" is `{_id, version}` of the artifact document. References that must survive rewrites (exports, send attempts) store the artifact `_id` **plus** the numeric `version` (and `contentHash`) so a specific version remains identifiable even as newer versions are appended. `documents.artifactVersionId` therefore stores the **artifact `_id`**; the exported version number is recoverable from `generationKey` (`"{artifactId}:{version}:{format}"` — refined format, see §6.2) and `contentHash` verification.
- Deletion cascade: deleting an application deletes its artifacts **except** versions referenced by a submitted snapshot (§4.5) — in practice submission implies the application exists; snapshot refs are still checked first (§4.11).

### 4.5 Applications ↔ submitted documents (immutability, D-12)

- On submission, the exact approved artifact version is snapshotted: artifact `versions[i].kind → snapshot` with `submittedAt`, the corresponding `documents` row gets `isSnapshot: true`, and `applications.submittedDocumentVersions[]` gains `{documentId, format, sha256, submittedAt}`.
- From that moment: artifact `content`, the `documents` row, and its GridFS bytes are **never modified or deleted** while the application exists. Later edits create **new** artifact versions and **new** exports (new `_id`, new file) — copy-on-submit, never overwrite.
- The `sha256` in the application snapshot lets any later download be integrity-checked against what was actually submitted.
- Application deletion (confirmed cascade) is the **only** path that may remove snapshots; this is an explicit, separately confirmed user action (W1.7/W9.6).

### 4.6 Recruiters ↔ communications

- `communications.recruiterId → recruiters._id` (confirmed links only; `matchState = confirmed`).
- A recruiter's timeline = `communications` sorted by `internalDate` via `idx_comm_recruiter`; `recruiters.lastContactedAt` is a cached maximum (§1.9), updated only from confirmed outbound rows.
- Unconfirmed messages never write `recruiterId` — ambiguity goes to `matchState = needs_review` (W6.6).

### 4.7 Gmail messages ↔ threads

- Thread = `communications.threadId` (opaque Gmail id). No thread collection; grouping and thread-based matching (priority step 2) use `idx_comm_thread`.
- Gmail remains authoritative (D-05): if Gmail reports a message removed (`history.list` "removed"), the row is kept with `deletedInGmail: true` — preserving local link/audit history while excluding it from active views (service-layer filter).
- Duplicate messages are impossible at storage level: unique `(integrationId, gmailMessageId)` (§5.7); re-lists and resyncs are therefore safe (W6.5/W6.8).

### 4.8 Integrations ↔ sync states

- `emailSyncStates.integrationId → integrations._id`, **1:1 unique** (only Gmail has one; GitHub/AI providers have none — their state lives on `integrations.config`).
- `syncRuns` and `communications` reference the same `integrationId`, so disabling/deleting a Gmail integration isolates all its data for cascade.
- Lock/atomicity: `emailSyncStates` single-document `findOneAndUpdate` is the concurrency primitive (W6.4) — no transactions required (§7.6).

### 4.9 Reminders ↔ applications

- `reminders.applicationId → applications._id`, unique per `(applicationId, followupSequence)` — at most two reminders per application, enforced by the DB (D-10).
- Application deletion cascades to reminders; status transitions to terminal **cancel** active reminders (service layer sets `state: cancelled` or deletes — chosen: **delete**, because a cancelled reminder has no audit value beyond `applications.followupHistory[]`).
- `dueDate` recomputation rewrites only `dueDate`/`state`; never `createdAt`, never `sentAt`.

### 4.10 AI generations ↔ generated artifacts

- Polymorphic link: `aiGenerations.{subjectType, subjectId}` → `jobs._id` / `applications._id` / `applicationArtifacts._id` / `communications._id`.
- The relationship is **log → subject** (audit direction); artifacts/jobs never point back to their generating call (would be a second reference to maintain with no query that needs it). The durable forward trace is `versions[].generation {provider, model, at}` on the artifact (§3.6) and `jobs.analysis.{provider, model}`.
- Deleting a subject never deletes its `aiGenerations` rows (audit retention, §1.6).

### 4.11 Orphaned records and deletion dependencies

**Cascade order (child writes after parent commit; failures leave detectable orphans, never user-visible corruption):**

| Deleted parent | Cascades to | Retained (audit) | Preconditions |
|---|---|---|---|
| `jobs` | its applications → artifacts (non-snapshot), reminders, non-snapshot documents → GridFS files | `aiGenerations`, `activityLogs` (denormalized titles), `emailSendAttempts`, `syncRuns`, `communications` | explicit user confirmation; refuse while an active application exists unless "delete with applications" chosen (W1.7) |
| `applications` | artifacts (non-snapshot), reminders, non-snapshot documents → GridFS; `communications` links unset (`applicationId → null`, message kept) | `followupHistory` is lost with the doc — so `activityLogs` entries (`followup_sent`) retain the summary; `emailSendAttempts` kept | explicit confirmation if any snapshot exists |
| `recruiters` | link fields on applications/communications unset (messages kept) | recruiter's `activityLogs` entries | blocked while linked applications exist unless unlinked first |
| `integrations` (Gmail) | `emailSyncStates`, `syncRuns`, `communications` for that integration — **only via explicit "disconnect & erase"**; default disconnect keeps data (`status → reauth_required`/`revoked` semantics) | everything else | erase path requires separate confirmation |
| `documents` (non-snapshot) | GridFS file delete **after** metadata delete | `applications.submittedDocumentVersions` never references it (checked first) | refuse when `isSnapshot: true` |

**Orphan classes and their detection:**

| Orphan | Cause | Detection | Cleanup |
|---|---|---|---|
| GridFS file without `documents` row | metadata insert failed after bytes written (§6.4) | files whose `_id ∉ documents.gridFsFileId`, older than 24 h (proposal) | on-demand sweep at export/list time (§6.6) |
| `documents` row without GridFS file | file delete succeeded, metadata delete failed — **must not happen** (order is metadata-first) | `state ≠ generating` and `gridFsFileId` missing | treat as data corruption → surface error, no silent delete |
| Artifact versions without application | application hard-deleted mid-cascade failure | orphan sweep query by `applicationId ∉ applications` | retry cascade; never user-visible |
| Reminder without application | same | query by `applicationId ∉ applications` | delete |
| `pending` send attempts older than minutes | process died between insert and Gmail call | `state: pending` and `createdAt` older than threshold | surface in UI for reconciliation — **never auto-resend** (W5.6) |

**Immutability summary:** `applications.statusHistory`, `applications.submittedDocumentVersions`, `applications.followupHistory`, `recruiters.verificationHistory`, `applicationArtifacts.versions` content fields, snapshot `documents` rows and snapshot GridFS files are append-only/immutable. Only forward state transitions (`kind`, `status`, `state` enums) are permitted, always server-side.

---

## 5. Index design

Every index below names the query pattern it exists for. Indexes are created **explicitly by an init script at implementation time** (native driver, D-02 — no implicit/ODM index creation). Total: **38 application-owned indexes** (§5.16 explains what was deliberately *not* indexed).

### 5.1 `profiles` (1 index)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_profile_user` | `userId: 1` | unique | Profile load (`{userId}`); enforces one profile per user (§3.1) |

### 5.2 `jobs` (4 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_job_url_per_user` | `userId: 1, urlNormalized: 1` | unique, **partial** `{urlNormalized: {$exists: true}}` | W1.3 hard-duplicate check on create (`url` optional → partial avoids blocking URL-less jobs). **`urlNormalized` derivation rules PENDING** (proposal: lowercase host, drop `www.`, drop known tracking params `ref/utm_*`, drop trailing slash — final rules need owner sign-off) |
| `idx_job_user_created` | `userId: 1, createdAt: -1` | non-unique | Job list default sort (W1.5) |
| `idx_job_deadline` | `userId: 1, deadline: 1` | non-unique, **partial** `{deadline: {$exists: true}}` | Dashboard deadlines panel (W10.1) — partial so jobs without deadlines cost nothing |
| `idx_job_company` | `userId: 1, company: 1` | non-unique | Gmail context matching step 4 (company vs. sender domain, W6.6); recruiter soft-duplicate context (W7.3) |

### 5.3 `applications` (5 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_active_app_per_job` | `activeJobKey: 1` | unique, **partial** `{activeJobKey: {$exists: true}}` | **D-09**: one active application per job; double-click create → duplicate key → `409` (W3.3). Terminal transitions `$unset` the field (§1.10.2). Key = `"{userId}:{jobId}"` so uniqueness is user-scoped by construction |
| `idx_app_user_status` | `userId: 1, status: 1` | non-unique | Pipeline aggregation `$group`/`$facet` (W10.2), status-filtered lists |
| `idx_app_user_updated` | `userId: 1, updatedAt: -1` | non-unique | "Recently touched" ordering, tracker default sort |
| `idx_app_job` | `userId: 1, jobId: 1` | non-unique | Job detail → its application(s), incl. terminal ones (the partial unique index above cannot serve this — different key) |
| `idx_app_user_submitted` | `userId: 1, submittedAt: -1` | non-unique, **partial** `{submittedAt: {$exists: true}}` | **Step 25:** dashboard submitted-in-period counts/series (user-scoped prefix first; partial because unsubmitted rows have no `submittedAt`) |

### 5.4 `recruiters` (3 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_recruiter_email_per_user` | `userId: 1, emailNormalized: 1` | unique, **partial** `{emailNormalized: {$exists: true}}` | W7.3 hard duplicate on create; **Gmail matching priority step 1** (exact sender email → recruiter, W6.6) |
| `idx_recruiter_company` | `userId: 1, company: 1` | non-unique | Soft-duplicate detection (same company → compare names in app code, W7.3); company context matching |
| `idx_recruiter_created` | `userId: 1, createdAt: -1` | non-unique | Recruiters list ordering |

### 5.5 `documents` (6 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_generation_key_per_user` | `userId: 1, generationKey: 1` | unique, **partial** `{generationKey: {$exists: true}}` | Export idempotency — same version+format re-request returns existing row (W4.7); only exports have `generationKey` → partial |
| `idx_doc_user_kind_updated` | `userId: 1, kind: 1, updatedAt: -1` | non-unique | Document list per kind; "latest master CV version" (`kind: master_cv`, sort `masterCvVersion` in app over the small kind-filtered set) |
| `idx_doc_artifact_version` | `artifactVersionId: 1` | non-unique, **partial** `{artifactVersionId: {$exists: true}}` | "Exports of this artifact" (studio history); cascade delete by artifact |
| `idx_doc_gridfs_file` | `gridFsFileId: 1` | non-unique, **partial** `{gridFsFileId: {$exists: true}}` | Orphan sweep membership checks + reverse lookup file → metadata (§6.6) |
| `idx_doc_user_application` | `userId: 1, applicationId: 1` | non-unique, **partial** `{applicationId: {$exists: true}}` | **D-30:** "documents linked to this application" (`GET /documents?applicationId=…`, application detail view); partial because only `kind = upload` rows carry the link |
| `idx_doc_replaced_by` | `userId: 1, replacedBy: 1` | non-unique, **partial** `{replacedBy: {$exists: true}}` | **D-30:** version-chain walk — batched predecessor lookup `{userId, replacedBy ∈ ids}` when listing versions/history; partial because only superseded rows carry `replacedBy` |

### 5.6 `applicationArtifacts` (1 index)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_artifact_type_per_app` | `userId: 1, applicationId: 1, type: 1` | unique | One artifact doc per type per application (W4.1); **also serves** the studio load query `{userId, applicationId}` via prefix — no second index needed |

### 5.7 `communications` (6 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_gmail_msg_per_integration` | `integrationId: 1, gmailMessageId: 1` | unique | **Gmail dedupe** (W6.5) — insert-and-ignore; survives re-list/resync. `userId` omitted because `integrationId` already implies ownership (documented exception to key convention, §1.1) |
| `idx_comm_user_date` | `userId: 1, internalDate: -1` | non-unique | Communications inbox, keyset pagination (§8.4) |
| `idx_comm_thread` | `userId: 1, threadId: 1` | non-unique | Thread grouping view; matching priority step 2 (known thread, W6.6) |
| `idx_comm_recruiter` | `userId: 1, recruiterId: 1, internalDate: -1` | non-unique | Recruiter timeline (W7.7); **reply detection** for follow-up suppression (W8.2) |
| `idx_comm_application` | `userId: 1, applicationId: 1, internalDate: -1` | non-unique | Application communication list; suppression checks scoped to an application (W8.2) |
| `idx_comm_review_queue` | `userId: 1, internalDate: -1` | **partial** `{matchState: "needs_review"}` | Manual review queue (W6.6) — only ambiguous rows indexed; cost proportional to queue size |

### 5.8 `emailSendAttempts` (3 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_send_key` | `sendKey: 1` | unique | **The duplicate-send gate** (W5.5): insert before Gmail call; duplicate key ⇒ return existing state, no second call |
| `idx_send_attempt_app` | `userId: 1, applicationId: 1, createdAt: -1` | non-unique | Send history per application; approval dialog "already sent?" check |
| `idx_send_attempt_state` | `state: 1, createdAt: 1` | non-unique | Stuck-`pending` sweep and `unknown` reconciliation queue (W5.7) — collection is tiny (10¹–10²) |

### 5.9 `integrations` (1 index)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_integration_provider_per_user` | `userId: 1, provider: 1` | unique | **Integration identity** — one connection per provider per user; OAuth callback upsert; also serves `{userId}` listing via prefix |

### 5.10 `githubRepositories` (3 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_github_repo_per_user` | `userId: 1, githubId: 1` | unique | Repo list refresh dedupe (upsert by provider id, §1.5) |
| `idx_github_selected` | `userId: 1, fullName: 1` | **partial** `{selected: true}` | Evidence-pack load for AI analysis/studio (W2.3) — only selected repos indexed; `fullName` included for display ordering without a fetch-then-sort |
| `idx_github_repo_list` | `userId: 1, fullName: 1, _id: 1` | non-unique | Ordered repository list + keyset pagination (`fullName`, `_id` continuation) for the unfiltered/filtered cache walk (Step 22) |

### 5.11 `emailSyncStates` (1 index)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_sync_state_integration` | `integrationId: 1` | unique | 1:1 enforcement (§4.8) + point lookups for cursor read and the atomic lock acquire (W6.4). **No other index — and never a TTL index on this collection (§5.17)** |

### 5.12 `syncRuns` (2 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `idx_syncrun_integration_started` | `integrationId: 1, startedAt: -1` | non-unique | Latest-run health per integration; retry history (W6.7); retention pruning by date if later approved |
| `idx_syncrun_user_started` | `userId: 1, startedAt: -1` | non-unique | Dashboard integration-health feed (W10.5) |

### 5.13 `reminders` (2 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `uniq_reminder_seq_per_app` | `userId: 1, applicationId: 1, followupSequence: 1` | unique | W8 idempotency — schedule can be recomputed/re-fired without duplicating a reminder (D-10 max 2 also enforced by the `1|2` enum + this key) |
| `idx_reminder_due` | `userId: 1, state: 1, dueDate: 1` | non-unique | "Upcoming / overdue follow-ups" panel (W10.1) and eligibility scans (W8.2) |

### 5.14 `activityLogs` (1 index)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `idx_activity_user_created` | `userId: 1, createdAt: -1` | non-unique | Recent-activity feed, keyset pagination (W10.4) |

### 5.15 `aiGenerations` (3 indexes)

| Index | Fields (order) | Type | Query pattern |
|---|---|---|---|
| `idx_aigen_user_purpose_created` | `userId: 1, purpose: 1, createdAt: -1` | non-unique | Per-purpose usage/quota stats; "recent analysis for this job" style lookups |
| `idx_aigen_input_hash` | `purpose: 1, inputHash: 1` | **partial** `{inputHash: {$exists: true}}` | Analysis cache check — identical evidence pack already succeeded ⇒ return cached result, no spend (W2.10) |
| `idx_aigen_user_created` | `userId: 1, createdAt: -1` | non-unique | AI health tile (W10.5): recent outcomes incl. `quota_exhausted` |

### 5.16 Deliberately NOT indexed (and why)

| Omitted | Reason |
|---|---|
| `profiles.*` array fields (`skills`, `experience`, …) | No query ever filters by array element (evidence is assembled in memory for a single user); array indexes would be large and useless |
| `jobs.title`, `jobs.description`, `communications.subject/snippet` (text index) | Single-user volumes fit in-memory filtering per `userId`; a text index costs space and write throughput for no paging requirement. In-app search stays client-side over the fetched page set (**PENDING** if search-across-all-messages is ever required) |
| `applicationArtifacts.versions` / `working.content` | Array/object content must never be indexed (huge keys); all artifact access goes through `uniq_artifact_type_per_app` |
| `recruiters.fullName` | Soft-duplicate name comparison runs in app code over the company-filtered (or all) recruiter set — ≤ 10² docs |
| `applications.statusHistory`, `followupHistory` | Append-only arrays read with their parent; no independent query |
| `emailSendAttempts.recipient` | Recipient checks join through `applicationId` (indexed) |
| Any `*_Normalized` on fields without a uniqueness/matching role | Derived fields are created only where an index or matching rule consumes them (§1.9) |

### 5.17 TTL indexes

**None are enabled in Release 1.** TTL deletes whole documents at `createdAt` expiry — safe *in principle* only for append-only logs where retention is agreed:

- Candidate (safe-by-construction, **PENDING owner decision**): `syncRuns.startedAt` and `activityLogs.createdAt` with e.g. 90-day expiry — but retention length is a product decision (audit vs. storage) and is **not** decided here.
- **Explicitly forbidden:** TTL on `emailSyncStates` (would delete the sync cursor), `integrations` (credentials), `applications`/`recruiters`/`documents`/`applicationArtifacts` (user data), `emailSendAttempts` (duplicate-send audit), `communications` (suppression evidence), `aiGenerations` (until retention decided).

### 5.18 Index overhead on the free tier (summary)

- 38 indexes across 15 collections ≈ **1–2 indexes per collection**; all keys are scalar fields or short composites — **no array or object-path indexes** (§5.16).
- Largest expected index holders: `communications` (6 indexes × 10⁴ docs) and `activityLogs`/`syncRuns` (1 index each × 10⁴). At typical single-user volumes each index stays in the low single-digit MB — **estimate, not a guarantee**; actual sizes must be measured after implementation (`$indexStats`), and any index whose stats show it is unused may be dropped (that review is **PENDING** post-implementation).
- Write amplification is acceptable: sync ingest writes ≤ ~6 index entries per message; no workflow is write-rate-sensitive at 15-minute sync cadence.

---

## 6. GridFS design

### 6.1 Bucket

- Approved bucket name (ARCHITECTURE §5): **`careerpilotFiles`** → creates `careerpilotFiles.files` and `careerpilotFiles.chunks`.
- The application metadata collection stays **`documents`** (§3.5). The names do not conflict: `documents` never stores bytes; `careerpilotFiles.*` never stores domain metadata beyond the small `files.metadata` pointer (§6.2).
- Standard GridFS indexes exist per the GridFS spec and are left as-is: `careerpilotFiles.chunks {files_id: 1, n: 1}` (unique) and `careerpilotFiles.files {filename: 1, uploadDate: 1}` (created by the driver/tooling on first use — verify at implementation, **PENDING**).

### 6.2 File metadata (inside `careerpilotFiles.files`)

| Field | Notes |
|---|---|
| `_id` | ObjectId — this is `documents.gridFsFileId` |
| `filename` | `"{userId}/{documentId}.{ext}"` — informational only; **never** used for lookup or download authorization (lookup is always `documents` → `gridFsFileId`, user-scoped) |
| `length`, `chunkSize`, `uploadDate` | driver-managed (`chunkSize` = driver default, 261 120 bytes unless overridden — not tuned for Release 1) |
| `metadata` | `{documentId ObjectId, userId String}` — reverse pointer used by the orphan sweep (§6.6) and by any raw-file audit |

### 6.3 Size and MIME restrictions

| Rule | Value | Status |
|---|---|---|
| Accepted upload MIME | `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `text/plain`, `text/markdown` | **PENDING (D-16)** — final set depends on the chosen parser/renderer |
| Export formats | `pdf`, `docx` only | approved (PROJECT_OVERVIEW §4D) |
| Max file size | proposal **10 MB** per file (`MASTER_CV_MAX_BYTES`) | **PENDING owner confirmation** — implemented as the documented proposal; must also respect the Atlas free-tier total (§8.1) |
| Magic-byte check | server verifies file content matches declared MIME before write | required (extension alone is not validation) |
| Attachment bytes | **never stored** (D-05) — `communications.attachmentMeta` only | approved |

### 6.4 Checksum strategy and upload failure recovery

- **Checksum:** server computes **SHA-256** over the exact bytes before writing; stored in `documents.sha256` and in `applications.submittedDocumentVersions[].sha256` for snapshots. Used for (a) integrity display, (b) export idempotency verification, (c) "what was actually submitted" proof (D-12). Optional re-verify on snapshot download is cheap at these sizes — **recommended, PENDING** at implementation.
- **Write order (commit point = metadata row):**
  1. **Upload:** write bytes to GridFS → insert `documents` row (`state: stored/ready`). Metadata insert fails ⇒ orphan file (invisible; swept §6.6) → user sees "upload failed, retry" (W9.1).
  2. **Export:** render bytes → write GridFS → insert `documents` row with `generationKey`. Failure at either step leaves no visible row; retry with the same `generationKey` is idempotent (W4.7).
- **Failure between steps is always an orphan file, never a dangling metadata row** — the only user-visible failure mode is an explicit error + retry.
- **Step 16 implementation note:** master CV upload writes GridFS bytes first, then the `documents` row; if metadata insertion fails, the service immediately deletes the new GridFS object (best-effort) before returning a safe `STORAGE_ERROR`. Previous versions remain untouched until the new metadata row commits. `sha256` is SHA-256 over exact bytes; `masterCvVersion` increments monotonically per user. The 24-hour orphan sweep remains PENDING (not implemented).

### 6.5 Deletion safety

1. **Order: metadata row first, then GridFS file.** Inverse of creation; a failure in between leaves an *invisible* orphan (swept) rather than a visible row pointing at missing bytes (§4.11).
2. **Refuse deletion when `isSnapshot: true`** — snapshot bytes are immutable while the application exists (D-12). The only removal path is the separately confirmed application cascade.
3. Cascade deletes run parent-then-children per §4.11 and are idempotent (re-running a completed cascade is a no-op).

### 6.6 Orphan cleanup

- **No background worker exists** (free tier, D-01 — no queues/processes), so cleanup is **on-demand**: at export-list time and document-list time, if the sweep finds files older than 24 h (proposal, **PENDING**) whose `metadata.documentId` has no `documents` row (checked via `idx_doc_gridfs_file` membership), delete the GridFS file. Sweep bounded to N files per invocation to stay within request limits.
- The alternative (an external-scheduler-triggered cleanup endpoint, D-06) is **PENDING** — not built for Release 1 unless orphan rates prove the on-demand sweep insufficient.
- `documents` rows without bytes are treated as corruption (§4.11): surfaced to the user, never silently deleted.

### 6.7 Storage quota monitoring

- Usage = `Σ documents.sizeBytes` per user (indexed aggregation on `idx_doc_user_kind_updated`/`userId` prefix) + orphan estimate. Computed on document-list/dashboard load — **no counter collection** (§2.1).
- Behaviour: warn banner with usage vs. limit + "largest documents" list at a soft threshold (proposal 80 % of the validated Atlas cap, **PENDING §8.1**); **block only when an actual GridFS write fails** (never pre-block on estimates); never auto-delete user data; snapshots are last to be suggested for deletion.
- Growth drivers in order: uploaded/rendered files (MBs each) ≫ `communications.snippet` ≫ text logs. Files dominate; the caps in §8.2/§8.3 keep everything else small.

---

## 7. Data validation and security

### 7.1 Validation strategy (two layers)

| Layer | Owns | Notes |
|---|---|---|
| **Zod (application)** | Primary: field formats, lengths, enums, ObjectId string refinement, cross-field rules (`state/failureCode`, `emailNormalized` derivation, conditional requirements), **business rules** (lifecycle transitions, append-only/immutability, `activeJobKey` discipline, follow-up cap), deep per-type `content` schemas, all external input (client → API → third-party) | Zod is **not yet a project dependency** — introduction is part of the implementation phase (D-02 consequence) |
| **MongoDB `$jsonSchema` (database)** | Safety net at write time: types, required fields, enum membership, numeric bounds, string length caps | Configured **per collection at init** with `validationLevel: "strict"`, `validationAction: "error"` (no legacy data exists to grandfather). The init script itself is implementation work — **PENDING** |
| **Not enforced by either** | Cross-document integrity (parent exists), append-only across updates, immutability of snapshots | Service layer + the immutability rules of §4.11; DB unique indexes backstop the critical ones (D-09, dedupe, send gate) |

Rule: **fail fast, never coerce** — invalid input is rejected with field-level errors; nothing is silently defaulted or truncated.

### 7.2 ObjectId and input validation

- Every path/body id is validated as a 24-hex ObjectId string by Zod **before** any query; malformed ids → `400`, not a driver `CastError` and never a 500.
- `userId` is taken **only** from the authenticated session — never from request payloads (a client-supplied `userId` is ignored/rejected).
- Ownership check pattern: `findOne({_id, userId})` → null ⇒ `404` (identical response for "does not exist" and "belongs to someone else" — no existence oracle).

### 7.3 Sensitive field handling

- **S1 fields** (`accessTokenEncrypted`, `refreshTokenEncrypted`, `apiKeyEncrypted`, `encryptionMeta`) exist only in `integrations`. API responses use **inclusion projections** (explicit field lists) — secret fields are never part of any response shape, log line, error message or `activityLogs.data`.
- Gmail/GitHub OAuth tokens and API keys never reach the client bundle; all integration calls are server-side (AGENTS.md security rules).

### 7.4 OAuth token storage (D-17)

- Encryption at rest is **approved** and the mechanism is **implemented (Step 22, D-17)**: AES-256-GCM with a server-side key derived (SHA-256) from the `APP_ENCRYPTION_KEY` env var, envelope stored as a versioned string (`"v1:base64url(iv|tag|ciphertext)"`, 12-byte IV / 16-byte tag) plus `encryptionMeta {alg: "AES-256-GCM", keyVersion: 1}` to support rotation. A tampered or wrong-key envelope fails closed (decryption throws) and is treated as "credentials unusable → reauthorization", never as data. The key itself is never stored in MongoDB, never logged and never leaves the server.
- Plaintext stored only for non-secrets: `tokenExpiresAt`, `scopes`, `status`.
- Key rotation story must exist before production data (D-17 consequence).

### 7.5 Exposure rules

| Data | Browser exposure |
|---|---|
| S1 credentials | never, under any circumstance |
| S2 (profile contact, message bodies, recruiter contact, documents) | session-authenticated, user-scoped endpoints only; documents streamed, never as raw GridFS ids without a `documents` ownership check |
| S3 | session-authenticated |
| Derived/normalized fields (`emailNormalized`, `activeJobKey`, `sendKey`) | internal; not required by any client view (excluded from projections by convention) |

### 7.6 Concurrency without transactions

Atlas free-tier transaction support is **not assumed anywhere in this design** (DATA_LIFECYCLE §0.2). Every critical guarantee is built from single-document atomicity + unique indexes:

| Guarantee | Primitive |
|---|---|
| One active application per job | unique partial index (`activeJobKey`) |
| No duplicate Gmail message | unique partial/compound index |
| No duplicate email send | unique `sendKey` insert **before** the external call |
| One sync at a time | atomic `findOneAndUpdate` lock on `emailSyncStates` |
| One analysis per job at a time | service-level guard + `409` (documented as app-level, **not** DB-enforced) |
| Reminder uniqueness | unique `(userId, applicationId, followupSequence)` |

Cross-document multi-step writes are ordered so a mid-way failure leaves only *detectable, recoverable* states (§4.11), never silent corruption. **If** Atlas transaction support is later confirmed for the free tier, usage would be a recorded DECISIONS.md change — not an assumption.

### 7.7 Data retention, export and deletion

| Data class | Retention (Release 1) | Status |
|---|---|---|
| User content (profile, jobs, applications, recruiters, artifacts, documents) | kept until the user deletes it (hard delete + cascade, §4.11) | decided |
| `communications` (Gmail cache) | kept while linked/needed for suppression history; Gmail remains authoritative; no attachment bytes ever | window **PENDING** (proposal: keep indefinitely at these volumes — prune only if storage pressure appears) |
| `syncRuns`, `activityLogs`, `aiGenerations` (audit) | append-only; pruning/TTL **PENDING** owner decision (§5.17) | PENDING |
| `emailSendAttempts` | **kept indefinitely** (duplicate-send audit, D-11) | decided |
| Credentials | kept while connected; erased on "disconnect & erase" | decided (erase path UI PENDING) |

- **Export:** full data export = `mongodump`-style dump of app collections + GridFS bucket; automation/tooling **PENDING** (no export feature is required by PROJECT_OVERVIEW Release 1).
- **Account/data deletion:** single-user product — full wipe is an operator action (drop app collections + GridFS bucket + auth collections). No self-serve deletion flow is in scope; the cascade table (§4.11) documents dependencies if one is ever requested. **PENDING** only if the owner wants it in Release 1.

---

## 8. MongoDB free-tier considerations (zero-investment, D-04)

### 8.1 Storage limits

- MongoDB's Atlas Free Cluster Limits documentation checked 2026-12-07 reports a **0.5 GB hard total data-storage cap including all uncompressed BSON documents plus their associated indexes**, plus **500 maximum connections**, **100 operations/second**, and **10 GB in + 10 GB out per rolling 7-day period**. These are **vendor-documented current values, not guarantees** against future plan changes — re-validate at cluster setup.
- Consequence: GridFS files are the dominant growth driver (§6.7) — hence no attachment storage (approved), the 10 MB per-file proposal (PENDING) and the usage banner. Free clusters also lack private endpoints, network peering, downloadable logs and configurable minimum TLS, so connection security relies on TLS-enabled driver defaults, credentials and network allow-list decisions (DEPLOYMENT §9.8, SECURITY §7).

### 8.2 Growth drivers and content caps

| Driver | Control |
|---|---|
| Rendered/uploaded documents | no attachments; per-file cap (PENDING); quota banner; deletion tools |
| `communications.snippet` | hard cap 2 048 chars (PENDING); no bodies, no attachment bytes (D-05) |
| `jobs.description` | Zod cap (proposal 100 000 chars) |
| `applicationArtifacts.versions[].content` | Zod cap per version (proposal 200 KB) + version-count sanity cap (proposal 50 versions/artifact, **PENDING**) |
| `syncRuns` / `activityLogs` | highest churn text — retention/TTL decision **PENDING** (§5.17) |
| `aiGenerations` | metadata only — no prompt/response bodies (§3.15) |

### 8.3 Index overhead

- See §5.18: 38 small scalar-key indexes, no array indexes, partial indexes where the subset is small. Measured review post-implementation is **PENDING**.

### 8.4 Query efficiency and pagination

- **Keyset pagination only** (`{sortField, _id}` cursor comparisons) for `communications`, `activityLogs`, `jobs`, `recruiters` — no `skip()` deep paging; page size capped (proposal 20–50).
- Dashboard uses a **fixed query budget** with `$facet` aggregation (W10.1) — counts computed server-side, no client-side scans, no N+1.
- List queries **project only the fields the list renders** — never `versions[].content`, never full `description` in list responses (reduces payload and accidental exposure).
- Single connection: native driver with cached client reuse (D-02 consequence); connection count on the free tier is validated with the Atlas plan (**PENDING**).

### 8.5 Document size limits

- BSON 16 MB/document is far above any designed document; the real constraints are the per-field caps (§8.2). Largest designed documents: `profiles` (≤ tens of KB), `applicationArtifacts` (≤ ~10 MB worst case with 50 versions × 200 KB — **within** limits but flagged by the version-count cap proposal), `jobs` with analysis (≤ ~100 KB).

### 8.6 Gmail content retention

- Only approved minimal metadata: headers (from/to/subject/Message-ID), capped snippet, attachment **metadata**, ids. No bodies, no attachments, no Gmail labels beyond what matching needs (D-05, ARCHITECTURE §8).
- Suppression evidence (W8) needs only `internalDate` + direction + link fields — all retained; if a retention window is ever introduced it must be **longer than any possible follow-up window** or suppression checks break — flagged **PENDING** with that constraint noted.

### 8.7 Cleanup and backup limitations

- Cleanup = on-demand orphan sweep (§6.6) + optional scheduler-triggered endpoint (PENDING); there is **no** always-running maintenance process on the free tier.
- Backup/restore capability of the Atlas free tier is **limited and must be validated (PENDING)** — no point-in-time-restore guarantee is assumed. Recommended mitigation (tooling **PENDING**): periodic manual `mongodump` export of app collections + GridFS to local storage by the owner. This is a documented residual risk, not a solved problem.

---

## 9. Required diagrams

### Diagram 1 — Entity Relationship Diagram (all collections)

```mermaid
erDiagram
    user ||--|| profiles : "1:1 structured profile"
    user ||--o{ jobs : "owns"
    user ||--o{ applications : "owns"
    user ||--o{ recruiters : "owns"
    jobs ||--o{ applications : "one ACTIVE per job (D-09)"
    applications }o--o| recruiters : "optional recruiter (0..1)"
    applications ||--o{ applicationArtifacts : "typed artifacts + versions"
    applications ||--o{ documents : "submitted snapshots (D-12)"
    applications ||--o{ reminders : "max 2 sequences (D-10)"
    applications ||--o{ communications : "confirmed match"
    applications ||--o{ emailSendAttempts : "send intents"
    applications ||--o{ activityLogs : "polymorphic ref"
    recruiters ||--o{ communications : "confirmed match"
    applicationArtifacts ||--o{ documents : "exports / snapshots"
    profiles ||--o| documents : "master CV (kind=master_cv)"
    integrations ||--|| emailSyncStates : "gmail only, 1:1"
    integrations ||--o{ syncRuns : "run log"
    integrations ||--o{ communications : "source account"
    integrations ||--o{ githubRepositories : "cached repos"
    emailSendAttempts ||--o| communications : "outbound result"
    documents }o--o| careerpilotFiles_files : "gridFsFileId"
    careerpilotFiles_files ||--o{ careerpilotFiles_chunks : "chunks"

    user {
        string userId pk "Better Auth id, type PENDING D-03"
    }
    profiles {
        ObjectId _id pk
        string userId fk "unique"
        object personal "S2 contact data"
        array experience "month-precision strings"
    }
    jobs {
        ObjectId _id pk
        string userId fk
        string title
        string company
        string urlNormalized "unique per user, partial"
        object analysis "latest AI result"
    }
    applications {
        ObjectId _id pk
        string userId fk
        ObjectId jobId fk
        string activeJobKey "UNIQUE partial = D-09"
        string status "enum snake_case"
        array statusHistory "append-only"
        array submittedDocumentVersions "immutable (D-12)"
        int followupCount "0..2 (D-10)"
    }
    recruiters {
        ObjectId _id pk
        string userId fk
        string emailNormalized "UNIQUE per user, partial"
        string verificationStatus "enum"
    }
    applicationArtifacts {
        ObjectId _id pk
        ObjectId applicationId fk
        string type "6 artifact types"
        int currentVersion
        object working "autosave, not a version"
        array versions "append-only, content immutable"
    }
    documents {
        ObjectId _id pk
        string userId fk
        string kind "master_cv | artifact_export"
        string state "generating|stored|ready|failed"
        ObjectId gridFsFileId fk "null until commit"
        string generationKey "UNIQUE, export idempotency"
        bool isSnapshot "deletion blocked (D-12)"
    }
    communications {
        ObjectId _id pk
        string userId fk
        ObjectId integrationId fk
        string gmailMessageId "UNIQUE per integration = dedupe"
        string threadId
        string matchState "unmatched|needs_review|confirmed"
        object matchSuggestion "AI only, never auto-applied"
    }
    emailSendAttempts {
        ObjectId _id pk
        string userId fk
        string sendKey "UNIQUE = duplicate-send gate (D-11)"
        string state "pending|sent|failed|unknown"
        string rfcMessageId "Sent reconciliation"
    }
    integrations {
        ObjectId _id pk
        string userId fk
        string provider "gmail | github | ai:* (PENDING D-07)"
        string status "connected|reauth_required|error"
        string accessTokenEncrypted "S1 secret (D-17)"
    }
    githubRepositories {
        ObjectId _id pk
        string userId fk
        long githubId "UNIQUE per user"
        bool selected "partial index = evidence pack"
    }
    emailSyncStates {
        ObjectId _id pk
        ObjectId integrationId fk "UNIQUE 1:1"
        string cursorState "none|valid|expired"
        string historyId "Gmail cursor, never TTL'd"
        string lockOwner "atomic sync lock"
    }
    syncRuns {
        ObjectId _id pk
        string userId fk
        ObjectId integrationId fk
        string type "initial|incremental|resync|reconcile"
        string outcome "running|succeeded|partial|failed|skipped"
    }
    reminders {
        ObjectId _id pk
        string userId fk
        ObjectId applicationId fk
        int followupSequence "1 | 2, UNIQUE per app"
        date dueDate "Sun-Thu business days (D-10)"
        string state "incl. suppressed + reason"
    }
    activityLogs {
        ObjectId _id pk
        string userId fk
        string entityType "polymorphic entityId"
        string title "denormalized snapshot"
    }
    aiGenerations {
        ObjectId _id pk
        string userId fk
        string purpose "5 purposes"
        string outcome "incl. quota_exhausted"
        string inputHash "cache key, partial index"
        array evidenceRefs "ids, never bodies"
    }
    careerpilotFiles_files {
        ObjectId _id pk
        ObjectId documentId fk "metadata pointer"
        long length "bytes"
        string filename "informational only"
    }
    careerpilotFiles_chunks {
        ObjectId _id pk
        ObjectId files_id fk
        int n "chunk order"
    }
```

> **Polymorphic references (not drawn as FK lines):** `aiGenerations.{subjectType, subjectId}` → jobs/applications/artifacts/communications (§4.10); `activityLogs.{entityType, entityId}` → any entity (§3.14); `applications.submittedDocumentVersions[].documentId` → `documents._id` (§4.5). `user` is Better Auth's (`user`/`session`/`account`/`verification` — names **PENDING**, §2.2).

### Diagram 2 — Application and Job relationships

```mermaid
erDiagram
    jobs ||--o{ applications : "n:1, one active (D-09)"
    applications ||--o| recruiters : "0..1 recruiter"
    applications ||--o{ applicationArtifacts : "6 types max each"
    applications ||--o{ documents : "snapshots only (D-12)"
    applications ||--o{ reminders : "seq 1 then seq 2 (D-10)"
    applications ||--o{ emailSendAttempts : "one per approved send"
    applications ||--o{ communications : "confirmed links"
    applicationArtifacts ||--o{ documents : "pdf/docx exports (generationKey)"

    jobs {
        ObjectId _id pk
        string activeJobKey_SOURCE "userId + jobId form"
    }
    applications {
        ObjectId _id pk
        ObjectId jobId fk "required"
        string activeJobKey "unique partial while non-terminal"
        string status "saved..offer | rejected | withdrawn"
        array statusHistory "append-only"
        ObjectId recruiterId fk "nullable"
        array submittedDocumentVersions "{documentId, sha256, submittedAt}"
        array followupHistory "audit of sends/suppressions"
    }
    recruiters {
        ObjectId _id pk
        string emailNormalized "W6.6 match step 1"
    }
    applicationArtifacts {
        ObjectId _id pk
        string type "tailored_cv|cover_letter|application_email|recruiter_intro|linkedin_message|followup_email"
        array versions "draft to approved to snapshot"
    }
    documents {
        ObjectId _id pk
        ObjectId artifactVersionId fk "export source"
        bool isSnapshot "immutable once true"
    }
    reminders {
        ObjectId _id pk
        int followupSequence "1|2"
        date dueDate "anchor resolved D-39"
        string state "active|due|...|suppressed|sent"
    }
    emailSendAttempts {
        ObjectId _id pk
        string sendKey "insert BEFORE gmail call"
        string state "pending|sent|failed|unknown"
    }
```

### Diagram 3 — Gmail integration data relationships

```mermaid
erDiagram
    integrations ||--|| emailSyncStates : "1:1 cursor + lock"
    integrations ||--o{ syncRuns : "every run logged"
    integrations ||--o{ communications : "messages of this account"
    communications }o--o| recruiters : "match step 1 (email)"
    communications }o--o| applications : "match steps 2-5"
    communications }o--o| emailSendAttempts : "outbound via sendAttemptId"
    emailSendAttempts }o--o| applications : "send intent per application"
    syncRuns }o--o| emailSyncStates : "run updates cursor (same write)"

    integrations {
        ObjectId _id pk
        string provider "gmail"
        string status "connected|reauth_required|error"
        string accessTokenEncrypted "S1"
        date lastSuccessAt "health cache"
    }
    emailSyncStates {
        ObjectId _id pk
        ObjectId integrationId fk "UNIQUE"
        string cursorState "none|valid|expired"
        string historyId "history.list cursor"
        date lastSuccessAt
        string lockOwner "findOneAndUpdate mutex"
        date lockExpiresAt "NEVER a TTL index"
    }
    syncRuns {
        ObjectId _id pk
        string trigger "scheduler|manual|oauth"
        string type "initial|incremental|resync|reconcile"
        string outcome "succeeded|partial|failed|skipped"
        object counters "added, deduped, needsReview"
    }
    communications {
        ObjectId _id pk
        string gmailMessageId "UNIQUE per integration"
        string threadId "match step 2"
        string direction "inbound|outbound"
        string matchState "unmatched|needs_review|confirmed"
        string matchSource "email|thread|application|context|ai|manual"
        bool deletedInGmail "Gmail authoritative"
    }
    emailSendAttempts {
        ObjectId _id pk
        string state "unknown -> reconcile vs Gmail Sent"
        string rfcMessageId "match key"
    }
```

### Diagram 4 — Document and GridFS relationships

```mermaid
erDiagram
    profiles ||--o| documents : "master CV versions (kind=master_cv)"
    applicationArtifacts ||--o{ documents : "exports per version"
    applications ||--o{ documents : "submittedDocumentVersions refs"
    documents }o--o| careerpilotFiles_files : "gridFsFileId (commit point)"
    careerpilotFiles_files ||--o{ careerpilotFiles_chunks : "default chunkSize"

    profiles {
        ObjectId _id pk
        string userId "one per user"
    }
    applicationArtifacts {
        ObjectId _id pk
        array versions "{version, kind, contentHash} append-only"
    }
    applications {
        ObjectId _id pk
        array submittedDocumentVersions "{documentId, format, sha256, submittedAt}"
    }
    documents {
        ObjectId _id pk
        string kind "master_cv | artifact_export"
        string state "generating -> stored|ready|failed"
        ObjectId gridFsFileId "null while generating"
        string generationKey "UNIQUE per user (idempotent export)"
        string sha256 "integrity proof (D-12)"
        bool isSnapshot "delete blocked"
    }
    careerpilotFiles_files {
        ObjectId _id pk
        ObjectId documentId "reverse pointer for orphan sweep"
        long length "sizeBytes"
        string filename "{userId}/{documentId}.{ext}"
    }
    careerpilotFiles_chunks {
        ObjectId _id pk
        ObjectId files_id fk
        int n "0..k"
    }
```

---

## 10. PENDING register for this document

### Carried from the decision register (unchanged status)

| Ref | Item | Status |
|---|---|---|
| D-03 | Better Auth installation; **actual adapter collection names/shape and `userId` id type** (§1.1, §2.2) — cannot be inspected today because the package is not installed | Approved requirement; adapter inspection **pending dependency** |
| D-07 | AI provider names (`integrations.provider` values, `aiGenerations.provider/model`) | Approved — Groq free plan selected Step 21 |
| D-16 | PDF/DOCX libraries → accepted upload MIME set, parsing support (§3.5, §6.3) | Pending Validation |
| D-17 | Token encryption mechanism + key rotation (§7.4) | Approved requirement; mechanism PENDING |
| D-19 | Email send mechanism → OAuth `scopes` set, `sendKey`/`rfcMessageId` capture details (§3.8) | Pending Validation |
| D-20 | Reminder delivery → whether a future delivery queue collection is ever needed (§2.1) | Pending Validation |
| D-21 | Follow-up anchor date feeding `reminders.dueDate` (§3.13) | **Resolved Step 24 (D-39)** — seq 1 `submittedAt`, seq 2 first-send instant |

### New items raised by this document (proposed — **not decisions**)

| # | Item | Where |
|---|---|---|
| N-1 | `urlNormalized` derivation rules (hard job-duplicate key) | §5.2 |
| N-2 | Match-score weights inside `jobs.analysis` | §3.2 |
| N-3 | `jobs.description` size cap (proposal 100 000 chars) | §3.2, §8.2 |
| N-4 | `sendKey` final format (proposal `app:version:recipient:nonce`) | §3.8 |
| N-5 | `emailSendAttempts` reconciliation trigger source | §3.8, DATA_LIFECYCLE W5.7 |
| N-6 | Sync lock TTL (proposal 10 min) and per-run batch caps | §3.11, DATA_LIFECYCLE W6.9 |
| N-7 | `communications.snippet` cap (proposal 2 048 chars) | §3.7 |
| N-8 | Artifact version-count cap (proposal 50) + per-version content cap (proposal 200 KB) | §3.6, §8.2 |
| N-9 | **AI prompt/response bodies not stored in `aiGenerations`** (privacy/storage choice) | §3.15 |
| N-10 | Orphan-sweep age threshold (proposal 24 h) and sweep trigger points | §6.6 |
| N-11 | Atlas free-tier storage cap, connection limits, backup capabilities — validate before implementation | §8.1, §8.7 |
| N-12 | Retention windows for `syncRuns` / `activityLogs` (TTL candidates — none enabled) | §5.17, §7.7 |
| N-13 | `communications` retention window constraint: must exceed any follow-up window | §7.7, §8.6 |
| N-14 | Snapshot download checksum re-verification (recommended) | §6.4 |
| N-15 | Post-implementation index usage review (`$indexStats`) | §5.18 |
| N-16 | `activityLogs.type` enum list finalization | §3.14 |
| N-17 | Accepted master-CV upload format set (depends on D-16) | §3.5, §6.3 |

Nothing in this register has been written into DECISIONS.md — none of it is finalized. Three schema-level refinements to Step 11 wording are documented in §1.10 (not decision changes).

---

## 11. Change log

| Date | Change |
|---|---|
| 2026-12-07 | Initial schema specification (Step 12): 15 collections finalized with field-level schemas and examples, conventions, relationships/integrity rules, 38-index design with query patterns, GridFS design for `careerpilotFiles`, validation/security/free-tier constraints, 4 ER diagrams, PENDING register. Documentation only — no application code changed. |








