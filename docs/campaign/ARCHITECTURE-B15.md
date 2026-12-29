# Technical architecture · Build 15 state

## Platform topology

```
┌────────────────────────── CONTROL PLANE ─────────────────────────┐
│ Vercel Node functions (stateless)                                │
│  /api/auth/*       Better Auth (Google OIDC, PKCE, sessions)     │
│  /api/workspace/*  session-scoped resources + authorization      │
│  /api/runner/*     bearer runner credentials only                │
│ Storage: PostgreSQL (Neon) via Kysely — SQLite for local/tests   │
└──────────────┬───────────────────────────────────────────────────┘
               │ scoped runner credentials (hashed, expiring)
┌──────────────▼───────────────────────────────────────────────────┐
│ LOCAL RUNNER (scripts/atc-runner.mjs)                            │
│  poll → lease → execute manifest → heartbeat → report → cleanup  │
│  argv-only execution, budgets, cancellation, evidence records    │
└───────────────────────────────────────────────────────────────────┘
```

## Data model (migrations 001–004)

- **Identity**: better-auth core (`user`, `session`, `account`, `verification`).
- **Workspaces**: `workspaces`, `workspace_members` (roles owner/editor/reviewer/viewer).
- **Projects**: `projects` (+ `onboarding_step`), `reviewed_contracts`, `investigations`, `evidence_references`.
- **Source**: `source_snapshots` (digest-addressed, origin upload|repository, commit SHA refs), `discovered_candidates`.
- **Execution**: `execution_mappings` (provenance, state machine draft→confirmed/rejected→stale), `runner_registrations` (hashed credentials, expiry), `execution_jobs` (manifest + digest, lease/heartbeat state machine), `evidence_records` (authority, completeness, digest, withdrawal).
- **Audit**: `audit_events` for every material action.

## Key invariants

1. Client-supplied workspace identity is never trusted; every resource route
   resolves membership server-side; cross-user access is a 404.
2. Runner credentials are stored only as SHA-256 hashes; the data plane
   accepts nothing else; revocation is immediate.
3. Job leases are claimed with a status-guarded update and re-verified;
   stale leases are reclaimed when heartbeats stop.
4. Manifests are argv-only; shell interpreters are refused; evidence is
   accepted only from registered collectors with declared authority.
5. Telemetry (otel, events) and HTTP responses never classify as durable
   persistence; only database rows are primary records.
6. Source changes stale every reviewed mapping pinned to a previous digest.
7. Imported source is data: discovery outputs structural facts only, and
   the connector never follows archive links or escapes paths.

## Discovery pipeline

TypeScript compiler AST (TS family; cross-file mounts resolved, handler
bindings named with resolution limits, dynamic registration inferred) →
token scanner (Python and fallback) → candidates classified static|inferred.
Precision/recall measured against reference mappings in
`test/platform-discovery-review.test.ts`.

## Deliberate boundaries

- No code execution on Vercel: all execution happens on runners with
  explicit manifests and scoped credentials.
- The stable v1.0.0 contract (anonymous demo, Workshop, Cooked recorded,
  Library replay, evaluator archives, CLI) is untouched and re-verified.
- Frozen evaluator semantics remain the sole arbiter of verification;
  platform components only plan, collect and report.
