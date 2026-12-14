<div align="center">

# 🎯 CareerPilot AI

### Your personal AI copilot for the entire job search — from first application to offer.

[![Next.js](https://img.shields.io/badge/Next.js-16.5-black?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4.3-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/atlas)
[![Tests](https://img.shields.io/badge/Tests-306%20passing-brightgreen)](#-testing--quality)

Save jobs · Analyse fit with AI · Tailor applications · Track everything ·<br/>
Sync Gmail · Never miss a follow-up · **Always stay in control.**

**Private · Single-user · Evidence-grounded AI · Zero paid tiers**

[✨ What it does](#-what-is-careerpilot-ai) ·
[🚀 Quick start](#-quick-start) ·
[🏗️ Architecture](#-architecture) ·
[🌐 API overview](#-api-overview) ·
[📚 Documentation](#-documentation)

</div>

---

## 📑 Contents

- [What is CareerPilot AI?](#-what-is-careerpilot-ai)
- [Why it exists](#-why-it-exists)
- [Features at a glance](#-features-at-a-glance)
- [How it works — the journey](#-how-it-works--the-journey)
- [Architecture](#-architecture)
- [Tech stack](#-tech-stack)
- [Project structure](#-project-structure)
- [Pages & screens](#-pages--screens)
- [API overview](#-api-overview)
- [Core principles](#-core-principles--non-negotiables)
- [Quick start](#-quick-start)
- [Environment variables](#-environment-variables)
- [Scripts](#-scripts)
- [Testing & quality](#-testing--quality)
- [Deployment](#-deployment)
- [Data & security](#-data--security)
- [Implementation status](#-implementation-status)
- [Troubleshooting](#-troubleshooting)
- [Documentation](#-documentation)

---

## 💡 What is CareerPilot AI?

> **In one sentence:** CareerPilot AI is a private, single-user web app that manages one person's *entire* job search — jobs, applications, recruiters, documents, emails, and follow-ups — with AI help that is grounded only in your real profile and never acts without your approval.

Most job hunting happens across ten scattered tools: job boards, spreadsheets, email threads, notes apps, and your head. CareerPilot AI brings all of it into **one calm dashboard**:

| You used to… | Now you… |
|---|---|
| Lose job links in browser tabs | Save every job in one place with deadlines |
| Guess "am I a fit?" | Get an honest, evidence-based AI match analysis |
| Rewrite your CV from scratch per job | Generate a tailored CV & cover letter in the Application Studio |
| Forget who you contacted, and when | Track recruiters, applications, and every email thread |
| Forget to follow up | Get smart, suppression-aware follow-up reminders |
| Wonder "how is my search going?" | See a clear pipeline dashboard & analytics |

> ⚠️ **It is a personal tool, not a SaaS.** There is no public multi-tenancy, billing, or team workspace. All data belongs to — and is scoped to — the one authenticated user.

---

## 🎯 Why it exists

Job searching fails on organisation, not effort. Applications get lost, follow-ups get forgotten, and tailored documents take hours to write. CareerPilot AI fixes the *process*:

1. **One source of truth** — profile, master CV, jobs, applications, recruiters, documents, and communications in a single system.
2. **AI that helps, honestly** — analysis and drafts built *only* from your verified profile, master CV, and repositories you explicitly select. If evidence is missing, the AI says so instead of inventing experience.
3. **You stay in control** — nothing is ever sent automatically. Every email needs your explicit review, approval of the exact version, and a separate explicit **Send**.
4. **Zero cost by design** — built entirely on free tiers (Vercel Hobby, MongoDB Atlas Free, Groq free plan, a free external scheduler). No paid upgrades, ever.

---

## ✨ Features at a glance

| Area | What you get |
|---|---|
| 👤 **Profile & Master CV** | Structured profile (summary, experience, education, skills, projects, certifications) + one versioned master CV stored safely in GridFS |
| 💼 **Job management** | Save jobs manually with deadline, salary, work mode & description; duplicate detection (hard + soft); search, filters, sorting, cursor pagination |
| 🤖 **AI job analysis** | Evidence-based match score (weighted estimate), matched/missing skills, qualification gaps, improvement suggestions — with full history |
| 🎨 **Application Studio** | Generate, edit, regenerate & version tailored CVs, cover letters, application emails, recruiter intros, LinkedIn messages (manual use only), and follow-up drafts |
| 📂 **Document library** | Upload PDF/DOCX, preview, download, replace with version chains, link to applications; submitted snapshots are immutable |
| 🗂️ **Application tracker** | Full lifecycle `Saved → Preparing → Ready for Review → Applied → Assessment → Interview → Offer` (+ `Rejected`, `Withdrawn`), status history, one active application per job |
| 👥 **Recruiters** | Recruiter records with verification workflow, duplicate-outreach warnings, linked applications & communication timeline |
| 🐙 **GitHub integration** | OAuth (PKCE) → sync your repositories → pick the ones that count as project evidence → they feed the AI (private repos need explicit opt-in) |
| ✉️ **Gmail integration** | Read-only OAuth → 15-day initial sync → incremental sync every ~15 min via a secured scheduler endpoint → messages auto-matched to applications/recruiters, ambiguous ones queued for your review |
| 🔔 **Smart follow-ups** | First follow-up after **5 Bangladesh business days**, second **7 business days** later (Sun–Thu working week, Asia/Dhaka), max 2 — suppressed automatically if the recruiter replied, rejected you, or an interview is booked |
| 📊 **Dashboard & analytics** | Live pipeline counts, period metrics & conversion rates, clickable status breakdown, upcoming follow-ups, recent activity, integration health |

---

## 🔄 How it works — the journey

```mermaid
flowchart LR
    A["👤 Set up profile<br/>+ master CV"] --> B["💼 Save a job<br/>(paste description)"]
    B --> C["🤖 AI analysis<br/>Am I a fit?"]
    C --> D["🎨 Application Studio<br/>Tailored CV + letter"]
    D --> E["📨 Submit & track<br/>status lifecycle"]
    E --> F["✉️ Gmail sync<br/>replies matched automatically"]
    F --> G["🔔 Follow-up due?<br/>draft → you approve → you send"]
    G --> H["📊 Dashboard<br/>pipeline & progress"]
    H -. "new opportunity" .-> B
    I["🐙 GitHub repos<br/>(you select evidence)"] -.-> C
    I -.-> D
```

**The six steps in plain English:**

1. **Set up once** — fill in your profile, upload your master CV, optionally connect GitHub and tick the repositories you're proud of.
2. **Save jobs** — find a role anywhere, paste it in manually (no scraping), with its deadline.
3. **Check the fit** — AI compares the job against *your real evidence* and shows a match estimate, matched/missing skills, and gaps. Missing facts are flagged, never invented.
4. **Tailor & apply** — the Application Studio drafts a job-specific CV, cover letter, and emails. You edit, save versions, export, and apply.
5. **Stay on top of replies** — Gmail syncs your inbox (metadata only), threads emails to the right application/recruiter, and queues anything ambiguous for your manual review.
6. **Follow up — safely** — when a follow-up is due (and Gmail shows no reply/rejection/interview), a draft is prepared. Only *your* approval of that exact version + an explicit **Send** can deliver it.

---

## 🏗️ Architecture

CareerPilot AI is a **modular monolith**: one Next.js application, cleanly split into independent domain modules — no separate backend server, microservices, Redis, or queues.

```mermaid
flowchart TB
    subgraph Browser["🌐 Browser — React 19 + Tailwind 4"]
        UI["Pages & components<br/>dashboard · jobs · studio · trackers…"]
    end

    subgraph Next["▲ Next.js 16 — App Router (client folder)"]
        RH["Route Handlers<br/>/api/v1/* — thin, session-gated"]
        Proxy["proxy.ts — cookie-presence gate"]
    end

    subgraph Server["🗄️ @careerpilot/server — internal, server-only"]
        Svc["Services — business rules"]
        Repo["Repositories — MongoDB access"]
        Contracts["Zod contracts<br/>validation at every boundary"]
        Integ["Integrations<br/>GitHub · Gmail · Groq AI"]
    end

    DB[("🍃 MongoDB Atlas<br/>collections + GridFS<br/>careerpilotFiles")]

    UI --> RH
    RH -->|"session-derived userId"| Svc
    Svc --> Repo --> DB
    Svc --> Integ
    Integ -->|"HTTPS APIs"| Ext["GitHub API · Gmail API ·<br/>Groq free tier"]
    Ext -.->|"scheduled sync<br/>Bearer SYNC_TOKEN"| RH

    style Server fill:#eef2ff,stroke:#6366f1
    style Next fill:#f0fdf4,stroke:#22c55e
```

**How a request flows:** UI → Route Handler (verifies your session, validates input with Zod) → service (business rules) → repository (user-scoped MongoDB query) → uniform `{ error: { code, message } }` envelope on failure. Business logic never lives in HTTP handlers, and the browser never talks to MongoDB, GitHub, Gmail, or the AI provider directly.

**The two-folder split** — the one structural quirk worth knowing:

```
ai-powered-job-application/
├── ai-powered-job-application-client/   ← the deployable Next.js app
└── ai-powered-job-application-server/   ← internal server-only TS package
```

The client depends on the server with `"@careerpilot/server": "file:../…"`, so each folder installs on its own — there is **no npm-workspaces root**. The server's entry point carries `import "server-only"`: importing it from browser code fails the build by design. The only browser-safe surface is `@careerpilot/server/contracts` (shared Zod DTOs).

---

## 🛠️ Tech stack

| Layer | Choice | Why |
|---|---|---|
| Framework | **Next.js 16** (App Router) + **React 19** | One deployable unit for UI + API |
| Language | **TypeScript** (strict) | Safety across client, contracts, and services |
| Styling | **Tailwind CSS 4** + Stitch design tokens | Refined light theme + dark theme, no gradients/neon/glass |
| Database | **MongoDB Atlas** (native driver) + **GridFS** | Free tier; files stored in bucket `careerpilotFiles` |
| Auth | **Better Auth** (email/password + DAL session check) | Session on every handler; queries scoped to your user |
| Validation | **Zod** (v4) contracts | Every external input validated once, at the boundary |
| AI | **Groq free plan** (`openai/gpt-oss-120b`), strict JSON-schema outputs | Evidence-grounded, quota-aware, *optional* — app works fully without it |
| Integrations | **GitHub API** (OAuth + PKCE) · **Gmail API** (read-only sync + approval-gated send) | Tokens AES-256-GCM encrypted at rest |
| Scheduling | External free scheduler (documented: cron-job.org, every 15 min) | Vercel Hobby cron can't do 15-minute ticks |
| Hosting | **Vercel Hobby** (root = client folder) + Atlas Free | Zero-cost deployment target |

---

## 📁 Project structure

```text
ai-powered-job-application/
│
├── 📄 README.md                  ← you are here
├── 📄 AGENTS.md                  ← agent/developer instructions
│
├── 🎨 ai-powered-job-application-client/        @careerpilot/client
│   ├── src/
│   │   ├── app/                  Pages, layouts & Route Handlers (/api/v1/*)
│   │   ├── components/           Shell, screens & ui/ primitives
│   │   ├── lib/                  Thin client data layer & API helpers
│   │   └── proxy.ts              Cookie-presence route gate (Next 16)
│   ├── docs/                     Architecture, decisions, status, deployment…
│   ├── next.config.ts            transpilePackages + Turbopack root pins ⚠️ don't "fix"
│   └── .env.example              ⚠️ incomplete — see Environment variables
│
└── ⚙️ ai-powered-job-application-server/        @careerpilot/server (server-only)
    ├── src/
    │   ├── db/  auth/  env/      Mongo client · Better Auth · env schema
    │   ├── contracts/            Shared Zod DTOs (browser-safe)
    │   ├── storage/              GridFS file storage
    │   └── modules/
    │       ├── profile/  jobs/  applications/  recruiters/  documents/
    │       ├── ai/  artifacts/   AI engine + generated-content versions
    │       ├── integrations/     GitHub & Gmail OAuth/API clients
    │       ├── communications/   Gmail cache, matching, review queue
    │       ├── followups/        Business-day engine, approvals, sends
    │       └── dashboard/        Metrics, series, derived activity feed
    └── tests/                    node:test suite (306 tests, all mocked/faked)
```

> 📌 **Two independent git repos.** The root is *not* a git repository — run `git` inside the client or server folder you changed, and commit each separately.

---

## 🖥️ Pages & screens

| Route | Screen |
|---|---|
| `/login` · `/signup` | Sign in / create the owner account |
| `/dashboard` | Pipeline overview, metrics, follow-up attention list, recent activity |
| `/profile` | Structured profile editor + master CV versions |
| `/my-jobs` · `/my-jobs/new` · `/my-jobs/[id]` | Job library, create flow, job detail + AI alignment panel |
| `/my-jobs/[id]/studio` | 🎨 **Application Studio** — generate/edit/save tailored materials |
| `/applications` · `/applications/[id]` | Application tracker (table ⇄ kanban) · detail, history, notes, linked docs & follow-ups |
| `/recruiters` · `/recruiters/[id]` | Recruiter directory · detail, verification, linked applications, timeline |
| `/documents` | Document library — upload, preview, versions, replace |
| `/integrations` | Connect/sync **GitHub** and **Gmail**, manage consents |
| `/communications` | Synced Gmail cache — search, thread view, confirm/reject matches |
| `/follow-ups` · `/follow-ups/[id]` | Follow-up centre · composer: draft → approve this version → explicit send |
| `/settings` | Account, appearance, AI consent revoke |

---

## 🌐 API overview

All under `/api/v1/*` (plus `/api/auth/[...all]` for Better Auth). Session-gated unless noted; every response uses a uniform error envelope.

| Group | Endpoints (summary) |
|---|---|
| `profile` | get/update profile, master-CV upload/list/content/delete |
| `jobs` | list (search/filter/sort/cursor) · create · get · update · delete |
| `applications` | list · create · get · status transitions · history · notes · delete · per-application follow-ups |
| `recruiters` | list · create · get · update · verify · delete · `:id/applications` |
| `documents` | list · upload · get/patch/delete · versions · content (preview) · download · replace |
| `ai` | job-analysis run/get/regenerate · `generate/:kind` · artifacts get/save-version · usage · consent |
| `integrations/github` | status · connect · callback · sync · repositories list/select · disconnect |
| `integrations/gmail` | status · connect · callback · sync · sync-status · disconnect |
| `communications` | list · unmatched queue · detail/thread · match · reject-match |
| `follow-ups` | list · detail · generate · draft · approve · send · send-authorization |
| `reminders` · `email-send-attempts` | list/update · detail · reconcile unknown sends |
| `dashboard` · `analytics` | overview · recent-activity · application & job-search series |
| `internal/scheduled/gmail-sync` | 🔒 Bearer `SYNC_TOKEN` only (no session) — the 15-minute scheduler tick |

---

## 📜 Core principles — non-negotiables

1. 🤖 **AI never invents.** Qualifications, experience, projects, education, achievements — only what exists in your verified profile, master CV, or selected GitHub repos. Gaps are labelled `[Evidence needed: …]`.
2. ✋ **Nothing sends without you.** No application or follow-up email goes out without explicit approval of the exact version *and* a separate explicit Send. LinkedIn messages are copy-for-manual-use only.
3. 🧩 **AI is optional.** If AI is unconfigured, over quota, or down, every non-AI feature keeps working.
4. 🔐 **Server-side everything.** DB, OAuth, Gmail/GitHub, and AI calls happen only on the server; every query is scoped to the authenticated user; secrets never get a `NEXT_PUBLIC_` prefix.
5. 💸 **Zero spend, guaranteed.** Free tiers only — no silent paid upgrades or paid fallbacks, by policy.
6. 🧱 **Modular monolith.** No separate backend, microservices, Redis, or queues without an approved, recorded decision (`DECISIONS.md`).

---

## 🚀 Quick start

**Prerequisites:** Node.js **20+** and npm. A MongoDB Atlas cluster (free tier) and a Better Auth secret (≥ 32 characters).

```bash
# 1 — clone / open the project root, then the client folder
cd ai-powered-job-application-client

# 2 — install (the client pulls in the sibling server package via file:)
npm install

# 3 — for server tests/lint standalone, install the server folder too
cd ../ai-powered-job-application-server && npm install && cd ..

# 4 — configure environment (see table below)
cp .env.example .env.local   # heavy ⚠️ warning below — fill in ALL required vars

# 5 — run
npm run dev                  # http://localhost:3000
```

> ⚠️ **`.env.example` is currently incomplete** (local seed/log vars only). The authoritative list is `ai-powered-job-application-server/src/env/schema.ts`. Env validation is lazy (`getServerEnv()` on first server use), so builds don't need real credentials — but the app needs them to serve data. Never commit `.env*` files.

---

## 🔑 Environment variables

**Required:**

| Variable | Notes |
|---|---|
| `BETTER_AUTH_SECRET` | ≥ 32 chars — signs sessions & OAuth state |
| `BETTER_AUTH_URL` | Absolute app URL |
| `MONGODB_URI` | `mongodb://` or `mongodb+srv://` connection string |
| `MONGODB_DB_NAME` | Database name |
| `NEXT_PUBLIC_APP_URL` | Public base URL |

**Optional — enable per feature (all server-only, never `NEXT_PUBLIC_`):**

| Variable | Enables |
|---|---|
| `APP_ENCRYPTION_KEY` (≥ 32) | AES-256-GCM encryption of GitHub/Gmail tokens at rest |
| `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` | GitHub integration |
| `GMAIL_OAUTH_CLIENT_ID` / `GMAIL_OAUTH_CLIENT_SECRET` | Gmail sync & sending |
| `AI_PROVIDER_NAME` / `AI_API_KEY` / `AI_MODEL` | AI analysis & generation (Groq free plan) |
| `SYNC_TOKEN` (≥ 32) | Auth for the scheduled Gmail-sync endpoint |
| `ADMIN_SEED_*` | Local-only admin bootstrap (`scripts/bootstrap-admin.mjs`) — never production |
| `LOG_LEVEL` | `debug` / `info` / `warn` / `error` |

Collections and indexes are created lazily by the repositories — **there is no migration step.**

---

## 📜 Scripts

Run from `ai-powered-job-application-client/` (lint/typecheck/test delegate to the server folder automatically):

```bash
npm run dev          # Next.js dev server → http://localhost:3000
npm run lint         # ESLint — client + server
npm run typecheck    # tsc --noEmit — client + server
npm test             # server node:test suite (306 tests)
npm run build        # production build
npm run start        # serve the production build
```

Server-only work: `cd ../ai-powered-job-application-server && npm run typecheck && npm test`.
Single test: `npx tsx --test tests/<file>.test.ts` (add `--test-name-pattern="<name>"` to filter).

> ✅ **The change checklist:** `lint → typecheck → test → build` — report only what you actually ran.

---

## 🧪 Testing & quality

| Gate | Status |
|---|---|
| Server `node:test` suite | ✅ **306 / 306 passing** (profile, jobs, applications, recruiters, documents, GitHub, AI, Gmail, follow-ups, dashboard) |
| ESLint + `tsc --noEmit` (both folders) | ✅ clean |
| Production build | ✅ passes |
| Unauthenticated smoke tests (all route groups) | ✅ pass |

> 🧪 **Honest caveat — mocked, not live.** Every external is faked in tests (GitHub, Gmail, Groq, scheduler, DB via in-memory repositories). **No live OAuth round-trip, Gmail send, Groq call, scheduler tick, or authenticated DB round-trip has been verified yet** — those happen at deployment setup. The docs never claim otherwise.

---

## 🚀 Deployment

Target: **Vercel Hobby + MongoDB Atlas Free**, with the Vercel **root directory set to `ai-powered-job-application-client/`**. A client-only install is enough to build (the server package is transpiled from the sibling folder).

1. Create the Atlas cluster → set `MONGODB_URI` / `MONGODB_DB_NAME` as server secrets.
2. Register GitHub & Google OAuth apps with the production redirect URIs (`/integrations` callbacks).
3. Add all required env vars in Vercel (Groq key + `SYNC_TOKEN` if you want AI + scheduled sync).
4. Create a free external scheduler job (cron-job.org) hitting `POST /api/v1/internal/scheduled/gmail-sync` every 15 minutes with `Authorization: Bearer <SYNC_TOKEN>`.
5. Verify one real connect + sync per integration, and a real (owner-approved) test flow end to end.

Full runbook: [`docs/DEPLOYMENT.md`](ai-powered-job-application-client/docs/DEPLOYMENT.md) · handover: [`docs/PROJECT_HANDOVER.md`](ai-powered-job-application-client/docs/PROJECT_HANDOVER.md).

---

## 🔐 Data & security

- **User-scoped everything** — every repository query filters by the authenticated `userId`; cross-user/missing ids return identical `404`s (no existence oracle).
- **Encrypted tokens** — GitHub/Gmail OAuth tokens stored as AES-256-GCM envelopes; plaintext never appears in DTOs, logs, or errors.
- **File safety** — uploads validated by magic bytes + MIME + extension agreement (10 MB cap), SHA-256 checksums, sanitised filenames, GridFS-first writes, immutable submitted snapshots.
- **Duplicate-safe sends** — approval binds an exact artifact version; sends are atomically claimed once; uncertain outcomes become `unknown` and are reconciled against Gmail Sent mail — never blind-retried.
- **Collections** — `profiles`, `jobs`, `applications`, `recruiters`, `documents`, `applicationArtifacts`, `communications`, `emailSendAttempts`, `integrations`, `githubRepositories`, `emailSyncStates`, `syncRuns`, `reminders`, `aiGenerations` (+ Better Auth's own), files in GridFS bucket `careerpilotFiles`.

---

## 📌 Implementation status

Steps 15–26 are implemented: foundation → profile/CV → jobs → applications → recruiters → documents → AI engine → GitHub → Gmail → follow-ups → dashboard → final QA audit. Authoritative detail: [`docs/IMPLEMENTATION_STATUS.md`](ai-powered-job-application-client/docs/IMPLEMENTATION_STATUS.md).

**Known / pending (honest list):**

- ⏳ **Not yet deployed** — deployment is prepared and documented, but blocked on owner credentials (Vercel/Atlas/OAuth/scheduler accounts). No production URL is claimed.
- ⏳ **Live round-trips unverified** — real GitHub/Gmail OAuth, Groq calls, Gmail sends, and scheduler ticks are mocked-only so far.
- ⏳ **PDF/DOCX generation libraries pending** (D-16) — the library handles uploads/previews today; generated-file export is planned.
- ⏳ DOCX in-browser preview, 24-hour orphan-file sweep, and public-holiday calendar are pending; a few pre-existing static demo screens remain behind auth and are not data sources.

---

## 🛠️ Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `server-only` import error in a client component | Import only `@careerpilot/server/contracts` in browser code — the main entry is server-only by design |
| Module not found for `@careerpilot/server` | Run `npm install` in the **client** folder (it resolves the sibling `file:` package); don't "fix" `transpilePackages` / Turbopack `root` in `next.config.ts` — both are required |
| App builds but data calls fail | Env is validated lazily at first server use — check `.env.local` against `server/src/env/schema.ts` (`.env.example` is incomplete) |
| `next dev` rewrites `AGENTS.md` | Expected — the three `nextjs-agent-*` blocks are auto-managed; keep them |
| Next.js API looks different from memory | This is **Next.js 16** — read the local guides in `ai-powered-job-application-client/node_modules/next/dist/docs/` before writing code. Notably: `src/proxy.ts` replaces `middleware.ts` |

---

## 📚 Documentation

Deep knowledge lives in [`ai-powered-job-application-client/docs/`](ai-powered-job-application-client/docs/):

| Doc | Contents |
|---|---|
| [`PROJECT_OVERVIEW.md`](ai-powered-job-application-client/docs/PROJECT_OVERVIEW.md) | Purpose, scope, principles, workflows, confirmed rules |
| [`ARCHITECTURE.md`](ai-powered-job-application-client/docs/ARCHITECTURE.md) | Stack, modules, data model, integrations, state |
| [`DECISIONS.md`](ai-powered-job-application-client/docs/DECISIONS.md) | Approved decision register (D-01…) — deviations are recorded here, never silently overridden |
| [`IMPLEMENTATION_STATUS.md`](ai-powered-job-application-client/docs/IMPLEMENTATION_STATUS.md) | What's actually built, module by module, with honest caveats |
| [`DATABASE_SCHEMA.md`](ai-powered-job-application-client/docs/DATABASE_SCHEMA.md) | Field-level schemas, indexes, GridFS layout |
| [`INTEGRATIONS.md`](ai-powered-job-application-client/docs/INTEGRATIONS.md) | GitHub/Gmail sync & scheduler specifications |
| [`SECURITY.md`](ai-powered-job-application-client/docs/SECURITY.md) | Auth, API/file security, threat model |
| [`DEPLOYMENT.md`](ai-powered-job-application-client/docs/DEPLOYMENT.md) | Vercel/Atlas/scheduler setup runbook |
| [`PROJECT_HANDOVER.md`](ai-powered-job-application-client/docs/PROJECT_HANDOVER.md) | Architecture, inventory & maintenance handover |

Developer/agent rules: [`AGENTS.md`](AGENTS.md) (root) → [`ai-powered-job-application-client/AGENTS.md`](ai-powered-job-application-client/AGENTS.md).

---

<div align="center">

**CareerPilot AI** — *Find the job. Prove the fit. Apply with confidence. Never miss the follow-up.*

🔒 Private & single-user · 🤖 Evidence-grounded AI · ✋ Nothing sends without your approval · 💸 Zero paid tiers

</div>
