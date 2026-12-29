# Handoff · Build 15 state (product/next @ de16dcd)

## What exists now

The platform carries the verified Build 13 auth/workspace layer plus:

- **PostgreSQL-ready data plane** exercised through the production Kysely
  dialect (emulator + live harness), migration set 001–004.
- **AST-grade source discovery** for the TypeScript family (router mounts,
  handler bindings, dynamic registration, wrappers, transactions, JSX
  handlers, Next.js exports) with measured precision/recall and adversarial
  coverage; Python keeps the token scanner.
- **GitHub repository connector** reading real gzip tarballs safely (no link
  following, no traversal, strict budgets, commit-SHA identity, lockfile
  digests, changed-source re-discovery).
- **Execution mapping workbench** with the provenance model
  (static/inferred/observed/verified/unknown), review lifecycle and
  automatic staling on source change.
- **Runner control plane + local runner**: hashed scoped credentials,
  exclusive leases, heartbeats, cancellation, budgets, argv-only manifests,
  cleanup, recovery; proven end to end by the real runner binary in tests.
- **Collector SDK** with declared authority/completeness/limitations and
  scoped evidence withdrawal.
- **Cooked onboarded through the generic pipeline** (real public repo, zero
  bespoke configuration; see scripts/integrate-cooked.mjs output).
- **Signed-in lifecycle UI** covering connect → discover → map → review →
  queue → evidence, with meaningful empty states.

## What the owner can actually try

1. All local flows: `npm --prefix judge-web run build && node scripts/serve-judge.mjs`
   (anonymous demo unchanged; sign-in still degrades gracefully without
   OAuth credentials; platform features are covered by tests).
2. Live external validation (owner actions documented in
   `GOOGLE-OAUTH-SETUP.md`):
   - Neon branch → `DATABASE_URL` → `npm run test:pg-live`
   - Google OAuth client → live sign-in on the preview deployment
   - Vercel preview project for `product/next` (separate from stable)
   - optional `GITHUB_TOKEN` (contents:read) for private repositories
3. Generic Cooked onboarding: `node scripts/integrate-cooked.mjs`

## Verification evidence

`CURRENT_CHECKPOINT.md` carries exact commands, counts and exit codes for
this session.

## Honest limitations

- Runner processes are not yet containerized (Build 22).
- `observed`/`verified` provenance is produced by runner evidence only;
  mapping auto-upgrade from evidence is not wired yet.
- Contract evaluation from evidence records into the frozen evaluator is
  the next build's work (16/17).

## Reproduction

```sh
npm run typecheck && npm run lint
node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs
node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line
npm --prefix judge-web run build
node scripts/serve-judge.mjs   # then: node scripts/smoke-workspace.mjs
node scripts/integrate-cooked.mjs
npm run test:pg-live           # with DATABASE_URL (owner action)
```
