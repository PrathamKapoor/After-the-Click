# Release boundaries · Builds 55–64

~~~mermaid
flowchart LR
 A[Source and revision] --> P[Editable hypotheses]
 P --> R[Reviewed obligations and scope]
 R --> J[Bounded investigation / durable intent]
 J --> T[Approved isolated target]
 T --> C[Independent scoped collectors]
 C --> V[Three-valued evaluator]
 R --> V
 V --> E[Receipt, current validity and withdrawal]
 E --> Q[Revision comparator and repair]
 Q --> G[Reviewable CLI / workspace / CI report]
~~~

## Preview architecture
- Stateless static bundle + /api/compare uses disposable SQLite and no customer identity. /api/health (process liveness) is separate from /api/ready (actual temporary disk write/close/independent read/cleanup). Probe is cached for at most five seconds per instance, not a global health assertion. Both are anonymous and redact paths/secrets. /api/version reports backend revision, not standalone cryptographic attestation.
- Vite emits atc-build-manifest.json from actual output bytes. It records a clean local build or Vercel-reported SHA, each file length and digest. Compare exact expected SHA with /api/version and /api/ready; verify every served file digest using scripts/verify-release-readiness.mjs (loopback only). Dirty local sources intentionally report no SHA. Missing, mismatched or unavailable frontend/backend identity blocks certification, not generic demo use.
- Per-instance compare admission combines four in-flight requests, body/deadline/repetition limits and a monotonic 240-per-minute token bucket. This is not a distributed quota; production deployment needs its own platform limits. Never load test a public shared host.
- Private workspace APIs require authorization. Exact scheme + origin match for mutations, bounded streaming body and deadline, no-cache JSON. Google authentication preview and production require exact HTTPS origin, non-placeholder secret, PostgreSQL database URL, no test-password provider. Do not expose local demo auth. /api/runner/[...path] exposes only the bearer-authorized data plane, not worker execution.
- Persistent runner is a separate owner-operated process with approved manifests, separate read-only collector as appropriate, token bound to project, job lease and expiry. The Vercel function must not run arbitrary repositories, execute durable workers, or host writable SQLite. Hosted workspace data requires an isolated approved PostgreSQL database. Apply migrations only via owner-run reviewed steps.
- Local server binds operator to loopback; judge synthetic namespaces remain separate. /health and /ready have distinct scopes; /ready checks current local workspace storage, not Cooked or external runner. Each stateless execution uses fresh IDs/temp storage and cleans up. No hosted auth, provider, migration or public state was touched.

## Verification and limitation
Saved capture artifacts and their declared source revisions are recordings. Verify newly generated input digest and receipt together. All hosted and native tasks are separately gated, including exact Vercel alias mapping, GitHub Actions run and artifact, Google callback and preview DB, and Windows architecture. No paid service was used. Use the final transfer's gate matrix for observed results rather than historical counts.
