# Current checkpoint

Last updated: 2026-12-29 (UTC), Build 13 delivered; Build 14 slice 1 (source intelligence) implemented and verified locally.

## Branch state

- `product/next` created from stable commit `edab4647b76684500c78c22a3392e4e85698dac6`.
- Worktree: `C:\Projects\after-ze-clike\atc-next` (stable checkout untouched in `atc-release`).
- `main`, `alt`, and the stable Vercel deployment were not modified.

## Build 13 verification record

Environment: Windows, Node 24.19.0 local (CI reference 24.21.0), worktree of
`product/next`.

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Node suite | `node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs` | 208 pass / 0 fail / 7 skipped (baseline 188 preserved + 20 new) |
| Engineer browser suite | `node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line` | 31 passed / 6 skipped |
| Judge UI build | `npm --prefix judge-web run build` | built (312.84 kB js) |
| Judge browser smoke | `node scripts/smoke-workspace.mjs` against local preview | 7/7 pass |

New test files: `test/platform-migrations.test.ts`,
`test/platform-auth.test.ts`, `test/platform-oauth.test.ts`,
`test/platform-workspace.test.ts`.

## Build 13 status

- [x] Authentication architecture assessment (DECISIONS.md D1–D4)
- [x] Platform data layer (Kysely dialects for Neon Postgres and node:sqlite, versioned DDL, idempotent migrations)
- [x] Better Auth configuration (Google, PKCE, HttpOnly/Lax cookies, rate limiting, server-side session storage)
- [x] Workspace entities + server-side authorization + audit trail
- [x] Vercel API functions (`api/auth/[...path].ts`, `api/workspace/[...path].ts`) + vercel.json include rules
- [x] judge-web sign-in affordance, account chip, personal workspace panel, export/delete
- [x] Full regression verification (existing 188 preserved; 31 browser tests green)
- [x] Commit to product/next (`036ac47`) and pushed to origin

## Blocked / owner actions

1. Google OAuth client credentials (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)
   — guide: `docs/campaign/GOOGLE-OAUTH-SETUP.md`. Until set, hosted auth
   answers `503 auth-not-configured`; the demo stays anonymous and fully usable.
2. Neon development branch + `DATABASE_URL` for the hosted workspace database,
   then `node scripts/db-migrate.mjs` once against it.
3. Preview deployment of `product/next` to a **separate Vercel project**
   (never the stable alias). The stable public deployment must not change.

## Next (Build 14)

Repository onboarding + source intelligence. Entry points:
`src/source-analysis.ts` (existing scanner), Build 14 section of MASTER_PLAN.
