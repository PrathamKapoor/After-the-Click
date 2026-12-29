# Security threat model · Build 15 state

## Assets and trust boundaries

- **Identity**: Google OIDC identities, platform sessions (HttpOnly, SameSite=Lax, hashed tokens).
- **Workspace data**: private contracts, mappings, investigations, evidence.
- **Source snapshots**: untrusted imported content (prompt injection, malicious code).
- **Runner credentials**: scoped bearer tokens controlling the execution plane.
- **Repository tokens**: owner-provided GitHub tokens (contents:read), env-only.

## Threats and controls

| Threat | Control | Verification |
|---|---|---|
| Session theft | HttpOnly + SameSite=Lax cookies, DB-backed sessions, revocation on sign-out and account deletion | platform-auth tests; cookie attribute assertions |
| Cross-tenant access | Server-side membership checks on every route; 404 not 403 for foreign resources | platform-workspace tests (Alice/Bob isolation) |
| CSRF on workspace mutations | SameSite=Lax cookies + Origin/Host match required on unsafe methods | origin-mismatch test |
| OAuth code interception / replay | PKCE mandatory, single-use state verification, code replay rejected | OAuth tests (forged state, replay) |
| Forged ID tokens | Server-side verify: issuer, audience, RS256 JWKS, max token age, nonce; fail-closed | client-submitted-token tests |
| Malicious archive content | Header-only tar parsing; traversal/absolute paths rejected; links and device nodes skipped, never followed; gzip magic validated; budgets per file/total/archive | connector tests (traversal, symlink, oversized) |
| Dependency code pollution | node_modules/dist/build/vendor excluded from snapshots | connector test (/should-not-appear) |
| Source-embedded prompt injection | Discovery emits structural facts only (no comment/string echo); AST node kinds, not text | injection + string-isolation tests |
| Arbitrary command execution via runner | Manifests only; argv arrays without shell; shell interpreters refused; per-step/total budgets; cancellation; cleanup; no Vercel-hosted execution | manifest tests + runner E2E |
| Runner credential theft/replay | SHA-256 hashed storage, 12 h expiry, revocation immediate, scoped to one project | scoped-credential tests |
| Evidence tampering | Payload SHA-256 digests, run/source identity, withdrawal with reason + audit | execution tests |
| Stale approvals | Mappings auto-stale when the revision digest changes | staling test |
| Unauthorized repository access | Name/ref validation before any network call; 404/403 surfaced, never silent empty snapshots | connector tests |
| Secret leakage | Tokens env-only and never echoed; snapshot output asserted free of token material | private-repo test |

## Residual risks (honest)

- Runner-spawned processes execute with the operator's user privileges;
  containerized isolation, filesystem/network confinement are Build 22 work.
- Postgres collectors assume read-only credentials provisioned by the owner;
  the platform also validates collector authority but cannot force the
  database user's privileges.
- The preview deployment's TLS-only cookie behaviour is pending the owner's
  Vercel preview project creation.
