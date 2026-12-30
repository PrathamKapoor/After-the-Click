# Build 50 runtime acceptance, cancellation and isolation

## Actual PostgreSQL (not pg-mem)

A non-root Linux x64 disposable local native PostgreSQL 17.12 server ran against
the actual Kysely TCP dialect and Better Auth schema migration. A fresh
temporary cluster and database were created, bound to literal loopback only,
populated solely with synthetic data, stopped, and removed. No ambient
DATABASE_URL/POSTGRES_URL, production connection, private credentials, cloud DB,
or external database access occurred. The native runtime came from pinned
`@embedded-postgres/linux-x64@17.12.0-beta.19` installed in a separate temporary
directory with lifecycle scripts disabled. The binary's version output was
`postgres (PostgreSQL) 17.12`. Only validated intra-package library symlinks
from its manifest were restored. The runtime package is not an added product
dependency. The project depends on pinned TCP `pg@8.23.1` and types;
non-loopback existing Neon transport remains separate.

Actual command, after installing project dependencies and obtaining reviewed
native PostgreSQL binaries:

```sh
node scripts/test-pg-live.mjs --pg-bin /absolute/reviewed/postgres/bin
```

The harness demands an explicit binary directory, not an existing database
URL. Use a non-root local operator. For Windows, install a reviewed native
PostgreSQL distribution, then run in PowerShell:
`node scripts/test-pg-live.mjs --pg-bin "C:\Program Files\PostgreSQL\17\bin"`.
Windows procedure is prepared, not executed on Linux. The harness initializes
a new temporary synthetic cluster with trust auth **only on its disposable
loopback instance**, not an external service, and never reuses an existing
database or credentials. Use a dedicated test host; do not use the ephemeral
cluster configuration for production. Local TCP URLs require explicit port and
no query/fragment; server configuration retains DATABASE_URL preference and
POSTGRES_URL fallback. Values are never printed by capability diagnostics.

Actual successful run: 14 checks, exit 0, ~2.886s. These verified native server
creation, migration 10/10 and zero on repeat, concurrent application of one
reconstructed previous migration on two independent pools, account isolation,
actual rollback invisible to another pool, FK/unique failure, 12 concurrent
writes, six advances producing one job, heartbeat/lease fencing/cancellation,
independent physically scoped PostgreSQL observation, evidence publication and
withdrawal, pool restart persistence, server shutdown/cleanup. A read-only
role could not insert; a fabricated view and overprivileged owner role were
rejected. This is a bounded synthetic local acceptance, not hosted Neon,
Windows, production-scale load, full historical-package upgrade or external
integration certification. The publication case seeded the target-side
operation directly and then used the actual read-only worker, fenced evidence
API and withdrawal path. Prior failures retained in campaign evidence:
Unix-domain sockets unavailable (explicit TCP-only startup resolved it);
connection exhaustion (local TCP pool capped at five); early harness fixture
errors were corrected rather than bypassed.

The independent PostgreSQL collector uses a separately spawned read-only TCP
worker. The literal loopback target, port, database and dedicated role require
an operator allowlist, `ATC_ALLOWED_POSTGRES_TARGETS`. The worker starts a
read-only transaction and bounded query, validates ordinary table (not view,
foreign table or unreviewed partition), allowed scalar column types, absence
of generated columns, role privilege limits, distinct identities, result
count and timeouts. It rejects ambient database credentials. A connection
failure exposes only a coarse stage/SQLSTATE, not a connection string.

## Container and host capabilities

`node scripts/runtime-capabilities.mjs` gives a diagnostic without connecting
to a database or launching any target. The current cloud has no Docker or
Podman CLI. An eligible host should review an immutable existing local
Docker image with Node, then run:

```sh
node scripts/verify-container-local.mjs sha256:<reviewed-local-image-id>
```

The portable smoke creates only synthetic markers and a disposable output,
uses an explicit operator-approved source digest and image, tests input
read-only, host-anchor denial, separate output, minimal environment,
loopback-host reachability denial and cancellation of an ordinary descendant.
It cannot pull an image or use external/production targets. Actual run on this
cloud returned exit 2 `UNSUPPORTED` ("Docker CLI missing"), so no actual
container OS guarantees are certified. Seven plan/fail-closed/host process
tests ran and passed. There is no fallback from container-required.

The reviewed source tree digest covers all entries within the dedicated root,
file content, path and executable bits, rejects symlinks and special nodes,
and has explicit entry/byte caps. Operator must approve the digest in
`ATC_ALLOWED_ISOLATION_SOURCE_DIGESTS` (JSON mapping absolute reviewed root
to SHA-256); existing approved image/root lists remain necessary. Before an
actual container run a new staged source snapshot is copied and verified,
then mounted read-only instead of the mutable original. Any changed tree
requires fresh review. Source digest preparation is a static check, not a
container guarantee. Scratch aggregate storage quota remains unenforced; Docker
limits individual file size, tmpfs, PID count, memory and CPU. Trusted-local
mode has scoped environment and bounded output/time; it is not a filesystem
or network sandbox. Host process groups and Windows taskkill are best-effort
for deliberately detached children. Container direct-HTTP against an already
running host process remains unsupported. Recorded and simulated results never
inherit the ISOLATED label.

## Cancellation receipt and separate reconciliation

The original cancelled investigation remains cancelled. Control-plane
cancellation stops normal publication but does not establish physical
rollback, external effect absence, execution termination or cleanup.
No compensation is available through this action.

After cancellation, an owner/editor can explicitly approve one persistent,
already-reviewed collector from the frozen previous manifest. The request is
bound to exact scope digest, effect, revision, operation, correlation and
original assigned runner; approval expires after 15 minutes. Relative
ephemeral files are not substituted. A distinct terminal receipt can contain
an observed durable identity set or unavailable status. No completion verdict
or ordinary evidence records are changed, and repeated receipt submission
cannot rewrite a terminal result.

With the integrated local reconciliation API and original runner
authorization, after the user separately approves a persistent target:

```sh
# ATC_CONTROL_PLANE must be the explicit literal loopback control plane.
# ATC_RUNNER_TOKEN is supplied via the operator's existing authorized runner environment.
# ATC_ALLOWED_RECONCILIATION_SQLITE_PATHS contains approved exact absolute disposable paths.
node scripts/reconcile-cancelled.mjs recon-<approved-request-id>
```

For a PG collector use the existing local read-only target allowlist.
The standalone action performs a scoped read only; it never launches the
application or attempts compensation. The unit fixture independently read
one committed SQLite row (foreign row excluded), rejected unauthorized path
and actor/runner mismatch, preserved cancelled case/job status, and refused
duplicate terminal receipt. This does not claim that all target effects
are reconciled; missing scope or collector stays unknown.
