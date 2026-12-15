# CareerPilot AI — Deployment Architecture (Release 1)

> Companion to [ARCHITECTURE.md](./ARCHITECTURE.md), [SECURITY.md](./SECURITY.md), [INTEGRATIONS.md](./INTEGRATIONS.md) and [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md). Approved decisions: [DECISIONS.md](./DECISIONS.md).
>
> **Status:** Documentation-only design — **nothing is deployed yet** (no Vercel project, no Atlas cluster, no `.env*` files exist; verified). Items marked **PENDING** must be validated with the actual vendors before implementation. No free-tier capacity, limit or guarantee is asserted as fact — reported figures are flagged for validation.

Section numbering follows the Step 13 task: §9 Deployment Architecture · §10 Backup, Recovery & Monitoring · §11 Environment Variable Inventory.

---

## 9. Deployment Architecture

### 9.1 Production architecture

```mermaid
flowchart LR
    subgraph Client [Browser - owner only]
        UI[Next.js UI\nReact 19 + Tailwind 4]
    end

    subgraph Vercel [Vercel Hobby - Free]
        MW[middleware.ts - session gate]
        RH[Route handlers / Server Components\nsrc/app/api/** - all secrets live here]
        MF[Serverless functions\nNode runtime]
    end

    subgraph Data [MongoDB Atlas Free]
        DB[(careerpilot DB\n15 app collections)]
        FS[(GridFS bucket\ncareerpilotFiles)]
        AUTH[Better Auth collections\nuser/session/account/verification]
    end

    subgraph Third [Third parties - outbound only]
        G[Google Gmail API\nOAuth + read/send]
        GH[GitHub API\nOAuth]
        AI[AI provider\nfree tier PENDING D-07]
        SCH[External free scheduler\nD-06 PENDING]
    end

    UI --> MW --> RH
    RH --> MF
    MF --> DB
    MF --> FS
    MF -.server-side only.-> AUTH
    MF <--> G
    MF <--> GH
    MF <--> AI
    SCH -->|"Bearer SYNC_TOKEN\nPOST /api/gmail/sync"| MF
```

- **One Vercel project, one Atlas cluster, modular monolith** (D-01) — no workers, no queues, no Redis; background work = external scheduler → secured endpoint (D-06). Legacy Vercel Cron Jobs on Hobby are daily-only; Vercel's separate Schedules Beta documents 15-minute Hobby schedules with jitter, but it is not assumed or silently substituted for the approved external scheduler (INTEGRATIONS §8.3).
- All outbound third-party calls originate from server functions; the browser talks only to our own origin (SECURITY §6.4).
- Free Vercel domain initially (§9.6); custom domain later is optional and requires OAuth redirect-URI updates (§9.7).

### 9.2 Environment separation

| Environment | Purpose | Database | OAuth clients | AI keys |
|---|---|---|---|---|
| **Local dev** (`npm run dev`) | development on the owner's machine | Atlas cluster, database `careerpilot_dev` | Google/GitHub OAuth apps' **localhost redirect URIs** (or the same dev client with localhost URI registered) | dev/limited key |
| **Vercel Preview** (PR/branch deploys) | UI review before merging | **`careerpilot_dev`** (never prod) | dev redirect URIs (preview domain) — requires registering the preview pattern or using a fixed preview alias (**PENDING** how to handle dynamic preview domains) | dev key |
| **Vercel Production** (`main`) | the real app | Atlas database `careerpilot_prod` | **production redirect URIs** (exact prod domain) | prod key |

- **One Atlas cluster, two databases** (`careerpilot_dev`, `careerpilot_prod`) — free tier allows multiple databases in one cluster; separation prevents dev data polluting prod (justified, no extra cost). **Alternative rejected:** one shared DB (no isolation) and two clusters (cost/complexity).
- Environment variables are scoped per environment in Vercel (Production/Preview/Development each get their own values) — a preview build can never receive production secrets if configured correctly (**verify Vercel env scoping behaviour at setup — PENDING**).
- Better Auth `BETTER_AUTH_URL` and all callback URLs differ per environment (§9.7).

### 9.3 Environment variable inventory (placeholders only — §11 for the full table)

