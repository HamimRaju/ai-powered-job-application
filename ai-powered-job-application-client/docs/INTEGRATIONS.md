# CareerPilot AI — Integrations Architecture (Release 1)

> Companion to [SECURITY.md](./SECURITY.md) (threat model, auth), [DEPLOYMENT.md](./DEPLOYMENT.md) (hosting, env vars), [DATA_LIFECYCLE.md](./DATA_LIFECYCLE.md) (workflows W2/W5/W6) and [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md). Approved decisions: [DECISIONS.md](./DECISIONS.md).
>
> **Status:** **Step 22 (GitHub OAuth & repository integration), Step 21 (AI engine/provider abstraction/job analysis), Step 23 (Gmail OAuth & communication sync), and Step 24 (follow-up automation, email delivery & scheduled sync) are implemented** — §4 describes shipped GitHub code, §5 the shipped Groq free-plan AI adapter/service, §3 the shipped Gmail OAuth/sync/send code, and §8 the shipped scheduler endpoint (all verified with mocked-provider tests only; no live Google/GitHub/Groq call was executed). Items marked **PENDING** are undecided or must be verified before future implementation. Free-tier limits quoted here are reported figures checked against official docs on the dates noted — no guarantee is asserted.

Section numbering follows the Step 13 task: §3 Gmail OAuth · §4 GitHub OAuth · §5 AI Provider architecture · §8 Gmail Background Synchronization.

---

## 1. Scope and decision context

| Integration | Governing decisions | Status |
|---|---|---|
| Gmail (read + user-approved send) | D-05 (sync design), D-06 (scheduler, Step 24), D-11 (never auto-send), D-19 (send mechanism, deferred), D-23/D-37 (Step 23 scope/lifecycle) | **Implemented (Step 23, `gmail.readonly` only)** — §3; mocked tests only, no live Google call executed. Sending remains Pending (D-19) |
| GitHub (repo evidence) | PROJECT_OVERVIEW §4E (consent for private repos), **D-24 (OAuth App, zero scope + `repo` opt-in)**, D-17 (token encryption), D-32 (cache lifecycle) | **Implemented (Step 22)** — §4 |
| AI provider(s) | D-04 (free only, no silent paid tier), D-07 (abstraction; Groq free plan selected Step 21), D-26 (privacy evidence), D-34 (consent gate) | **Implemented (Step 21)** — §5; mocked-provider tests only, no live Groq call executed |
| External free scheduler | D-06 | **Pending Validation** — free-tier cadence must be validated before build |

Shared rules: all OAuth flows and API calls are **server-side**; OAuth tokens/keys are **encrypted at rest** (D-17 implemented for GitHub in Step 22) or, for the Step 21 AI provider, held only in server env (`AI_API_KEY`) and never stored in MongoDB; secrets **never reach the browser**; every integration row is user-scoped (DATABASE_SCHEMA).

---

## 3. Gmail OAuth Security

### 3.1 Required scopes and justification

| Scope | Why it is needed | Why it is *sufficient* (minimality) |
|---|---|---|
| `https://www.googleapis.com/auth/gmail.readonly` | Initial 15-day backfill + History API incremental sync + suppression checks (W6, W8) + Sent-folder reconciliation of `unknown` sends (W5.7) | Read-only: cannot modify, delete, or send anything. The entire sync/matching/follow-up *read* side runs on this alone. Google's current scope table classifies it as **restricted**. |
| `https://www.googleapis.com/auth/gmail.send` | Sending **user-approved** application/follow-up emails (W5) via `users.messages.send` (mechanism PENDING D-19) | Write scope limited to *sending*; cannot alter existing mail. Google's current scope table classifies it as **sensitive**. **Requested incrementally** — see §3.3 |
| OpenID/Profile/Google sign-in scopes | **Not used** — sign-in is email+password via Better Auth (SECURITY §2.1); Gmail is an integration, not an identity provider | zero |

**Explicitly not requested:** `gmail.modify`, `gmail.labels`, `gmail.metadata` alone (insufficient for history content), full-mail scopes. Any new scope is a recorded decision, never a silent addition.

### 3.2 Consent screen, publishing status and Google verification — do not assume exemption

