# Independent Express reservation onboarding acceptance

Executed at source baseline 8c9ce86ac43e6d2a56b3395505aadb3611f46a96
with Node 24.x and installed Express 5.2.1. A separate synthetic Express
application in `fixtures/independent-reservation-express` contains real HTTP
routes, a Node package manifest and a SQLite schema. Its reviewed promise
is: the same request identity does not create a second reservation.

Run from checkout root:

```sh
npm --prefix fixtures/independent-reservation-express ci --ignore-scripts --no-audit --no-fund
node scripts/verify-onboard-express.mjs
```

This independently authored fixture is not a blinded external application
or a production environment. The seeded duplicate is an explicitly selected
runtime mutation of the same source revision, not a second Git revision.
Each case has a separate disposable database and ephemeral loopback service.
The harness signs into an in-memory local test account, imports actual source
and dependency manifest through the workspace API, reads its persisted
proposal, reviews its obligation, manually starts the expressly approved
fixture outside ATC, checks readiness, approves its actual run/collector
binding, starts the actual runner and obtains a generic platform verdict.
No edits to ATC implementation were required.

## Static mapping versus manual review

The source proposal found 17/20 non-null fields; 3/20 intentionally unknown
(ephemeral runtime URL, readiness URL and request body). It proposed the
exact Node startup command and SHA-256, POST /reservations and GET /health,
SQLite database filename, schema/table/primary key, request correlation
column and request body field, candidate outcome ID, promise, obligation,
SQLite readback and sequential-retry experiment. These are static or inferred,
never runtime evidence. The actual verified script digest was
583dbc0cf3e88f7bda210234dd83c30be6bc2fdc449dc219d9867811a87287fd.
Source snapshot digest: 4b68f5b4c5afdd5586baffe5b0a85ca0b0ac008334fc6a5131dea22e99ffa16d.

Accepted after source inspection: runtime, startup argv and script hash,
endpoint/method, database type/file/schema/table and ID column,
correlation column/body field, candidate response ID, suggested collector
and sequential scenario. The inferred user-facing text and at-most-once
obligation were separately human-authorized as the explicit project promise.

Manual completion remained necessary: resolve reviewed local script,
choose the ephemeral runtime URL and health endpoint, use an absolute
disposable database file, review empty request data (runner supplies generated
request identity), specify echoed correlation field, set bounded timeout,
select the mutation/withheld policy and explicitly approve execution. The
fixture is started by the operator/harness, not automatically provisioned
from arbitrary untrusted source; direct runner mode observes an already-running
disposable service. This is a usable assisted onboarding path for a simple
supported framework, not universal automatic onboarding.

## Recorded results

Measured local run (dependency installation excluded, times not human
onboarding-time estimates):

| Case | Proposal (ms) | Setup through approved binding (ms) | Execution after setup (ms) | Direct independent SQL count | Result |
|---|---:|---:|---:|---:|---|
| Safe same-key retry | 123 | 702 | 1639 | 1 | Supported |
| Explicit seeded duplicate | 29 | 660 | 278 | 2 | Contradicted |
| Withheld SQLite collector | 30 | 542 | 1591 | 1 | Unresolved |

Total elapsed 5728 ms. All three cases observed two HTTP attempts under a
generated correlation identity. A separately opened read-only SQLite
connection counted durable rows for that identity; the deliberately seeded
foreign record remained and was excluded. The withheld case independently
has one physical row but correctly abstains without authorized readback.
The tests verify the persisted proposal matches the import response and
contains no approval. This is an independent SQL baseline, not a benchmark
against full conventional Playwright automation. Timing is representative of
one local execution, not a performance claim.
