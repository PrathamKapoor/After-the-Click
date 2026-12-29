# Decision log

One entry per material decision. Newest last. Each entry states the decision,
the alternatives considered, the evidence, and the consequences accepted.

## D1 · Build 13 authentication library: Better Auth 1.7.32

**Decision.** Use Better Auth (`better-auth@1.7.32`) as the authentication
layer for Google sign-in, sessions and account management, backed by
PostgreSQL (Neon in deployment) through the bundled
`@better-auth/kysely-adapter`, with hand-written, version-controlled DDL.

**Alternatives assessed.**

| Option | Assessment |
|---|---|
| **Better Auth 1.7.32** (chosen) | Framework-agnostic web-standard handler (`Request → Response`) verified working in this repo's runtime (Node 24). Google provider enforces PKCE and verifies ID tokens server-side (issuer `accounts.google.com`, audience = client id, RS256, max token age 1 h, nonce). Default scopes `openid email profile` only. HttpOnly session cookies. First-class Google provider, session management, account linking controls, rate limiting, plugins for organizations later (Build 21). Preserves data ownership: sessions/accounts/users live in our database. |
| Auth.js (NextAuth v5) | Targets Next.js/SvelteKit/Astro route conventions; this repository is React+Vite with plain Node HTTP handlers. Awkward fit, more glue code with the same responsibilities. |
| Lucia | Archived by the author (maintenance mode); would mean owning more hand-rolled session/OAuth code with no upstream security maintenance. |
| Hand-rolled OIDC (`openid-client` + `jose`) | Maximum control, maximum burden: CSRF, state, PKCE, session rotation, revocation, linking all become our security surface. Rejected for Build 13 scope. |
| Firebase/Auth0/Supabase Auth | External account dependency, per-MAU cost considerations, data ownership/egress complexity, and broader identity scopes than needed. Rejected. |

**Evidence.** Verified against the installed package source in
`node_modules/@better-auth/core/dist/social-providers/google.mjs`:
PKCE `codeVerifier` is mandatory for Google; ID token verification options
(issuer list, audience, RS256, `maxTokenAge: 1h`, nonce check); default scopes
`["email","profile","openid"]`. Verified end-to-end on `node:sqlite`:
migrations via `getMigrations(...).runMigrations()`, sign-up 200,
`better-auth.session_token` cookie marked `HttpOnly`, session readback 200.

**Consequences accepted.**
- One more runtime dependency (audited, widely used, MIT).
- OAuth callback E2E against real Google requires owner-issued OAuth client
  credentials; documented in the setup guide. Until then the full handshake is
  covered by integration tests that stub only the network boundary
  (token endpoint + JWKS) while signing real RS256 ID tokens with `jose`.
- email+password stays disabled in the production configuration (Google-only
  identity in production); the test configuration enables it solely to
  exercise session semantics deterministically without the network.

## D2 · Build 13 database: PostgreSQL (Neon) for private workspaces; SQLite stays judge-side

**Decision.** Persistent workspace data lives in PostgreSQL accessed through
Kysely (Neon serverless HTTP driver on Vercel Node functions). The disposable
judge demo keeps its existing per-request SQLite ledgers and stays stateless.
The full local engineer workspace keeps its local SQLite ledger.

**Evidence.** Vercel function-local SQLite files are ephemeral between
invocations (documented platform behaviour and consistent with the existing
"disposable ledger" architecture). `@neondatabase/serverless` provides a
HTTP-transport driver suitable for serverless.

**Consequences accepted.** Two storage engines in the platform (SQLite local,
Postgres hosted). Mitigated by standardizing on Kysely as the query layer for
all *platform* (workspace) tables, while the existing evaluation/evidence
fixtures remain engine-owned by their current modules and are out of scope for
Build 13.

## D3 · Build 13 API surface: two catch-all Vercel functions with an internal router

**Decision.** `api/auth/[[...path]].ts` forwards to the Better Auth handler.
`api/workspace/[[...path]].ts` is a single catch-all with a small internal
router for workspace/project/contract/investigation/audit/export/delete
endpoints, each enforcing session + membership server-side.

**Alternatives.** One file per endpoint (many functions, heavier Vercel
project config, more cold starts) or a full framework (Hono/Express) behind
one function (extra dependency; the internal router is ~100 lines for the
Build 13 surface). The catch-all keeps `vercel.json` simple and matches the
existing pattern of tiny `export default { fetch }` functions.

## D4 · Synthetic operator accounts are never production identity

**Decision.** The existing local engineer workspace keeps its synthetic
account picker (engineer/reviewer/support/student). Google identities are
wired only into the new hosted platform workspace APIs. No code path links a
synthetic account to a Google account by email match or any other key.

**Evidence.** `src/server.ts` account map is local-only and documented
("Never expose the synthetic local account selection as production
authentication" — existing README). Build 13 adds no new linkage.