Full inventory with required/secret flags: **§11 below**. Principles:

- **No real secret values in any document, commit, log, or client bundle.** All examples are placeholders like `<mongodb-password>` / `<32+ random chars>`.
- `.env*` is gitignored (verified in `.gitignore`) and no `.env*` file currently exists; local dev uses `.env.local` (never committed).
- Production values are entered manually in the Vercel dashboard (§9.4).
- `NEXT_PUBLIC_*` variables are **inlined into the client bundle at build time** — therefore **nothing secret may ever carry that prefix** (enforced by review; only `NEXT_PUBLIC_APP_URL` exists).

### 9.4 Secret management

| Aspect | Practice |
|---|---|
| Local | `.env.local` on the owner's machine only; gitignored; never pasted into commits/issues/chat |
| Production | Vercel project → Environment Variables (Production/Preview scopes); values hidden after save; not exposed in build logs (verify current Vercel behaviour — PENDING) |
| Atlas credentials | separate DB user per environment where practical (dev user scoped to `careerpilot_dev`) — **PENDING** at cluster setup |
| Rotation | procedure per secret type: DB password (Atlas + Vercel update, no downtime — pooled connections re-auth on new connections), OAuth secrets (update in provider console + Vercel), `SYNC_TOKEN` (regenerate in app config + scheduler config), `ENCRYPTION_KEY` rotation = **requires re-encryption pass over `integrations` — PENDING (D-17)** |
| Leak response | rotate immediately → revoke OAuth tokens at providers (INTEGRATIONS §3.7/§4.7) → review audit trails (`activityLogs`, `emailSendAttempts`, `syncRuns`) → change admin password + revoke sessions (SECURITY §2.8) |
| Documentation | only placeholder tables (this file) |

### 9.5 Build and deployment process

1. **Source:** GitHub repository (owner-only); all changes go through lint + typecheck (AGENTS.md §6) before push.
2. **Build:** Vercel runs `next build` (Next.js 16, Turbopack per config) on push — `main` → Production, other branches → Preview.
3. **Build-time data access rule (important):** static prerendering must **not** touch the database (no DB reads during build; data pages render dynamically). If a page tries to read Atlas at build time without reachable credentials the build fails — the design rule is *no data fetching in static prerender* (**PENDING enforcement note for implementation**).
4. **Migrations/schema setup:** index creation and `$jsonSchema` validation are applied by an explicit init script run manually against the target database (DATABASE_SCHEMA §7.1) — **not** auto-run on deploy (**script is future implementation work**; additive-first changes only, §10.6).
5. **Rollback:** Vercel keeps previous deployments; redeploying/rollback of *code* is a platform action (**verify instant-rollback availability on Hobby — PENDING**). Database schema has **no automatic rollback** → additive-first discipline (§10.6).
6. **No CI yet** (D-18 testing strategy PENDING) — today's gates are local `npm run lint` + `npx tsc --noEmit`; recorded honestly as manual.

### 9.6 Domains

- Initial: free Vercel domain, e.g. `careerpilot-<project>.vercel.app` (**exact name PENDING at project creation**), HTTPS automatic.
- Custom domain: optional later; requires DNS + redirect-URI updates at Google/GitHub + `BETTER_AUTH_URL` change (§9.7) — a deliberate, coordinated change, not a toggle. (A custom domain itself typically costs money — **not approved**; free `.vercel.app` stays unless the owner decides otherwise, D-04.)

### 9.7 OAuth callback URLs (registration matrix)

