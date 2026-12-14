# CareerPilot AI — Agent Instructions (repo root)

Private, single-user job-application tool (not SaaS/multi-tenant). Modular monolith: Next.js app in `ai-powered-job-application-client/`, internal server-only TS package in `ai-powered-job-application-server/`. No root `package.json`.

**Read first:** `ai-powered-job-application-client/AGENTS.md` (deep rules, UI, implementation state) → then `ai-powered-job-application-client/docs/ARCHITECTURE.md`, `DECISIONS.md` (record deviations there, don't silently override), `IMPLEMENTATION_STATUS.md` (authoritative what's-done list).

> ⚠️ Client `AGENTS.md` has stale spots — trust executable sources over it:
> - Says "no signup, one admin" — actually `disableSignUp: false` in `ai-powered-job-application-server/src/auth/index.ts`; `/signup` exists (D-31).
> - Says repo root has no files — root now has `README.md`, `.gitignore`, and this file.
> - Its route/module inventory and test count (306) drift; verify against `src/app/api/v1/` and `ai-powered-job-application-server/tests/`.
> - Its three auto-managed `nextjs-agent-*` blocks at the bottom: keep them; `next dev` rewrites them.

## Layout gotchas (will bite if missed)

- **Root is not a git repo.** Client and server are two independent nested git repos (each `first commit`). Run `git` inside the folder you changed; commit each separately. Root `README.md`/`.gitignore` are untracked by either.
- **No workspaces.** Client depends on server via `"@careerpilot/server": "file:../ai-powered-job-application-server"`; each folder installs standalone (`npm install` in each; Node 20+). Client-only install suffices for `next build` (verified), but server tests/lint need server `node_modules`.
- **Server entry is `server-only`** (`ai-powered-job-application-server/src/index.ts`, imports `server-only`). Browser/client code may import only `@careerpilot/server/contracts` (Zod DTOs, browser-safe). Never import the main entry from client components.
- **Do not "fix" `next.config.ts`:** `transpilePackages: ["@careerpilot/server"]` and Turbopack `root` pinned to the parent dir are required for the sibling `file:` package to resolve.
- **Next.js 16 ≠ training data.** `src/proxy.ts` replaces `middleware.ts` (cookie-presence gate only; real session check is per-handler/component). Before writing Next code, read the local guides in `ai-powered-job-application-client/node_modules/next/dist/docs/`.

## Commands (run from `ai-powered-job-application-client/`)

```bash
npm install   # also: cd ../ai-powered-job-application-server && npm install (once, for tests)
npm run dev        # http://localhost:3000
npm run lint       # client ESLint + server ESLint (delegates via --prefix)
npm run typecheck  # client tsc + server tsc
npm test           # server node:test suite only (client has no tests)
npm run build
```

Single test (server folder): `npx tsx --test tests/<file>.test.ts`, or add `--test-name-pattern="<name>"`. Server-only check: `cd ../ai-powered-job-application-server && npm run typecheck && npm test`.

After any change: `lint → typecheck → test → build` from the client folder. Report only what you actually ran.

## Env / setup

- Copy `ai-powered-job-application-client/.env.example` → `.env.local`, but note: **that file is currently incomplete** (only seed/log vars; uncommitted local edit). The real source of truth is `ai-powered-job-application-server/src/env/schema.ts`.
- Required: `BETTER_AUTH_SECRET` (≥32), `BETTER_AUTH_URL`, `MONGODB_URI`, `MONGODB_DB_NAME`, `NEXT_PUBLIC_APP_URL`. Optional by feature: `APP_ENCRYPTION_KEY`, `GITHUB_*`, `GMAIL_*`, `AI_*`, `SYNC_TOKEN` (≥32). Secrets server-only — never `NEXT_PUBLIC_`. Never commit `.env*` (only `.env.example`).
- Env validation is lazy (`getServerEnv()` on first server use), so builds don't need real credentials.
- Mongo: collections/indexes created lazily by repositories; GridFS bucket `careerpilotFiles`. No migration step.

## Non-negotiable invariants

- All DB/OAuth/Gmail/GitHub/AI calls server-side only; every user-owned query scoped to the authenticated user; Zod-validate all external input.
- AI never invents qualifications/experience/projects — evidence-grounded only (profile/master CV/selected GitHub data). AI optional: non-AI features must work when AI is unconfigured/quota-failed. No paid-tier upgrades/fallbacks.
- **No email sends without explicit user approval + explicit send** (follow-ups included; LinkedIn = manual copy only).
- No separate backend/microservices/Redis/queues without explicit approval (log in `DECISIONS.md`).

## UI

Stitch designs are source of truth — don't invent/redesign directions. Tokens in `ai-powered-job-application-client/src/app/globals.css` (reuse, don't hardcode); icons in `src/components/icons.tsx` + `lucide-react`; primitives in `src/components/ui/`. Avoid gradients/neon/glassmorphism/decorative illustration.

## Testing reality

All externals mocked (GitHub, Gmail, Groq, scheduler, DB via fakes) — **no live OAuth/Groq/Gmail-send/scheduler/DB round-trip has ever been verified**. Never claim live verification. Deployment target: Vercel root = `ai-powered-job-application-client/` (see client `docs/DEPLOYMENT.md`); not yet deployed from here.