- **Consent screen:** a Google Cloud project with OAuth consent screen configured (app name, support email, optional logo/privacy-policy link). **Privacy-policy hosting is PENDING** (if the app stays in *Testing* publishing status, no public policy page is typically required; production publishing usually requires one — verify current Google requirements).
- **Publishing status — the central operational fact:**
  - **Testing mode:** scopes (including sensitive Gmail scopes) may be usable **without verification**, but the app is limited (reported: ≤ 100 test users) and **refresh tokens expire after a short window (reported: 7 days)** — meaning **weekly re-login** if we stay in Testing. This is an operational reality to plan for, not a permanent state.
  - **Troubleshooting — `Error 403: access_denied` / “has not completed the Google verification process / app is currently being tested” (hit at first live connect, 2026-12-16):** this is **not** an app error and no code change can bypass it — Google blocks the authorization on its own page, before redirecting back, so the callback never runs. In Testing mode only listed test users may authorize. Fix, in the **same Google Cloud project** as the `GMAIL_OAUTH_CLIENT_ID` configured on Vercel: Google Auth Platform → **Audience → Test users → Add users** → add the exact Google account that will be picked on the consent screen → Save → retry Connect Gmail. (Same symptom if the account is picked from a different Google account than the one listed, or if the test user was added to a different project's consent screen.) The 7-day refresh-token expiry above still applies while Testing.
  - **In production:** clicking **Publish app** moves the consent screen to *In production* — any Google account may then authorize, but an unverified app requesting sensitive/restricted scopes shows Google's “unverified app” warning (and a 100-user cap) until verification completes; removing it triggers Google's **verification questionnaire**, and *restricted* scopes can additionally require a **third-party security assessment** (costly and lengthy, D-27).
- **Current classification checked 2026-12-07 against Google's Gmail scope table:** `gmail.readonly` = **restricted**; `gmail.send` = **sensitive**. Re-check at implementation because classifications/policies can change. Google states that if an app stores or transmits restricted-scope data on servers, it must undergo a security assessment. CareerPilot stores limited Gmail metadata/snippets and may transmit selected snippets to an AI provider, so this is a material compliance and cost gate; do not assume the private, single-user use case avoids it.
- Personal-use/internal-tool status does **not** automatically exempt an app. Google's verification/assessment exceptions have eligibility rules and scope; the owner must verify the exact exception applicable to this app before production use. Production verification may require OAuth review, a privacy policy, domain verification, a demo video, and potentially a third-party security assessment. Exact current eligibility and process remain **PENDING verification**.
- **Decision gate (PENDING):** choose *Testing + weekly re-auth* (zero verification effort, worse UX) vs *production verification* (one-time effort, possibly assessment) **before** implementation; record in DECISIONS.md. Consequences of either choice affect sync reliability (a lapsed token stops sync — surfaced as `reauth_required`, never silently).
- The external scheduler (§8) never talks to Google — it only calls *our* endpoint — so scheduler choice has no bearing on Google verification.

### 3.3 Authorization code flow (with signed state)

**Implemented in Step 23 (D-23/D-37):** `GET /connect` mints a signed one-time state cookie (HttpOnly, SameSite=Lax, callback-path scoped, 600 s TTL, consumed on first read — same pattern as §4.1) and 302s to `https://accounts.google.com/o/oauth2/v2/auth` with `scope=gmail.readonly`, `access_type=offline`, `prompt=consent`, exact registered `redirect_uri`, and `state`. **PKCE is deliberately not sent:** Google's web-server (confidential client) parameter list does not include `code_challenge` (PKCE is documented for client-side/desktop public clients); the exchange is protected by the client secret + exact redirect URI + signed state. The callback verifies session + state + nonce (constant-time), exchanges the code server-side at `https://oauth2.googleapis.com/token`, verifies the granted scope includes `gmail.readonly`, revalidates identity with `users.getProfile` on every connect, stores AES-256-GCM token envelopes (D-17), ensures the `emailSyncStates` row, and runs a best-effort initial sync. A different Gmail account clears the old cache first (D-37). Every outcome redirects to the fixed `/integrations?gmail=<whitelisted outcome>`; authorization codes are single-use at Google's end and the state cookie is always cleared, so replays find no state.

### 3.4 Read/send permission separation

- **First connect requests `gmail.readonly` only** — least privilege for sync (implemented Step 23, D-23).
- **Send scope is incremental (implemented Step 24, D-19/D-39):** when the user explicitly sends an approved follow-up and `gmail.send` is not yet granted, the app requests `gmail.readonly + gmail.send` with `include_granted_scopes=true` (state carries the requested scope set + `/communications` landing). The callback verifies **every** requested scope was granted before storing tokens. Sending itself additionally requires the D-11 approval + explicit send action — the scope alone never sends anything.
- Trade-off: one additional consent step at first send vs. asking for send permission up front. **Chosen: incremental (least privilege)** — resolved Step 24 (D-39).
- The send scope is never used by any background process: sending requires the user-approved path only (D-11; SECURITY T4).

### 3.5 Access & refresh token handling

| Concern | Design |
|---|---|
| Access token | short-lived (Google-reported ~1 h); kept encrypted; **expiry stored in plaintext** (`tokenExpiresAt`) so the app knows when refresh is needed |
| Refresh token | encrypted at rest; used server-side only; **rotation handling:** if Google returns a new refresh token on refresh, the newest value replaces the old atomically (single `integrations` document update) |
| Refresh trigger | **implemented:** proactive refresh when `tokenExpiresAt` is within 5 minutes (adopted skew), plus one forced refresh + retry on a Gmail API `401` |
| Refresh failure | `invalid_grant` (revoked/expired/Testing-window lapsed) → `status: reauth_required`, `consecutiveFailures++`, sync stops, dashboard shows **Reconnect** action — never retried in a tight loop (bounded backoff) |
| Storage | `integrations.accessTokenEncrypted/refreshTokenEncrypted/tokenExpiresAt/encryptionMeta` (DATABASE_SCHEMA §3.9); S1 classification |
| Logs | tokens never logged; OAuth error bodies sanitized before storing `failureMessage` |

### 3.6 Token encryption at rest

- Approved requirement (D-17); **mechanism implemented in Step 22 and reused for Gmail in Step 23:** AES-256-GCM envelope (`v1:base64url(iv|tag|ciphertext)`) with a server-side `APP_ENCRYPTION_KEY` env var + `encryptionMeta.keyVersion` for rotation (DATABASE_SCHEMA §7.4).
- Key rotation requires a re-encryption pass over `integrations` — **rotation procedure still PENDING** (must exist before production data, D-17 consequence). Wrong-key/tampered envelopes fail closed to `INTEGRATION_REAUTH_REQUIRED`.

### 3.7 Revocation and disconnection

1. User clicks **Disconnect** (Integrations/Communications) → inline confirmation stating consequences (sync stops; cached messages are kept for a same-account reconnect).
2. Server calls **Google's token revocation endpoint** (`https://oauth2.googleapis.com/revoke`) for the access token — best effort; a failed revocation never blocks local teardown (the user can also revoke from their Google account dashboard).
3. Local teardown (**implemented Step 23, D-37**): token columns + expiry + encryption metadata are cleared and `status` becomes `reauth_required` (row and `config.gmail` account slot retained for same-account detection); the sync lock is cleared; the `emailSyncStates` cursor and minimal `communications` cache are retained so a same-account reconnect resumes idempotently. Connecting a **different** account deletes that user's communications, sync state, and sync runs in the callback before storing the new connection. A full erase path remains future work.
4. `activityLogs` records `integration_disconnected` — **not implemented** (no activity-log writes exist yet in any module; disconnect outcome is returned in the API response and shown in the UI).

### 3.8 Handling revoked or expired credentials

| Signal | Detection | Response |
|---|---|---|
| Access token expired | `401` from Gmail API | transparent refresh (§3.5), then retry **once** |
| Refresh token revoked at Google (user removed access in their Google account) | refresh returns `invalid_grant` | `reauth_required`; sync/send blocked with explicit banner; no data deleted |
| App revoked by user (Google account → Security → Third-party access) | same as above on next refresh | same |
| Scope downgraded / consent withdrawn | `403` with scope error | `reauth_required` + message naming the missing capability |
| Google-side outage | `5xx`/timeouts | bounded retry with backoff (§8.6), sync run logged `failed`, next tick retries |

Every path is **visible** in integration health (W10.5) — sync never fails silently.

### 3.9 Gmail API quota handling

- **Verified 2026-12-12 against Google's official quota guide** (`developers.google.com/workspace/gmail/api/guides/quotas`): per-minute limits are **1,200,000 quota units per project** and **6,000 units per user per project**. Per-method costs used by Step 23: `messages.list` 5, `messages.get` 20 in `metadata` format (60 for `full`/`raw`), `history.list` 2, `users.getProfile` 1. Google also documents Standard/Scaled usage tiers becoming effective 2027-04-01; **CareerPilot does not enroll in any paid Scaled Tier** (D-04) — re-verify the applicable tier at deployment.
- Our consumption strategy (independent of exact limits):
  - `messages.list` (`q=newer_than:15d`, `maxResults=100`, ≤10 pages/run) returns ids only; already-cached ids are **not** re-fetched (dedupe check first).
  - `messages.get` with `format=metadata` + only From/To/Cc/Subject/Date/Message-ID headers (20 units vs 60 for full) — one call per *new* message; bodies never requested.
  - `history.list` for incremental (2 units/page); cursor advances only after full processing.
  - Resync on expired cursor is bounded to the same 15-day window (W6.8).
  - On `429`/quota `403`: bounded client retries for transient errors inside a run, then the run is recorded `failed`/`partial` with `error.code: RATE_LIMITED`; **no tight retry loop** — the next manual (later: scheduled) sync is the natural retry.
- Quota state surfaces in integration health; a persistent rate-limit condition shows as degraded, not as data loss.

### 3.10 Gmail message privacy and data minimization

- Stored: ids, thread id, timestamp, direction, from/to/cc (normalized addresses), subject, RFC `Message-ID`, **capped snippet (≤ 2 048 chars, adopted Step 23)**, attachment *metadata when the payload carries MIME parts* — **never attachment bytes, never full bodies, never labels** (D-05; DATABASE_SCHEMA §3.7). The `SENT` label is read transiently at ingest to derive outbound direction and is not persisted. Gmail's `metadata` format returns headers only (no MIME parts), so production `attachmentMeta` is normally empty — documented limitation, not a silent gap.
- Gmail remains the authoritative store; local rows are a cache that can be rebuilt by controlled resync (W6.8).
- Content leaving our system: Step 23 sends **no** Gmail content to any AI provider (Step 21 packs exclude it); future minimized AI payloads would require a consent/privacy review (SECURITY §5.3).
- Retention window **PENDING** (N-13: must exceed any follow-up window or suppression breaks) — no pruning is implemented in Step 23.
- The user can inspect everything stored (Communications view) and disconnect (§3.7; cache retained per D-37 until a different account reconnects or a future erase path ships).

---

## 4. GitHub OAuth Security — **implemented (Step 22)**

> Shipped code: `@careerpilot/server` → `src/contracts/integrations.ts`, `src/modules/integrations/{oauth-state,token-crypto,github-api,integration.repository,github-repository.repository,github.service}.ts` (exported from `src/index.ts`); client → `src/app/api/v1/integrations/github/*/route.ts` (seven handlers), `src/lib/integrations.ts`, and the GitHub section of `src/components/integrations.tsx`. Tests: `tests/github-*.test.ts`. Security controls are recorded in SECURITY §2.10.

### 4.1 Authorization flow

**Implemented: OAuth authorization-code flow with PKCE (`S256` only), zero scope by default, explicit `repo` opt-in for private repositories (D-24, approved 2026-12-12).**

- **Endpoints (fixed constants, never derived from request input):** `https://github.com/login/oauth/authorize` → `https://github.com/login/oauth/access_token`, then `https://api.github.com/user` for identity.
- **Registration:** a GitHub OAuth App owned by the owner's account; callback URL = `NEXT_PUBLIC_APP_URL + /api/v1/integrations/github/callback` (exact paths in DEPLOYMENT §6). **Not yet verified against a real app — production OAuth is untested end-to-end.**
- **`state`:** 16 random bytes, base64url, single-use; the raw nonce never appears in `localStorage`, `sessionStorage` or the database.
- **State storage:** an **HttpOnly, `SameSite=Lax`, callback-path-scoped cookie** signed with HMAC-SHA256 over a key derived (SHA-256) from `BETTER_AUTH_SECRET`, carrying `{v, state, verifier, userId, access, issuedAt}`, TTL 600 s, `Secure` in production. It is **consumed on first read**, so a replay finds no state at all; the finishing session must equal the initiating `userId`.
- **PKCE:** 32-byte `base64url` verifier, `S256` challenge only (`plain` is never offered).
- **Code exchange:** entirely server-side over HTTPS with `client_secret` (never echoed, never logged); errors map to `exchange_failed`.
- **Identity revalidation:** `GET /user` runs with **every newly issued token** before anything is stored, so account metadata can never be mixed up between sign-ins; a *different* account id than the stored one deletes the user's cached repositories first (D-32 §5).
- **GitHub is never a sign-in method:** the callback only creates/updates an `integrations` row (`provider: github`); a missing session redirects with `session_required`.
- **Landing:** always a 302 to the fixed `GITHUB_LANDING_PATH = "/integrations"` with a **whitelisted** `?github=<outcome>` (`connected`, `connected_sync_failed`, `denied`, `state_invalid`, `missing_state`, `session_required`, `exchange_failed`); unknown values are dropped, never reflected.

### 4.2 Minimum required permissions — the exact set shipped

| Access level | `scope` parameter sent | Effective grant | Purpose |
|---|---|---|---|
| **Public (default connect)** | *absent — no `scope` at all* | none | `GET /user`, `GET /user/repos?visibility=all&affiliation=owner,collaborator,organization_member&sort=pushed&direction=desc` (public + default-visibility rows) |
| **Private (explicit second consent)** | `repo` | `repo` breadth, used **read-only** | The same endpoints additionally return private repository **metadata** |

- **Design rule (unchanged, now enforced in code):** the app requests the **narrowest grant that satisfies the user's explicit action** — connect → no scope; private repos → a second, clearly-explained authorization (§4.3).
- **Never requested anywhere:** `write_repo`, `delete_repo`, `admin_repo`, `workflow`, `packages`, `gist`.
- The stored `scopes` array is always the **granted** set GitHub returned, never the requested set.
- **Only three GitHub calls exist in the whole codebase:** `GET /user`, `GET /user/repos`, `DELETE /applications/{client_id}/token`. No repository write, clone, content read, branch, issue or star operation.

### 4.3 Public by default; private repos only with explicit consent — **implemented (D-24)**

**Decided (D-24, owner, 2026-12-12): Option A — OAuth App with zero scope at connect plus an explicit `repo` opt-in for private repositories. Option B (fine-grained GitHub App) was evaluated and declined for setup simplicity; the broadness of `repo` is acceptable because it is only requested on explicit opt-in and is never used for writes.**

- **Default:** public repositories only. Private repos stay **invisible** to the app until the user takes a deliberate second step (`GET /connect?access=private`, labelled **Grant private access** with copy stating exactly what `repo` grants).
- `access` is Zod-validated (`enum(["public","private"])`); anything else is `400 VALIDATION_ERROR`.
- Private visibility requires **both** `config.github.privateAccess === true` (this connection asked) **and** `scopes` containing `repo`; re-running a *public* connect clears the flag, so an inherited GitHub grant is never treated as fresh consent.
- Selected repos are stored with `isPrivate` flagged; private repo names/metadata are consent-gated S3 data (DATABASE_SCHEMA §3.10) and are hidden from the list API unless the active grant allows them.

### 4.4 Repository selection and synchronization — **implemented (manual only)**

- **Selection is manual and explicit** (`PATCH /repositories/:repositoryId` with `{"selected": bool}` and optional `expectedUpdatedAt` compare-and-swap → `409` on mismatch) — no auto-selection, no auto-exposure; W2.3/AI reads only `selected: true`.
- **Sync cadence:** refresh on connect + **manual "Sync now"** button (`POST /sync`). No scheduled GitHub sync in Release 1; if ever automated, reuse the D-06 scheduler — **not in Release 1**.
- One sync walks up to `GITHUB_MAX_PAGES` (10) pages of `per_page=100`, honoring the `Link` header and **stopping early when `X-RateLimit-Remaining` is 0** (`rateLimited: true` instead of a retry storm).
- Rows are upserted by `(userId, githubId)` with **one shared `lastSyncedAt`**; `$setOnInsert` owns `selected: false` and `$set` never touches `selected`/`selectedAt` → **an explicit selection survives every sync**.
- Repos no longer returned by the API are **kept** and flagged stale (`row.lastSyncedAt < integrations.lastSuccessAt`); nothing is auto-deleted or auto-deselected.
- List endpoint: `GET /repositories` with `search`, `language`, `selected`, `cursor` (opaque base64url keyset), `limit` (1..100) — server-side filtering and keyset pagination.

### 4.5 Token encryption

- Same envelope as Gmail (§3.6), **implemented in Step 22 (D-17):** AES-256-GCM, key = SHA-256 of the server-side `APP_ENCRYPTION_KEY` env var, 12-byte IV + 16-byte auth tag, envelope `"v1:<base64url(iv|tag|ciphertext)>"`, stored on the `integrations` row (`provider: github`) with `encryptionMeta {alg, keyVersion}`, S1, server-only. A wrong key or a tampered envelope throws and maps to `INTEGRATION_REAUTH_REQUIRED` — never surfaced as data. The key-rotation re-encryption pass remains PENDING.

### 4.6 Token refresh / reauthorization strategy — **implemented**

- GitHub OAuth Apps can be configured for expiring user access tokens; current documentation describes short-lived access tokens with rotating refresh tokens, and **from 2027-01-05 newly registered GitHub.com OAuth Apps and GitHub Apps will only support expiring user access tokens**. **Re-check at registration.**
- **Shipped behavior:** the flow requests **no** `offline_access`, so `tokenExpiresAt` stays `null` today; the code never assumes a token is permanent and never assumes every provider response contains a refresh token — if `expires_in` is returned it is stored, and `refreshTokenEncrypted`/`refreshExpiresAt` are stored when present.
- Refresh (when a refresh token exists) runs server-side and stores the new pair atomically because refresh tokens rotate; an invalid/expired refresh or any `401` → `status: "reauth_required"` → `409 INTEGRATION_REAUTH_REQUIRED` → the UI offers **Reconnect GitHub**.
- Credentials-unusable states (missing/undecryptable token, unknown provider id, unexpected token shape) are mapped to the same reauthorization path instead of crashing.

### 4.7 Disconnect and permission revocation — **implemented**

1. **Local:** `POST /disconnect` → confirm → erase the encrypted tokens by deleting the `integrations` row and nulling `githubRepositories.integrationId`; **the cache and the user's `selected` flags are kept** (the previously PENDING choice — reconnect restores state, private rows stay consent-gated).
2. **Provider-side:** best-effort `DELETE /applications/{client_id}/token` with client credentials before the local teardown; the response reports `revokedAtGitHub` honestly and a revocation failure never blocks the local teardown.
3. Reconnecting a **different** GitHub account deletes all of that user's cached rows first (D-32 §5).

### 4.8 API rate limit handling — **implemented**

- Authenticated GitHub REST: **reported 5 000 requests/hour** (verify — subject to current GitHub terms) — ample for manual refreshes.
- Every response's `X-RateLimit-*` headers are read: exhaustion → `429 RATE_LIMITED` with `details.resetAt` (ISO); `401` → `409 INTEGRATION_REAUTH_REQUIRED`; other upstream/network failures → `502 UPSTREAM_ERROR` with a hand-written message (no response body, code or credential is echoed). No retry storm.
- Unauthenticated calls are never made (they'd be 60/hr and pointless).
- Outcomes land on `integrations` (`lastOutcome`, `lastError`, `consecutiveFailures`) and are non-fatal to the user-facing flow.

### 4.9 Never client-side — **implemented**

- The GitHub token exchange happens entirely in route handlers; the browser only ever sees the OAuth redirect dance and our own API responses (repository DTOs shaped by inclusion projection — no `accessToken`, `refreshToken` or `tokenExpiresAt` secret fields).
- No GitHub token in `NEXT_PUBLIC_*` vars, `localStorage`, JS-visible cookies, or the client bundle (SECURITY §6.2, DATABASE_SCHEMA §7.3).
- The client data layer (`src/lib/integrations.ts`) calls only `/api/v1/integrations/github/*` — the GitHub host name never appears in client code.

---

## 5. AI Provider Architecture (security & privacy companion: SECURITY §5)

### 5.1 Provider adapter abstraction (D-07)

- One internal interface behind which free-tier providers are pluggable:

```
generate(request: { purpose, systemPrompt, data, schema }) →
  { result, usage: { promptTokens?, completionTokens?, latencyMs }, provider, model }
```

- **Responsibilities centralized in the adapter:** endpoint allow-list (from env — never user input), auth header injection, timeout + retry policy, quota accounting (writes `aiGenerations`), payload minimization (SECURITY §5.3), structured-output enforcement, error classification (quota vs validation vs provider), and the **no-paid-fallback** guarantee (§5.6).
- Provider registry = server-side config only. Step 21 implements this in `provider-config.ts` (Groq entry, fixed endpoint/model/limits/timeouts/docs) and `providers/groq.ts`; business logic depends only on the normalized internal contract.

### 5.2 Model selection strategy

- **Pinned per provider** in config (env): an explicit model name — never "latest"/auto-upgrade aliases that could silently move to a paid model. Changing the model is a config change reviewed like code.
- Selection criteria applied for the Step 21 choice: (a) a genuine free plan, (b) structured/JSON output support (needed for W2 validation), (c) documented data-retention/training policy (SECURITY §5.2/D-26), (d) stable API, (e) known pinned domain. Groq free plan was selected with default model `openai/gpt-oss-120b`; published pinned-model limits verified 2026-12-12 are 30 RPM / 1,000 RPD / 8,000 TPM / 200,000 TPD (best-effort local gate only; Groq authoritative).
- The model actually used is recorded on every call (`aiGenerations.model`) — auditable drift detection.
- If a provider degrades (quota/policy change), switching providers is a **manual config action** — the app never auto-switches to a different provider *or* a paid tier (D-04).

### 5.3 Free quota tracking

- Every provider HTTP attempt → one metadata-only `aiGenerations` row (provider, model, purpose, outcome, subject, input hash, evidence refs, provider-reported usage/latency, sanitized error) — indexed for per-day/per-purpose aggregation (DATABASE_SCHEMA §5.15). No prompt/response bodies are stored (D-25).
- Reliable provider backoff signals may set `integrations.config.quotaExhaustedUntil`; Step 21 persists it only when `Retry-After` exceeds 30 s. Short 429s surface immediately without a durable backoff. Longer than 1800 s is heuristically categorized as quota exhaustion.
- Local pacing is best-effort from `aiGenerations`: rolling 60 s RPM/TPM and rolling 24 h RPD/TPD gates against registry limits. Token counts are never fabricated; daily local quota errors carry no invented reset time. No additional minimum-interval promise is implemented.
- Quota state never blocks non-AI features (hard invariant).

### 5.4 Rate limiting and provider 429 handling

- Classified errors: `429` → normalized `AI_RATE_LIMITED` or `AI_QUOTA_EXCEEDED` (long reliably-known backoff), **no immediate retry**; retryable `5xx`/network unavailable → one bounded transport retry; timeout → no retry; auth/model/validation-final → no retry. Messages never include provider bodies/status text.
- Never hammer a rate-limited provider: later UI attempts check persisted `quotaExhaustedUntil` and local quota gates first and short-circuit with a normalized banner (no wasted calls).

### 5.5 Timeout and retry handling

| Control | Design | Status |
|---|---|---|
| Per-call timeout | **adopted (D-36):** 30 s analysis / 60 s generation via `AbortController` in the Groq adapter | implemented Step 21 |
| Transient retry | max **1** retry for retryable unavailable/5xx provider errors; adapter itself does not retry | implemented Step 21 |
| Validation retry | exactly **one** bounded re-ask on invalid AI output with failing field paths — then `AI_INVALID_OUTPUT` | implemented Step 21 |
| Never retry | timeout, 429/quota, model-unavailable, credential/config, final invalid output | implemented Step 21 |
| Idempotency | identical `inputHash` already succeeded → cached result, zero calls (analysis and artifact generation) | implemented Step 21 |
| Concurrency | UI disables duplicate actions while busy; no multi-provider fan-out (server-side single-flight locking is not claimed) | partial |

Every attempt (including failures) is logged in `aiGenerations` — failures are visible, never silent.

### 5.6 No automatic paid fallback (D-04 — hard rule)

- The adapter registry contains **only** endpoints/keys the owner explicitly configured. There is no code path that: enables a paid endpoint, tops up a balance, switches models to paid ones, or retries "just this once" on a billing-dependent provider.
- Config review rule: any provider entry must document its free-tier basis before being added (SECURITY §5.2 checklist); the checklist result is recorded in DECISIONS.md D-07/D-26 (Groq, verified 2026-12-12).
- If all configured providers are exhausted → AI features show the unavailable banner; everything else works (product principle 7).

### 5.7 Quota exhaustion behaviour (summary — W2.10 authoritative)

Detect → record (`quota_exhausted`, `quotaExhaustedUntil`) → banner with reason → prior results remain readable → manual retry only after eligibility → non-AI features unaffected → no paid fallback.

### 5.8 What is sent to the AI (data minimization summary)

Authoritative spec: **SECURITY §5.3–§5.5** (evidence pack + privacy filter, prompt-injection defenses, output validation/grounding, verified-vs-suggested separation). Integration-side obligations: adapter/service is the sole serialization point (nothing bypasses the privacy filter), D-34 consent gates the first real-data call, provider due diligence is recorded in D-26, and response projections exclude secrets per DATABASE_SCHEMA §7.5. Step 21 sends no Gmail/GitHub content and no Master CV file text (presence flag only).

---

## 8. Gmail Background Synchronization

> **Step 24 status:** the protected scheduler endpoint is **implemented** (`POST /api/v1/internal/scheduled/gmail-sync`, Bearer `SYNC_TOKEN`, timing-safe) and runs the existing Step 23 sync for every connected account sequentially (trigger `scheduler`), with per-account lock protection and per-account failure capture. **cron-job.org** is the documented free setup (D-38; manual account/job creation by the owner). Manual sync remains available in the UI when no scheduler is configured.

### 8.1 Confirmed requirements (unchanged)

Initial sync = last **15 days** · incremental target = **every 15 minutes** via **Gmail History API** · triggered by an **external free scheduler** calling a **secured internal endpoint** · **manual sync fallback** in the UI · **Vercel Hobby Cron is NOT assumed to support 15-minute scheduling** (D-05/D-06). Workflow detail: DATA_LIFECYCLE W6.

### 8.2 Why not Vercel Hobby Cron

Vercel Hobby's cron offering is frequency-limited (reported: very low daily cadence, small job count — **verify current limits, PENDING**) and **does not meet a 15-minute requirement**. This is already recorded in D-05/D-06 and PROJECT_OVERVIEW §9. Hobby cron may later serve only as an optional coarse safety-net tick — **not** the primary trigger, and not promised.

### 8.3 External free scheduler options (evaluation — all limits REPORTED, validate before build)

| Option | Reported free-tier shape | Reliability considerations | Verdict |
|---|---|---|---|
| **HTTP uptime monitor (e.g. UptimeRobot)** | Free plan advertises 5-minute checks; current UptimeRobot documentation/blog identifies custom HTTP method selection as **Pro-only**. Verify current plan details. | Good for availability monitoring/alerting, but not a safe trigger for our authenticated POST if custom methods/headers are unavailable on free. | **Not selected as scheduler**; can monitor endpoint health only if the free plan meets needs. Do not send a bearer token in a URL. |
| **Cron-as-a-service (cron-job.org)** | **Verified 2026-12-12 (official FAQ): entirely free; every-minute execution (60/hour); no stated job-count limit (fair use; abusive accounts may be deleted); arbitrary custom headers (except User-Agent/Connection) and POST bodies supported; 30-second execution timeout; execution history kept 2 days; auto-disable after >25 consecutive failures; no punctuality guarantee.** | Supports the exact POST + `Authorization: Bearer` shape needed. The 30 s timeout is the key caveat: incremental ticks are normally seconds for a single-user mailbox, and lock+cursor+dedupe make a cut-off run safely resumable next tick. Still an external dependency without an SLA. | **Selected/documented pattern (D-38)** — owner creates the free account + every-15-minutes POST job manually; endpoint stays provider-agnostic if they ever swap schedulers. No paid tier required or adopted. |
| **GitHub Actions scheduled workflow** | free minutes on the account (public repos: reported free/unlimited; private: consumes monthly minutes), minimum cron interval reported **≥ 5 min** | runs in a trusted ecosystem; secrets stored as Actions secrets; but consumes minutes, YAML maintenance, scheduled-workflow throttling on busy repos | Viable fallback; adds a repo dependency |
| **Vercel Hobby Cron** | reported: daily-scale cadence only, max few jobs | same platform, zero extra vendor | **Does not satisfy the requirement** — excluded as primary |
| Healthchecks.io-class ping services | free tier limited (reported: few checks / longer intervals) | designed for "dead man's switch", not frequent firing | Not a fit as primary |

- **Vercel distinction checked 2026-12-07:** legacy **Vercel Cron Jobs** documentation says Hobby is once-per-day and cannot meet this target. Vercel's newer **Schedules** feature is documented as Beta and says Hobby can run every 15 minutes, with a 1–15 minute jitter window. This is a different, beta platform feature, not an assumption that Hobby Cron meets the requirement; it is **not the approved external-scheduler direction** and must not silently replace D-06. It could be evaluated as an alternative only with owner approval and a documented revalidation of current plan/feature limits, private-target support, timeout/runtime behavior and the zero-cost condition.
- **Selection implemented (D-06/D-38, Step 24):** the secure endpoint ships in-app; cron-job.org's verified free pattern (above) is the documented scheduler setup. The owner must still create the free account/job and re-verify terms at setup. No free option guarantees punctuality — 15 minutes remains a **target**, with: missed ticks tolerated (next tick catches up via cursor), manual sync always available, and last-success age surfaced in the UI.

### 8.4 Authentication of scheduler requests

- The implemented endpoint `POST /api/v1/internal/scheduled/gmail-sync` validates a **shared secret** before doing anything:
  - **Baseline (implemented):** `Authorization: Bearer <SYNC_TOKEN>` compared with the server-side env var using a **timing-safe comparison** (`authorizeSchedulerRequest`). Token must be ≥ 32 chars; stored only in env (server + scheduler config), rotatable. Missing/short configured token fails closed.
  - **Hardening (optional, not implemented):** additionally `X-Sync-Timestamp` + HMAC-SHA256 signature over `timestamp + body` — prevents replay of a captured request outside a freshness window (threat T9). Bearer-only is accepted for Step 24 because the per-account lock + idempotent sync bound replay harm to an extra sync tick.
  - Method: **POST** with an empty/minimal body; cron-job.org supports custom headers for the bearer token.
- Failure modes: missing/bad token → `401 UNAUTHORIZED`, **no** sync side effects. The endpoint never trusts the caller's IP (free schedulers come from rotating IPs — IP allowlisting is unreliable, documented as a rejected control).
- The token grants **one thing only**: trigger a sync run for connected accounts. It cannot read user data (response is per-account outcome counts only, no message content), cannot send email, cannot touch other endpoints.

### 8.5 Duplicate trigger prevention and per-account locking

- **Scheduler-level:** cron-job.org has no overlap guarantee we rely on — server-level locking is authoritative (below).
- **Server-level (authoritative, implemented):** the atomic single-flight lock in `emailSyncStates` (DATABASE_SCHEMA §3.11, DATA_LIFECYCLE W6.4): concurrent triggers → one acquires the lock, the rest record a `skipped` run and return `outcome: "skipped"` — **harmless by construction**; stale locks self-expire (TTL adopted 10 min, D-37).
- **Idempotency:** even a burst of duplicate triggers cannot duplicate data (unique message index) or corrupt the cursor (cursor advances only after processing).

### 8.6 Timeout handling, retry and recovery

- The sync function must complete **within the platform function timeout** (DEPLOYMENT §7.5) → bounded batches per run (DATABASE_SCHEMA caps) so a run always finishes or records `partial`.
- Run outcomes → `syncRuns` (`succeeded|partial|failed|skipped`); transient errors get **bounded in-run retries** (max 3 attempts with backoff, W6.7) — the *next scheduled tick* is the cross-run retry; no queue/worker exists (D-01).
- Expired `historyId` → controlled bounded resync (W6.8); revoked token → `reauth_required`, sync pauses visibly.
- **Manual fallback (implemented):** "Sync now" buttons (session-authenticated `POST /api/v1/integrations/gmail/sync`) guarantee a user-driven catch-up regardless of scheduler health.

### 8.7 Monitoring last successful sync

- `emailSyncStates.lastSuccessAt/lastOutcome` + `integrations.lastSuccessAt` (denormalized for a zero-extra-query dashboard read, DATABASE_SCHEMA §1.9).
- Dashboard integration tile: "Last successful sync: X ago" with **age-based staleness warning** (proposal: warn > 45 min = 3 missed ticks, PENDING) and a **Reconnect** action when `reauth_required`.
- Missed/failed runs are visible in the run history (`syncRuns`) — failures are never silently dropped (ARCHITECTURE §13).
- Follow-up suppression honesty: when sync is stale, suggestions label their data age and gate sends behind a fresh sync (W8.2) — the monitoring story and the safety story use the same `lastSuccessAt`.

---

## PENDING register for this document

| Item | Status |
|---|---|
| D-06 scheduler product choice + its real free-tier limits + auth method (bearer vs HMAC) | **Resolved Step 24 (D-38):** endpoint implemented (Bearer `SYNC_TOKEN`, timing-safe); cron-job.org free pattern documented (owner manual setup). HMAC hardening optional/future |
| D-19 send mechanism → final scope set (`gmail.send` incremental vs upfront) and `sendKey`/`rfcMessageId` capture | **Resolved Step 24 (D-39):** Gmail `messages.send` after exact-version approval; incremental `gmail.send` at first send; `sendKey` adopted format; RFC Message-ID is not returned by `messages.send`, reconciliation matches Sent mail by recipient+subject+window instead |
| D-07 AI provider choice + privacy due-diligence evidence (SECURITY §5.2) | **Resolved Step 21:** Groq free plan selected; D-26 evidence recorded 2026-12-12. Recheck before provider/model changes; no live Groq call executed in tests |
| D-23 Gmail scope strategy | **Resolved for connect (Step 23):** `gmail.readonly` only; `gmail.send` deferred to D-19/delivery |
| Google consent-screen publishing status: Testing (7-day refresh rotation, ≤100 users reported) vs production verification (questionnaire, possible security assessment) | **PENDING — must be decided before real Gmail data flows**; verify current Google requirements |
| Scope classification of `gmail.readonly`/`gmail.send` (sensitive vs restricted) in current Google docs | PENDING verification |
| PKCE support for our Google/GitHub OAuth app types | PENDING verification |
| GitHub permission model: OAuth App (+broad `repo` on opt-in) vs GitHub App (fine-grained per-repo) | **Resolved Step 22 (D-24):** OAuth App, zero scope at connect + explicit `repo` opt-in |
| GitHub OAuth token expiration setting availability | PENDING verification |
| `githubRepositories` cache retention on disconnect | **Resolved Step 22 (D-32):** cache + selections retained, `integrationId` nulled, best-effort revocation |
| Sync lock TTL, stale-sync warning threshold, min AI call interval, timeout values | Sync lock TTL **adopted 10 min (D-37)**; AI timeouts adopted D-36; stale-sync threshold/min AI interval remain PENDING tuning |
| Privacy-policy page for Google consent screen | PENDING |
| Whether `history.list`/`messages.list` unit costs allow the proposed batch caps | PENDING verification against Google quota docs |

### References checked 2026-12-07 (re-verify before implementation)

- [Google Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) — current classification of `gmail.readonly` (restricted) and `gmail.send` (sensitive); restricted-scope verification/security assessment language.
- [Google OAuth 2.0 policies](https://developers.google.com/identity/protocols/oauth2/policies) and [OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server) — verification and Testing refresh-token behavior.
- [GitHub OAuth authorization](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) — PKCE/state, expiring tokens, refresh tokens and announced 2027 transition.
- [cron-job.org](https://cron-job.org/en/) — service advertises free execution up to 60 times/hour and custom request method/headers/body; service terms are changeable.
- [Vercel Cron Jobs pricing](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) and [Vercel Schedules](https://vercel.com/docs/schedules) — legacy Hobby daily limit vs. separate Beta Schedules frequency/jitter.
- [UptimeRobot HTTP method selection](https://uptimerobot.com/blog/introducing-http-method-selection-headgetputpatchdelete/) — method selection is described as Pro-only; verify plan before considering for triggers.

### References checked 2026-12-12 (Step 23, Gmail)

- [Gmail API users.messages](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages) + `messages.list`/`messages.get` — `format=metadata` headers-only behavior, `newer_than:` search, page tokens, `gmail.readonly` scope.
- [Gmail API users.history](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history) + `history.list` — `startHistoryId`, chronological records, invalid/expired cursor returns `404` requiring full sync.
- [Synchronize clients with Gmail](https://developers.google.com/workspace/gmail/api/guides/sync) — full vs partial sync model and history retention caveats.
- [Gmail API quotas](https://developers.google.com/workspace/gmail/api/guides/quotas) — 1,200,000 units/min/project, 6,000/min/user/project; `messages.list` 5, `messages.get` 20 metadata/60 full, `history.list` 2, `getProfile` 1; Standard/Scaled tier notes (paid Scaled Tier not adopted, D-04).
- [OAuth 2.0 for Web Server Applications](https://developers.google.com/identity/protocols/oauth2/web-server) — authorization/token endpoints, `access_type=offline`, `prompt=consent`, refresh-token issuance/expiry conditions; no PKCE parameters listed for this confidential-client flow.
- [OAuth App Verification](https://support.google.com/cloud/answer/9110914) — sensitive/restricted scopes require verification before being granted access; restricted-scope apps may need a security assessment and annual re-verification.

### References checked 2026-12-12 (Step 21, Groq AI)

- [Groq rate limits](https://console.groq.com/docs/rate-limits) — published free-plan figures for the pinned model; plan/account caveat.
- [Groq structured outputs](https://console.groq.com/docs/structured-outputs) — strict JSON-schema response support.
- [Groq Your Data](https://console.groq.com/docs/your-data) — inference retention, temporary logs and zero-data-retention statements.
- [Groq Services Agreement](https://console.groq.com/docs/legal/services-agreement) — no training/fine-tuning on customer data (§4.2).

## Change log

| Date | Change |
|---|---|
| 2026-12-07 | Initial integrations architecture (Step 13): Gmail OAuth (scopes/verification/flow/token lifecycle), GitHub OAuth (permission model + consent), AI provider adapter behavior, external-scheduler evaluation for 15-min sync with honest free-tier caveats. Documentation only — no application code changed. |
| 2026-12-12 | Step 23 (Gmail OAuth & Communication Sync): §3 updated to shipped behavior — `gmail.readonly`-only offline flow with signed one-time state (no PKCE for the confidential web-server flow), encrypted tokens with proactive/401 refresh, metadata-only 15-day initial sync, History incremental sync with cursor safety and bounded resync, §5.7 dedupe, deterministic matching (steps 1–4; AI matching deferred), D-37 disconnect/cache lifecycle, verified quota figures (2026-12-12), and §8 marked manual-only pending the Step 24 scheduler. Mocked tests only; no live Google call executed. |
| 2026-12-12 | Step 24 (Follow-up Automation & Email Delivery): §3.4 incremental `gmail.send` implemented (exact approved-version send via `messages.send` raw MIME, claimed `pending→sending` intent, definite-failure vs uncertain-`unknown` handling, Sent-folder reconciliation); §8 scheduler endpoint implemented (`POST /api/v1/internal/scheduled/gmail-sync`, Bearer `SYNC_TOKEN`) with cron-job.org free pattern verified 2026-12-12 (every-minute POST + custom headers, 30 s timeout caveat, fair-use/no SLA) and D-06/D-38 recorded. Mocked tests only; no live Google/scheduler call executed. |
| 2026-12-12 | Step 21 (AI Engine): §5 updated from proposal to implemented Groq free-plan behavior — central registry/structured-output adapter, D-34 consent gate, metadata-only usage, best-effort local quota gates, persisted reliable backoff only, D-36 timeouts, bounded retry/re-ask, normalized errors, and no-Gmail/GitHub/Master-CV-text minimization. Mocked-provider tests only; no live Groq call executed. |
