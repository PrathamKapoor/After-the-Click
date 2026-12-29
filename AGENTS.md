# After the Click · agent working agreement

This repository is the After the Click release. Read `docs/ARCHITECTURE.md`,
`docs/VERIFICATION.md`, `docs/JUDGE-DEPLOYMENT.md` and
`docs/campaign/MASTER_PLAN.md` before changing anything.

## Non-negotiables

1. The stable v1.0.0 release (`main`, `alt`, `aftertheclick.vercel.app`,
   deployment `dpl_8UT65BqH74yY4UxGmE2QnB7Y6K3G`) must never be destabilized.
   Experimental work happens on `product/next` and separate preview projects.
2. Anonymous judge access is preserved. Sign-in is always optional.
3. Synthetic operator accounts are never production identity.
4. Every private resource is authorized server-side.
5. The evaluator's three-valued semantics are authoritative; agents never
   override them.
6. Never fabricate verification results. Report exact commands, exit codes,
   test counts and skips. Label recorded, seeded, synthetic and fresh runs.

## Verification commands

```sh
npm run typecheck          # tsc --noEmit, must be clean
npm run lint               # node --check + tsc
npm test                   # Node test suite (baseline 188 + platform tests)
node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line
npm --prefix judge-web run build
node scripts/smoke-workspace.mjs   # with node scripts/serve-judge.mjs running
```

## Platform layout (Build 13+)

- `src/platform/db.ts` — Kysely dialects (Neon Postgres, node:sqlite), DDL, migrations
- `src/platform/auth.ts` — Better Auth configuration (Google, sessions, hooks)
- `src/platform/provision.ts` — personal workspace provisioning
- `src/platform/workspace.ts` — workspace repositories and authorization
- `src/platform/workspace-http.ts` — /api/workspace router + session resolution
- `api/auth/[...path].ts`, `api/workspace/[...path].ts` — serverless entrypoints
- `scripts/db-migrate.mjs` — production schema application (better-auth + workspace DDL)
- `test/platform-*.test.ts` — platform test suites

## Campaign docs

`docs/campaign/` holds MASTER_PLAN, CURRENT_CHECKPOINT, DECISIONS,
FEATURE_MATRIX, WORKER_LEDGER, HANDOFF and the Google OAuth setup guide.
Update CURRENT_CHECKPOINT.md and WORKER_LEDGER.md after each significant unit.
