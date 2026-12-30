# Feature matrix

Statuses: **verified** (implemented with passing checks), **unverified**
(implemented, checks pending), **partial**, **planned**, **blocked**.

## Stable v1.0.0 contract (re-verified on product/next @ Build 13)

| Capability | Status | Evidence |
|---|---|---|
| Anonymous judge demo (Workshop comparison) | verified | browser smoke: anonymous comparison executes; 31/31 engineer browser tests pass |
| Recorded Cooked gallery | verified | browser suite (workspace.spec) |
| Library replay | verified | browser suite + Node suite |
| Evaluator v1/v2 archives | verified | 188 baseline Node tests |
| Portable CLI + receipts | verified | baseline Node tests (unmodified) |
| Evidence withdrawal/export | verified | baseline Node tests |
| Linux/Windows/judge CI | verified | GitHub Actions on stable branch (unchanged) |

## Build 13 · Google Sign-In + persistent workspaces

| Capability | Status | Evidence |
|---|---|---|
| Better Auth + Google provider (PKCE enforced) | verified | test/platform-oauth.test.ts (full handshake) |
| Server-side ID token verification (issuer, audience, RS256, max-age, nonce) | verified | client-submitted-token tests: forged rejected fail-closed; valid accepted |
| Scopes limited to openid/email/profile | verified | scope assertions in OAuth test |
| HttpOnly SameSite=Lax session cookies, `atc.` prefix | verified | cookie assertions in platform-auth tests |
| Session expiry enforcement | verified | expired-session test |
| Sign-out + session revocation | verified | sign-out test |
| Password auth disabled in production config | verified | rejected when flag unset |
| Personal workspace auto-provisioning | verified | first sign-in provisions owner workspace + audit event |
| Workspaces / memberships / projects / reviewed contracts / investigations / evidence references / audit events | verified | schema test + lifecycle test |
| Server-side membership authorization (cross-user 404) | verified | cross-user isolation tests |
| Origin check on workspace mutations | verified | origin-mismatch test |
| Data export (user-scoped) | verified | export test |
| Account deletion with cascade + session revocation | verified | deletion test |
| Unconfigured deployment answers 503 without fake login | verified | config tests + browser smoke |
| Vercel functions: /api/auth/*, /api/workspace/* | unverified on Vercel | local preview exercises identical handlers; preview deploy is an owner action |
| Neon Postgres data plane | unverified on Neon | Kysely PostgresDialect wired; migration script ready; needs DATABASE_URL |
| Real Google OAuth in browser | blocked (owner action) | requires GOOGLE_CLIENT_ID/SECRET + registered callback; guide: docs/campaign/GOOGLE-OAUTH-SETUP.md |
| UI: sign-in affordance, account chip, workspace panel | verified | smoke-workspace.mjs (7 checks) |
| UI: sign-in gracefully degrades when unconfigured | verified | browser smoke check |

## Build 14 · Source intelligence (slice 1)

| Capability | Status | Evidence |
|---|---|---|
| Lexer-based discovery (express, nextjs, react, sql, prisma, drizzle, queue, fastapi, flask engines) | verified | test/platform-source-discovery.test.ts (8 tests) |
| Comments/string contents never become candidates | verified | string-isolation + injection tests |
| Source-embedded prompt injection cannot echo into output | verified | injection fixture test |
| Source snapshot identity (path-normalized SHA-256) | verified | identity stability test |
| Import endpoint: budgets, traversal rejection, cross-user denial | verified | test/platform-source-intel.test.ts |
| Onboarding step advances to review_candidates on import | verified | integration test |
| Discovery UI with classification badges | verified | frontend build + smoke |
| GitHub App repository connector (branches/tags/PR context) | blocked (owner action) | needs GitHub App authorization; upload path works today |
| Execution-mapping confirmation flow | planned | Build 14 slice 2 |

## Build 15–22

Planned. See docs/campaign/MASTER_PLAN.md.


## Builds 34–40 superseding candidate status

See [detailed independent gate results](BUILD34-40-ACCEPTANCE.md). This is the new local review branch, not a deployed claim.

| Capability | Current scope |
|---|---|
| Independent scoped evidence | Verified SQLite + approved sequential loopback HTTP, bounded; stdout telemetry; no full app attestation |
| Evaluator / runner | Original evaluator and authorized lifecycle regressions passed; historical verdicts are not current assurance |
| Release gate | Actual local immutable-ref safe, seeded mutant, withheld; hosted PR gate pending |
| Generic application validation | External synthetic 7/7 executed, StudyPilot local practice-save 3/3; conflict evaluator-level only; generic Cooked bootstrap unverified |
| Investigation planner | Eleven explicit scenario descriptors; only implemented approved capabilities selected; no claims for unimplemented faults |
| Product UI | Result focus, mobile, graph/role views, consent, onboarding and accessible controls tested locally |
| Enterprise readiness | Existing features preserved; host isolation/tenant/OAuth/Neon/PR/deployment gates open |
