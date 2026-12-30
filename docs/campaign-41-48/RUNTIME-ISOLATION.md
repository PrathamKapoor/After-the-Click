# Build 42: trusted execution modes

Baseline: consolidated owner branch 673c7bba9aebb5719c12be27aace9979ea9d38d0.

## Capability contract

The runner's local capability report distinguishes **trusted-local** execution
from **container-required**. Trusted-local mode is not a sandbox: it runs
explicitly trusted jobs with a minimal environment, combined-output and wall-time
limits, and ordinary process-group cancellation on Linux/POSIX (best-effort
taskkill tree on Windows). A process capable of creating its own session or
accessing host files/network can escape these local controls. Do not use it for
untrusted imported source.

Container-required is not a request to download or start arbitrary services.
The operator supplies an already-installed immutable local Docker image ID and
a dedicated explicitly allowlisted absolute source root. Only a local Linux
daemon on its standard Unix socket is attempted. Sample policy:

```json
{"mode":"container-required","image":"sha256:<64 lowercase hex>","sourceDir":"/dedicated/test/source","network":"none"}
```

Set `ATC_ALLOWED_ISOLATION_IMAGES` to a JSON array of approved exact image IDs
and `ATC_ALLOWED_ISOLATION_TARGETS` to a JSON array of approved exact roots on
the runner. An operator must review the image contents; the runtime does not
attest that the supplied image itself contains no embedded credentials.
No Docker registry pull occurs. The execution command uses a read-only root
filesystem and source mount, a dedicated disposable output directory, non-root
uid/gid, no published ports or network, all capabilities dropped and
no-new-privileges. Docker supplies a PID limit, CPU/memory limits, file-size
limit and bounded tmpfs. The total volume of writes to the scratch bind mount is
not quota-enforced. Production workloads and arbitrary host/network destinations
are not supported. A container-required job must not fall back to host-local
execution if unavailable. Independently collected evidence is read from the
scoped output; application stdout is not authoritative. Full source-tree
attestation and a separate collector OS identity are additional independent
controls, not claims established by the container plan.

## Verification

This machine has no Docker or Podman CLI. A real bubblewrap namespace probe
failed with NETLINK_ROUTE Operation not permitted. **Container OS enforcement
and cleanup are not independently exercised here.** Plan flags, permission
validation, fail-closed required isolation, process group cancellation of an
ordinary child tree, output limits, and credential noninheritance were tested.
No claim of production-safe arbitrary code execution is made.

To exercise a real container, use a dedicated non-root Linux test operator,
local approved immutable image, source fixture and disposable runner output.
Verify sandbox filesystem/network denial, cancellation after a durable side
effect and Docker container absence after completion. Never use credentials,
production data, or a production database.

## PostgreSQL readback

`independent-postgres.mjs` prepares a portable synchronous local psql collector.
It accepts only literal 127.0.0.1 plus explicitly operator-approved port,
database and user. Configuration is `postgres-readback-v1` with schema/table,
record ID and correlation columns, generated correlation key and optional state
column. Set `ATC_ALLOWED_POSTGRES_TARGETS` to an array of exact
`{port,database,user}` entries. Use a dedicated disposable database and a
read-only role. The module invokes psql without rc file or password prompt,
sets read-only transaction and statement/lock/connect timeouts, bounds output
and row count, requires distinct record IDs, and does not inherit credentials
or libpq service settings. No remote or production connection is permitted by
the module; operator approval must refer to disposable targets only.

The local environment has no psql, postgres, initdb or pg_ctl binaries. Query
plan, target and injection rejection, and missing runtime fail-closed tests
were executed. **Real PostgreSQL collection remains unexecuted.** A dedicated
local instance with actual read-only role and before/after scenario is needed
for runtime acceptance.
