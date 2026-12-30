# Build 57 · failure schedules and independent observation

A schedule is not a finding. Evidence comes from the target's durable state, not its response, diagnostics, stdout or injection label. The operator CLI runs a **finite catalogue of reviewed, local synthetic fixtures** with explicit executable/source/lockfile provenance, a random scoped owner/run, an independent read-only physical SQLite connection, bounded interactions and cleanup. Source probes/connector labels do not authorize experiments. These adapters are not a general arbitrary-application runner and are not exposed on the hosted judge path.

## Reproduce

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix fixtures/independent-reservation-express ci --ignore-scripts --no-audit --no-fund
npm --prefix fixtures/independent-async-documents ci --ignore-scripts --no-audit --no-fund
node scripts/verify-portable-failures.mjs /new/path/portable-matrix.json
node scripts/verify-ordered-events.mjs /new/path/ordered-events.json
node scripts/verify-downstream-experiments.mjs /new/path/downstream.json
node --test test/build57-58-evidence.test.mjs
~~~

Use fresh output files and existing parent directories; no credentials, hosted target or real payment. Portable matrix uses Node 24, two real but synthetic independent implementations: synchronous Express reservation rows and asynchronous Express document intake plus a separate job worker. Cross-target reuse covers the **scheduling code** and evaluator; each schema/route still requires a declared binding and lockfile. A seed is a deliberate target fault, not a discovered bug. `healthy` runs original logic; `seeded-defect` enables the fixture's existing duplicate flag; `insufficient` runs the defective target but never performs/publishes terminal readback. It can observe a first-commit boundary for scheduling without implying terminal success.

| New portable schedule | Injection point and observed boundary | Authority for final effect |
|---|---|---|
| Lost response after commit | Host relay accepts upstream result, independently reads one row, destroys client socket, sends identical approved retry | Fresh read-only target SQL |
| Repeated submission | First same-key POST acknowledged and one row observed; same bytes sent again | Fresh read-only target SQL |
| Concurrent submission | Both requests reach a two-arrival host barrier before either upstream dispatch; no claim of simultaneous DB commits | Fresh read-only target SQL |
| Stale cache | Synthetic local cache remains at prewrite zero **after** primary SQL already shows one; retry follows | Fresh read-only primary SQL, not cache |
| Downstream timeout | Coordinator deadline actually expires while relay holds downstream reply after verified commit; separately approved retry follows | Fresh read-only target SQL |
| Cancel pending response | Host aborts the caller wait after verified commit; a separate explicit retry follows, no rollback inference | Fresh read-only target SQL |
| Reordered retries | Initial arrival held; identical retry commits first; ordered host receipts plus SQL show release order | Fresh read-only target SQL |

Exactly 7 schedules × 2 applications × 3 controls = **42** executions, first run 14 supported / 14 contradicted / 14 unresolved. These are variations across *two* apps, not 42 unique applications. Generic platform claims are unchanged; hosted API does not automatically gain every synthetic adapter. Fixed reviewed caps, source digest identity, cleanup assertions. A timeout here concerns the bounded downstream **response**, not proof that a worker or transaction stopped. Insufficient runs may expose a pre-retry boundary count but withhold the decisive terminal observation. No arbitrary app path/URL/SQL/command, no host/credential read.

**Out-of-order domain events** are separate from reordering identical submissions. `fixtures/ordered-webhooks/target.mjs` delivers version 2 then delayed version 1 to two successive independent OS worker processes. Each writes the arrival sequence and a durable version cursor. Original ignores the stale effect; the explicit seed reapplies a stale notice. Separate SQL sees both arrival versions and high-water mark two after restart. Withheld case omits the notice query, not just the verdict string. Three controls supported/contradicted/unresolved. This one adapter applies to an explicitly versioned event projection, not reservations or unattended external webhooks.

## Inventory and applicability

- Six pre-existing generic direct HTTP modes remain: normal success, sequential retry, double click, concurrent retries, response loss, precommit failure. Live smoke: `node scripts/demo-direct-http-investigation.mjs safe response-loss` then `duplicate response-loss`; accepted variants and six schedules are in the script. Precommit failure must establish zero physical effects before retry; deliberate duplicate targets without an earlier committed request can still legitimately yield one row.
- Five prior worker-specific adapters remain in `scripts/approved-downstream-experiment.mjs`: delayed visibility (independent pending/no delivery on either side of delay), partial failure (one durable order, pending job, failed attempt, no delivery), real killed/restarted worker (committed delivery and pending job retained before/after OS stop), repeated identical webhook (SQL after each real HTTP event), explicit database rollback (independent writer lock while open, no dirty read, zero records after rollback, observed retry). Each has original/seeded/withheld controls, 15 combinations; executable through the command above. These are synthetic worker-specific capabilities, not implicitly portable to unrelated schemas.
- Cooked's new local journey independently applies the postcommit-loss boundary to a third application. A/B/C/D are four isolated cases for one order scenario, not additional blind evaluation applications.
- A target without a separately observable worker acknowledgement cannot qualify for interrupted-worker or cancellation rollback claims. A target without versioned events cannot qualify for domain-event reordering. A target without read-only durable readback must abstain. Process interruption is different from database durability; see actual Postgres restart acceptance.
- All 42 portable cases and the ordered event fixture are **engineering controls**. Do not append them to the independent sealed evaluation denominator or count repetitions as distinct scenarios.

## Actual PostgreSQL and isolation gates

`node scripts/test-pg-live.mjs --pg-bin /absolute/nonroot/reviewed/postgres/bin` creates its own fresh unprivileged local cluster. The original 14 PostgreSQL 17.12 checks passed. The extended **15/15** run additionally consumed an actual immediate postmaster stop, WAL recovery and fresh TCP connections: unfinished inserted side effect disappeared, committed physical readback and withdrawn receipt survived, cancellation remained final, separate read-only collector reconnected. Two independent pools, concurrent migration, role separation, constraints/rollback, 12 concurrent writes and six advances to one job are still covered. A pool reopen by itself never counts as a DB server restart. Logs identify counts/timing and actual binary; no hosted DB touched.

Container command `node scripts/verify-container-local.mjs` returned exit 2, `UNSUPPORTED: Docker CLI missing`. No local Docker/Podman executable or reviewed immutable local image; no installation of a daemon and no pull. Eligible operator: supply `sha256:<reviewed-existing-local-Node-image>` to that script on a host with Docker; test scoped read-only input, blocked network, limits and cleanup there. Linux trusted-local checks, portable modes and the private Cooked kiosk do **not** claim container isolation or hosted acceptance.
