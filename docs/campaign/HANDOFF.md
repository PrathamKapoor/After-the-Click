# Handoff · Build 13 (product/next)

## What exists now

A verified, anonymous-judge-preserving authentication and workspace layer:

- **Better Auth 1.7.32** with Google sign-in (PKCE enforced, server-side ID
  token verification, scopes `openid email profile` only), HttpOnly
  SameSite=Lax cookies with the `atc.` prefix, database-backed sessions,
  rate limiting, and password auth disabled in the production configuration.
- **Platform data layer** (`src/platform/db.ts`): Kysely over Neon Postgres in
  deployment, Kysely over Node's built-in SQLite for local tests and the full
  local workspace path; idempotent, versioned migrations tracked in
  `atc_migrations`.
- **Workspace entities** (`src/platform/workspace.ts`,
  `src/platform/provision.ts`): workspaces, memberships, projects, reviewed
  contracts, investigations, evidence references, audit events. Every private
  route enforces session + membership server-side; cross-user access is a 404.
- **Vercel functions** (`api/auth/[...path].ts`, `api/workspace/[...path].ts`)
  using the same `export default { fetch }` shape as the existing stable
  functions; unconfigured deployments answer `503 auth-not-configured`.
- **Frontend** (`judge-web`): optional "Sign in with Google" affordance, signed
  account chip with sign-out, personal workspace panel (projects, reviewed
  contracts, investigations, audit trail, data export, account deletion).
  The landing animation, anonymous demo, and all stable surfaces are untouched.

## What the owner can actually try

1. `npm ci --ignore-scripts --no-audit --no-fund && npm --prefix judge-web ci --no-audit --no-fund`
2. `npm --prefix judge-web run build && node scripts/serve-judge.mjs` → open the printed loopback URL.
   The demo behaves exactly as v1.0.0; "Sign in with Google" appears in the
   header and degrades gracefully until OAuth credentials exist.
3. Follow `docs/campaign/GOOGLE-OAUTH-SETUP.md` to issue OAuth credentials and
   a Neon branch; run `node scripts/db-migrate.mjs`; then sign-in, workspace
   provisioning, contracts, investigations, export and deletion all work live.

## Verification evidence

See `docs/campaign/CURRENT_CHECKPOINT.md` (exact commands, counts, exit codes).

## Honest limitations

- The OAuth handshake is verified against a stubbed network boundary with
  real RS256 signing; it has not run against live Google endpoints yet.
- Postgres paths are wired and type-checked but not exercised against a live
  Neon database (owner action).
- No preview deployment of `product/next` exists yet; Vercel function
  behaviour (cold start, cookie flags behind TLS) is pending that deploy.
- Investigations and contracts are persisted drafts; execution planning
  arrives in Builds 15/18 and does not yet write results.

## Reproduction

```
git worktree list   # atc-next on product/next
npm run typecheck && npm run lint
node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs
node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line
node scripts/smoke-workspace.mjs   # with the preview server running
```