| Provider | Environment | Redirect/callback URI (planned path — **PENDING final route naming**) | Registered in |
|---|---|---|---|
| Google (Gmail) | production | `https://<prod-domain>/api/v1/integrations/gmail/callback` — **implemented (Step 23), exact path `GMAIL_CALLBACK_PATH` in `src/contracts/gmail.ts`** | Google Cloud Console → OAuth client → Authorized redirect URIs |
| Google (Gmail) | local dev | `http://localhost:3000/api/v1/integrations/gmail/callback` | same (exact-match only — no wildcards) |
| Google (Gmail) | preview | `https://<preview-domain>/api/v1/integrations/gmail/callback` (**PENDING** — dynamic preview domains make exact registration awkward; options: fixed preview alias, or previews simply don't offer OAuth connect) | same |
| GitHub | production | `https://<prod-domain>/api/v1/integrations/github/callback` — **implemented (Step 22), exact path `GITHUB_CALLBACK_PATH` in `src/contracts/integrations.ts`** | GitHub → OAuth App → Authorization callback URL |
| GitHub | local dev | `http://localhost:3000/api/v1/integrations/github/callback` | same |
| Better Auth (session/auth routes) | all | base URL `https://<domain>` via `BETTER_AUTH_URL`; auth callback paths follow Better Auth's convention (e.g. `/api/auth/*`) — **exact paths PENDING at install** | app config |

Rules: URIs are **exact strings** (scheme, host, path, no trailing slash mismatch); changing domain ⇒ update every provider console **before** switching traffic; callback handlers validate `state` (INTEGRATIONS §3.3/§4.1).

### 9.8 Database network access strategy

- Atlas free cluster + Vercel serverless ⇒ **outbound connections from Vercel's dynamic function IPs** — a narrow static IP allowlist is not reliably possible (**verify current Vercel egress IP behaviour and Atlas–Vercel integration options — PENDING**).
- Candidate strategies (decide at cluster setup, record outcome):

| Option | Trade-off |
|---|---|
| `0.0.0.0/0` allowlist + strong credentials + required TLS (minimum TLS 1.2) | works everywhere; relies on credentials as the real barrier — **accepted residual risk for free tier, must be documented in Atlas** |
| Official Atlas–Vercel integration (if it provides managed connectivity/IP handling) | potentially cleaner — **evaluate current docs, PENDING** |
| Narrow IP allowlist | likely breaks serverless — only viable if Vercel offers stable egress ranges (verify) |

- **Required regardless:** TLS enforced on connections (`mongodb+srv://…?…` with TLS default), dedicated DB users with least-privilege DB assignment, strong unique passwords, no anonymous access, no public cluster endpoint exposure beyond the allowlist decision above.
- **Never** embed the connection string anywhere but server env (SECURITY §6.11).

### 9.9 Connection pooling and database connection reuse

- **Native driver (D-02) with a cached, module-level `MongoClient`** reused across invocations *within the same function instance* (serverless best practice — never `new MongoClient()` per request).
- Pool settings (proposal, **PENDING tuning at load test**): `maxPoolSize` ≈ 5–10 (single user, low concurrency), `minPoolSize: 0`, `serverSelectionTimeoutMS` ≈ 5 s (fail fast → friendly error, not a hung request).
- **Why pooling matters here:** each Vercel function instance holds its own pool; many cold instances × pools can approach Atlas free-tier concurrent-connection limits (**current limit PENDING validation**). Small per-instance pools + modest traffic make this safe, but it is a real constraint to watch as cold-instance count grows.
- No connection-per-request, no connection closing per request (reuse), no transactions assumed (DATABASE_SCHEMA §7.6).

### 9.10 Serverless execution considerations

| Concern | Reality + design response |
|---|---|
| **Statelessness** | no in-memory state may be trusted: sync lock lives in MongoDB (`emailSyncStates`) ✓; rate-limiters are per-instance dampeners (SECURITY §6.7) ✓; autosave conflicts use optimistic concurrency ✓ |
| **Function timeouts** | Current Vercel Functions limits documentation checked 2026-12-07 reports Hobby maximum duration of **300 seconds** (default/max details are plan/runtime dependent; re-check at deployment). Design constraint regardless: every handler (esp. Gmail sync, AI calls, PDF generation) must finish **well inside** the configured limit via bounded batches (DATABASE_SCHEMA caps) + AI timeouts (INTEGRATIONS §5.5). If a workload can't fit, it must be split across ticks — never assumed to run long |
| **Cold starts** | first request per idle instance pays init + Mongo connect (~hundreds of ms, unmeasured — no guarantee stated). Mitigations: small modules, no build-time DB access, connection reuse on warm instances; the 15-min scheduler pings keep the sync path periodically warm (incidental benefit) |
| **Concurrency** | multiple instances may run simultaneously (two tabs, scheduler + user action) — all coordination is DB-mediated (locks, unique keys) ✓ |
| **Background work** | no long-running/background threads inside functions; anything async must be an external trigger (D-01/D-06). No `waitUntil`-style fire-and-forget assumed for critical writes — writes are awaited or explicitly made safe if interrupted (idempotent patterns) |
| **Edge vs Node runtime** | **Node.js runtime** for all data/integration functions (MongoDB driver, crypto, PDF libs need Node); middleware may run on the edge runtime but only does cookie/session gating (no DB) — verify runtime split at implementation, PENDING |
| **Region** | Vercel function region vs Atlas region affect latency; pick Atlas region near Vercel's default region (**PENDING** at cluster creation — affects nothing functionally) |

### 9.11 Cold starts (summary)

Expected: warm = fast; cold = added connect latency; no SLA is promised (free tier). Monitoring of p95 latency is manual at first (§10.4); if cold starts hurt the sync deadline, the scheduler tick tolerance (§INTEGRATIONS §8.3) absorbs it — 15 minutes is a target, not an SLA.

---

## 10. Backup, Recovery & Monitoring

> Free-tier honesty first: **no backup, restore, monitoring or recovery capability below is guaranteed by any vendor unless explicitly validated.** Everything marked PENDING must be confirmed with the actual free plans before reliance.

### 10.1 MongoDB backup and export

| Aspect | Design | Status |
|---|---|---|
| Atlas Free cluster backups | MongoDB docs checked 2026-12-07 describe optional daily snapshots retaining up to four, but currently identify this as **private preview** and **billed** ($0.10/day per Free cluster, up to $3/month; payment method required). This is **not zero-cost** and is **not selected** under D-04. Availability may not be enabled for the project. | **Do not rely on or enable without explicit paid-service approval**; re-check current docs |
| Primary strategy | **manual `mongodump`** of the application database (includes all 15 collections **and** the `careerpilotFiles.files/chunks` GridFS collections) → stored on the owner's local machine (disk encryption assumed) | planned, tooling = future script |
| Cadence | proposal: **weekly** + always before schema changes/risky bulk deletes | **PENDING owner confirmation** |
| RPO (honest) | = time since last dump — worst case up to one cadence interval of data loss | accepted, documented |
| RTO (honest) | manual restore (`mongorestore`) — untested; realistically hours until a restore drill exists | **PENDING**: first restore drill is part of implementation validation |
| Where dumps live | local only; **never** committed to git, never in Vercel, never pasted anywhere | rule |
| Automation | a scheduled script on the owner's machine (macOS cron/launchd) is acceptable; a serverless full-dump endpoint is **not** proposed (timeout/bloat risk) | PENDING |

### 10.2 File recovery

- GridFS files live in the same Atlas database → **included in `mongodump`/`mongorestore`** with no extra step.
- Orphan files (bytes without metadata) are detected/swept on demand (DATABASE_SCHEMA §6.6) — restore of an old dump could reintroduce orphans → post-restore orphan sweep is part of the restore checklist (**PENDING**).
- Snapshot documents (D-12) are the priority recovery set: if partial recovery is ever needed, `applications.submittedDocumentVersions` + `documents.isSnapshot` identify what must not be lost.

### 10.3 Accidental deletion

- **No soft delete exists** (DATABASE_SCHEMA §1.6) — recovery = restore-from-backup only. Mitigations are preventive: explicit confirmation on every cascade (W1.7/W9.6), snapshot deletion blocked, append-only audit trails that preserve *what happened* even after entity deletion.
- The realistic worst case (deleted something important, no recent dump) is **permanent loss** — this is the accepted consequence of free-tier constraints and is why the backup cadence (PENDING) matters.

### 10.4 OAuth integration failures

| Failure | Recovery | Data impact |
|---|---|---|
| Token expiry / revocation | Reconnect flow (INTEGRATIONS §3.8) — user re-approves in provider UI | none; sync pauses, resumes on reconnect (cursor intact) |
| Env var lost/rotated (e.g., redeploy without secrets) | re-enter values in Vercel; tokens themselves live in Atlas, unaffected | none |
| Google/GitHub app-level misconfiguration (redirect URI mismatch after domain change) | fix console registration per §9.7 matrix | none — but sync/send blocked until fixed (visible) |
| Lost `ENCRYPTION_KEY` | **tokens become undecryptable → full re-connect required** for all integrations | re-auth only; cached data intact — **hence key loss is treated as a critical incident** (rotation/backup of the key itself: PENDING with D-17) |

### 10.5 Gmail sync failures

Layered recovery (details INTEGRATIONS §8): bounded in-run retries → next scheduled tick → manual "Sync now" → controlled bounded resync on cursor expiry → `reauth_required` banner if credentials failed. All outcomes visible in `syncRuns` + dashboard health (never silent). Stale-sync affects follow-up honesty: suggestions label data age and gate sends behind a fresh sync (W8.2).

### 10.6 AI provider outages / quota exhaustion

- Banner + backoff + cached prior results; **all non-AI features keep working** (hard invariant, D-04/D-07). Step 21 registers Groq free plan only (`openai/gpt-oss-120b` default); published limits verified 2026-12-12 are used as a best-effort local gate, with Groq authoritative.
- Recovery: automatic once a call succeeds or `quotaExhaustedUntil` passes; manual provider/model switch is a central registry/env change (INTEGRATIONS §5.6). No data loss is possible — AI is never on the critical path of stored data. There is no paid fallback.

### 10.7 Deployment rollback

| Layer | Mechanism | Status |
|---|---|---|
| Code | Vercel keeps prior deployments → redeploy/rollback of the previous build; `main` reverts via git revert | rollback availability on Hobby **PENDING verification** |
| Database schema | **forward-only, additive-first** discipline: new fields/indexes/validation added before code uses them; removal only after code stops referencing (expand → migrate → contract). **No down-migrations in Release 1** — a schema mistake is fixed forward or restored from backup (§10.1) | discipline, PENDING formalization with D-18 |
| Env vars | Vercel keeps previous values only until overwritten — **record the old value before changing** (values are hidden after save) | manual procedure |
| Rollback triggers | failing build, runtime errors spotted in logs, regression found in manual test | judgment call (no automated alerts yet, §10.8) |

### 10.8 Error monitoring

- **Primary: Vercel function logs** (platform-provided, free tier) — unhandled exceptions, route errors, OAuth failures. Log retention/limits of the free plan: **PENDING verification**.
- **Application-level trails:** `activityLogs` (user-visible events), `syncRuns` (every sync), `aiGenerations` (every AI call), `emailSendAttempts` (every send) — these are the *durable* audit signals that survive log retention.
- **No third-party APM/error tracker is approved.** A free-tier error tracker (e.g., Sentry-class) would be a **new vendor** → requires explicit approval (D-04) and a DECISIONS.md entry — recorded as PENDING option, not adopted.
- Practice until alerts exist: owner checks the dashboard health tiles + periodic manual log review (**cadence PENDING**).

### 10.9 Storage and quota monitoring

| Quota | Where observed | Action on pressure |
|---|---|---|
| Atlas storage (data + indexes) | Atlas console (manual, **PENDING** whether/what free-tier metrics are exposed) + app usage banner (Σ `documents.sizeBytes`, DATABASE_SCHEMA §6.7) | delete old exports/non-snapshots; prune only with owner action; never auto-delete |
| GridFS growth | same usage banner + document list sizes | orphan sweep (§10.2) + user cleanup |
| AI free quota | banner from `quotaExhaustedUntil` (INTEGRATIONS §5.3) | wait/manual retry; switch provider manually if configured |
| Gmail API quota | `syncRuns.error.code: rate_limited` + integration health | batch caps already bound consumption (INTEGRATIONS §3.9) |
| Vercel function usage | Vercel dashboard (free-plan limits **PENDING verification**) | reduce batch sizes / call frequency |

### 10.10 Features that require paid infrastructure or manual operation (explicit list)

| Capability | Why it's not in Release 1 |
|---|---|
| Guaranteed 15-minute scheduling | free schedulers are best-effort (INTEGRATIONS §8.3) — a guaranteed trigger would be a paid scheduler (**never silently paid — D-04**) |
| Atlas Free Cluster Backups | optional daily snapshots (up to 4) are currently documented as a **billed private-preview feature** ($0.10/day, up to $3/month; payment method required) — **not approved under zero-investment D-04**; manual dumps remain the baseline |
| Malware scanning of uploads | no free self-hosted AV approved — accepted gap (SECURITY T7) |
| Distributed rate limiting | shared store (Redis/Upstash) = new vendor/infra → D-01 approval required |
| Self-service password-reset email | needs an email-sending identity (D-19 + possibly Google verification) — manual reset instead (SECURITY §2.8) |
| Custom domain | domain registration costs money (optional, D-04) |
| APM / real-time alerting | third-party APM = new vendor/paid tier → approval |
| Google security assessment | **likely required**: Google currently classifies `gmail.readonly` as *restricted* and states that apps storing/transmitting restricted-scope data on servers must undergo a security assessment (INTEGRATIONS §3.2); cost, timing and exception eligibility must be checked, decision PENDING |
| Larger storage/compute | Atlas/Vercel tier upgrades = paid → explicit approval only |

---

## 11. Environment Variable Inventory

> Placeholders only — **no real values appear in this document** (and none exist in the repo yet; verified). `Server` = never exposed to the browser. All secrets are **server-only** by construction.

| # | Variable | Purpose | Required? | Server / Public | Dev / Prod usage | Secret? | Configured where |
|---|---|---|---|---|---|---|---|
| 1 | `MONGODB_URI` | Atlas connection string (`mongodb+srv://<user>:<pass>@<cluster>/`) | **Required** | Server only | both (same cluster, different DB via #2) | **Secret** | Vercel env (Prod+Preview); `.env.local` (dev) |
| 2 | `MONGODB_DB_NAME` | target database: `careerpilot_dev` / `careerpilot_prod` | **Required** | Server only | differs per env | Non-secret | Vercel env; `.env.local` |
| 3 | `BETTER_AUTH_SECRET` | Better Auth session/crypto secret (32+ random chars) | **Required** | Server only | differs per env (recommended) | **Secret** | Vercel env; `.env.local` |
| 4 | `BETTER_AUTH_URL` | canonical base URL of this env (`https://<domain>` / `http://localhost:3000`) | **Required** | Server only | differs per env | Non-secret | Vercel env; `.env.local` |
| 5 | `APP_ENCRYPTION_KEY` | data-encryption key for OAuth tokens at rest (D-17 — **implemented Step 22: AES-256-GCM `v1:` envelope, key = SHA-256 of this value, ≥ 32 chars**) | **Required** (GitHub integration needs it) | Server only | differs per env (never share dev key with prod) | **Secret** (highest sensitivity) | Vercel env; `.env.local` |
| 6 | `GMAIL_OAUTH_CLIENT_ID` | Google OAuth Web-application client identifier | **Required** for Gmail | Server only | per-env client or same client with per-env exact redirect URIs (Step 23 path in §9.7) | Non-secret (public identifier, still server-side) | Vercel env; `.env.local` |
| 7 | `GMAIL_OAUTH_CLIENT_SECRET` | Google OAuth client secret (`gmail.readonly` only, D-23; never `NEXT_PUBLIC_`) | **Required** for Gmail | Server only | per env | **Secret** | Vercel env; `.env.local` |
| 8 | `GITHUB_OAUTH_CLIENT_ID` | GitHub OAuth App client id | **Required** for GitHub | Server only | per env | Non-secret | Vercel env; `.env.local` |
| 9 | `GITHUB_OAUTH_CLIENT_SECRET` | GitHub OAuth App secret | **Required** for GitHub | Server only | per env | **Secret** | Vercel env; `.env.local` |
| 10 | `SYNC_TOKEN` | shared secret authenticating the external scheduler → `POST /api/v1/internal/scheduled/gmail-sync` (≥ 32 random chars; Bearer header, timing-safe compare; optional HMAC companion not implemented) | **Required** for scheduled sync (fail-closed when unset) | Server only | differs per env (preview/prod sync must not collide) | **Secret** | Vercel env; scheduler vendor's job config (e.g. cron-job.org custom `Authorization` header, D-38) |
| 11 | `AI_PROVIDER_NAME` | provider registry key (`groq` in Step 21, D-07) | Optional (AI features; unset = AI off) | Server only | both | Non-secret | Vercel env; `.env.local` |
| 12 | `AI_API_KEY` | Groq free-plan API key (server-side only; never stored in MongoDB or exposed client-side) | Required when AI is enabled | Server only | per env | **Secret** | Vercel env; `.env.local` |
| 13 | `AI_MODEL` | pinned model name (default `openai/gpt-oss-120b`; **allowlisted free-tier models only** — any other value rejects as `AI_NOT_CONFIGURED`, D-44; never auto-upgrade aliases) | Optional | Server only | both | Non-secret | Vercel env; `.env.local` |
| 14 | `NEXT_PUBLIC_APP_URL` | canonical URL used client-side (links, canonicalization) | **Required** | **Public** (inlined at build) | differs per env | Non-secret | Vercel env; `.env.local` |
| 15 | `NODE_ENV` | runtime mode | Set by platform | Server | `development` locally, `production` on Vercel | Non-secret | platform-managed, not hand-set |
| 16 | `VERCEL_URL`, `VERCEL_ENV`, `VERCEL_REGION` | platform-provided request/deploy context | Set by platform | Server | auto | Non-secret | platform-managed |
| 17 | `ADMIN_SEED_EMAIL` / `ADMIN_SEED_PASSWORD` | one-time admin provisioning (SECURITY §2.2, D-41) | Optional, **delete after use** | Server only | **never** set on Vercel | **Secret** | transient operator shell / `.env.local` (dev) |
| 17b | `ALLOW_PRODUCTION_BOOTSTRAP` | script-only exact confirmation (`bootstrap-single-admin`) gating the one-time production bootstrap; **not** part of the app env schema and never read by the running app | Required only for a production bootstrap run | Operator shell only | **never** set in deployed runtime env | Non-secret value, still transient | trusted operator shell, unset immediately after |
| 18 | `LOG_LEVEL` | logging verbosity (proposal `info`) | Optional | Server | both | Non-secret | Vercel env; `.env.local` |

**Rules:** no `NEXT_PUBLIC_*` secret ever (only #14 is public) · values never written into docs/logs/errors · rotation per DEPLOYMENT §9.4 · future reminder-delivery variables (D-20) do not exist yet and will be added to this table only when decided. **Registration (D-41):** `NODE_ENV=production` (platform-set) disables public sign-up at the Better Auth framework level; the first production account is created once via `bootstrap-admin.mjs` from a trusted operator shell (row 17b) — never via `/signup`.

---

## PENDING register for this document

| Item | Status |
|---|---|
| Vercel Hobby compute limits: re-check function timeout, legacy Cron vs Schedules Beta, log retention, rollback availability, env scoping | Partially checked 2026-12-07 (current docs report 300 s max; Cron Jobs daily; Schedules Beta 15 min with jitter); revalidate at deployment |
| Atlas Free tier: re-check 0.5 GB storage, 500 connections, 100 ops/s, 10 GB in/out per rolling 7 days; backup private-preview billing/availability; IP-allowlist/Vercel options | Partially checked 2026-12-07 against official MongoDB docs; validate at cluster setup |
| D-06 scheduler product + its real limits (INTEGRATIONS §8.3) | Pending Validation |
| Preview-environment OAuth callback handling (dynamic preview domains) | PENDING design decision |
| Final OAuth callback route paths (`/api/oauth/...` vs Better Auth conventions) | **GitHub resolved (Step 22): `/api/v1/integrations/github/callback`**; **Gmail resolved (Step 23): `/api/v1/integrations/gmail/callback`** |
| `APP_ENCRYPTION_KEY` name + rotation/backup procedure (D-17) | **Name + mechanism implemented (Step 22: AES-256-GCM `v1:` envelope)**; rotation/backup procedure still PENDING |
| Pool sizing + timeout values (load-test based) | PENDING |
| Backup cadence + first restore drill + optional local auto-dump script | PENDING owner confirmation |
| Additive-first schema-change formalization (ties to D-18) | PENDING |
| Atlas region selection + dedicated per-env DB users | PENDING at cluster setup |
| AI key per-env vs shared | Recommended per-environment values in Vercel; Step 21 registry/env names implemented (`AI_PROVIDER_NAME`, `AI_API_KEY`, `AI_MODEL`) |
| Build-time "no DB access during prerender" enforcement note | PENDING at implementation |

### References checked 2026-12-07 (re-verify before deployment)

- [MongoDB Atlas Free Cluster Limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) — storage, connections, transfer, throughput and unsupported network/monitoring features.
- [MongoDB Free Cluster Backups](https://www.mongodb.com/docs/atlas/backup/cloud-backup/free-cluster-backup/) — private-preview status, billing, daily snapshots and retention.
- [Vercel Cron Jobs usage and pricing](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) — legacy Hobby Cron daily limit.
- [Vercel Schedules](https://vercel.com/docs/schedules) — separate Beta feature and Hobby's 15-minute schedule/jitter statement.
- [Vercel Function limits](https://vercel.com/docs/functions/limitations) — current maximum-duration table.

### References checked 2026-12-12 (Step 22, GitHub OAuth)

- [GitHub "Authorizing OAuth apps"](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) — authorization-code flow, `state`, single-use codes, expiring user tokens, token revocation endpoint, PKCE support.
- [GitHub REST API "Rate limits"](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) — 5,000 req/h authenticated, `X-RateLimit-*` headers, secondary limits.
- [GitHub REST API "Pagination"](https://docs.github.com/en/rest/using-the-rest-api/rest-api-endpoints#pagination) — `Link` header / `per_page` semantics.
- [GitHub "Configuring OAuth app callback URLs"](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#redirect-urls) — exact-match callback registration (no wildcards).

### References checked 2026-12-12 (Step 21, Groq AI)

- [Groq rate limits](https://console.groq.com/docs/rate-limits) — published free-plan figures for the pinned model and plan/account caveat.
- [Groq structured outputs](https://console.groq.com/docs/structured-outputs) — strict JSON-schema response format.
- [Groq Your Data](https://console.groq.com/docs/your-data) — inference retention/troubleshooting-log and zero-data-retention statements.
- [Groq Services Agreement](https://console.groq.com/docs/legal/services-agreement) — customer-data training/fine-tuning prohibition (§4.2).

## Change log

| Date | Change |
|---|---|
| 2026-12-07 | Initial deployment architecture (Step 13): production diagram, environment separation, secret management, callback matrix, pooling/serverless/cold-start design, backup/recovery/monitoring with honest free-tier caveats, full environment-variable inventory. Documentation only — no application code changed. |
| 2026-12-12 | Step 22 (GitHub OAuth): callback matrix now carries the **implemented** GitHub path `/api/v1/integrations/github/callback` (production + localhost) sourced from `GITHUB_CALLBACK_PATH`; `APP_ENCRYPTION_KEY` row updated to the shipped AES-256-GCM mechanism (D-17) and marked required for the GitHub integration; PENDING register split (GitHub paths resolved, Gmail paths still open). No application code changed. |
| 2026-12-12 | Step 21 (AI Engine): §10.6 and §11 updated for the Groq free-plan registry — `AI_PROVIDER_NAME=groq`, server-only `AI_API_KEY`, optional pinned `AI_MODEL` (default `openai/gpt-oss-120b`); verified-limit references added. AI remains optional with no paid fallback. |
| 2026-12-12 | Step 23 (Gmail OAuth & Sync): §9.7 Gmail callback matrix updated to the implemented exact path `/api/v1/integrations/gmail/callback`; §11 Gmail env rows clarified (`gmail.readonly` only, Web-application client, per-env exact URIs). Manual sync only — scheduler remains Step 24 (D-06). |
| 2026-12-12 | Step 24 (Follow-up Automation & Email Delivery): §11 `SYNC_TOKEN` now documents the implemented `POST /api/v1/internal/scheduled/gmail-sync` Bearer endpoint (fail-closed when unset); documented free scheduler setup is cron-job.org every 15 minutes via POST + `Authorization` header (verified free pattern, 30 s timeout caveat, D-38 — manual owner setup, no paid tier). |

