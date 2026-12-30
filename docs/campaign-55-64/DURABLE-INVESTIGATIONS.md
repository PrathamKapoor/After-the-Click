# Build 56: resume uncertainty without resending the action

**When the reply is lost, read what happened. Don't silently send twice.** There are two distinct paths:

- **Signed-in project investigation**: `POST /api/workspace/projects/:project/investigation-runs/:id/advance` on the workspace's authenticated operator server. The coordinator checks project membership and the exact reviewed application binding. Its spend, queue publication, evaluation and finding transitions are transactional; there is no external action inside the coordinator transaction. An actual runner leases the committed job separately. Two simultaneous calls cannot create a second job or publish a second finding. Polling a pending job is free. Expired or cancelled attempts cannot post results or renew themselves. An incomplete read now stops unresolved rather than silently rerunning target code. The existing workspace report and read-only detail include the durable decision/phase, reason, dispatches, steps, deadline and evidence references. No schema migration required. An old pre-56 partially executing checkpoint is not proof that a job never ran: inspect the job ledger, wait for the deadline, or cancel it; do not repair by clearing the claim.
- **Local adaptive operator CLI**: a separate, reproducible, bounded real-SQLite reference adapter. It is not deployed, credentialed, wired to an arbitrary application directory, or the anonymous Workshop. It actually dispatches two synthetic submissions as separate database transactions and independently reads scoped physical records. It can select an authorized read, bounded wait, explicit source review, terminal stop, or a separately approved fresh isolated run. The Build 51 in-memory general capability-ranking library remains available; this durable local reference adapter is not a claim of generic persisted orchestration across every Build 51 capability.

## First session

Run from the repository root with Node 24 and locked dependencies. Use **fresh** directory names. Every state directory contains synthetic data only and should be kept private. Commands and paths work with PowerShell or a POSIX shell.

~~~text
node scripts/atc-adaptive.mjs init adaptive-a --fixture healthy --approve-local-synthetic --max-reads 4 --max-ms 30000
node scripts/atc-adaptive.mjs run adaptive-a --json
node scripts/atc-adaptive.mjs status adaptive-a --json
node scripts/atc-adaptive.mjs init adaptive-b --fixture duplicate --approve-local-synthetic
node scripts/atc-adaptive.mjs run adaptive-b --json
node scripts/atc-adaptive.mjs rerun adaptive-b --new adaptive-b2 --approve-local-synthetic
node scripts/atc-adaptive.mjs run adaptive-b2 --json
~~~

`init` and `rerun` exit 0 on successfully creating a **plan**, not a finding. `run`, `resume`, `status`, `cancel`, `worker` and `approve-source` exit 0 only for a currently verifiable supported result, 10 for a contradiction, 11 for unresolved/pending/cancelled, 2 for invalid invocation/state. `resume` takes at most one logical transition. `run` drives the same transitions for at most five seconds per invocation. Deadline, attempts, spent collector rounds and leases are persisted across processes. `status` is read-only: it never consumes a round and never reissues an action. If a deadline has passed, `resume` records the exhausted state; status is a snapshot, not a background scheduler.

Other cases:

- **withheld**: `run` stops for approval. The accumulated row is **not** read. `node scripts/atc-adaptive.mjs approve-source adaptive-c --source primary --approve-local-synthetic` authorizes only the original bounded source for that exact run, key, plan and revision. A subsequent `run` can collect. The deadline and remaining allowance do not reset.
- **conflict**: both reviewed SQLite tables are actually read; the mirror has its own intentionally defective deduplication behavior. Two full disagreeing projections give unresolved, not the favorable projection.
- **delayed**: advance once to submit and once to observe a pending worker. Run `node scripts/atc-adaptive.mjs worker adaptive-d --approve-local-synthetic` to drain that isolated queue, then resume. Another `run` does not dispatch a missing worker or release a missing queue item by fiat.
- **cancel**: `node scripts/atc-adaptive.mjs cancel adaptive-d` fences future planner work and late receipt publication. Already committed target records survive. Do not interpret cancellation as rollback or cleanup.

**Budget units:** one dispatch is one authorized retry pair (two physical submissions maximum); each collection round is one independent read-only SQLite snapshot containing the boundary, attempt identities and at most two reviewed source queries. A pre-reserved write or collection round is not refunded after worker loss. Reader waits do not consume another write. On a torn dispatch, continuous absence of the terminal marker never authorizes resending the action. Exclusive claim token and monotonic epoch prevent two simultaneous worker publications. A target writer first obtains its actual SQLite write lock, then holds the planner fence across physical commit. This ordering prevents a queued writer from committing after an acknowledged cancellation or after acquiring the target lock outside its lease; a cancellation racing an already-committing transaction does not promise rollback. Local budget, source and lineage approval digests are integrity checks, not external cryptographic attestation. No reliance on stdout or a model response. No cross-run combination of counts.

## Real approved workspace targets after a lost acknowledgement

If the generic job control plane expires a lease and the investigation ends **unresolved**, the owner/editor may separately authorize a bounded independent read for the *original* run. This is a recovery receipt, not the original experiment verdict. It requires a single original queue receipt, unchanged approved manifest digest, exact project/job/runner/correlation, an originally declared persistent physical collector, an unexpired explicit new approval, and the original runner's operator-approved pathname or local PostgreSQL reader. A runner-authored failure message containing the words "lease expired" cannot authorize this action. An ordinary failed or active investigation remains ineligible.

The existing authenticated endpoints are preserved: GET `/api/workspace/projects/:project/investigation-runs/:id/cancellation-receipt` is the legacy read path and reports `status: lease-expired, cancelRequested: false` for this distinct case. It does not assert cancellation. POST `.../:id/reconciliation` accepts `{"consent":true,"collectorId":"<listed ID>"}` after explicit operator review; the original local runner can then run `node scripts/reconcile-cancelled.mjs <approved-id>` using its scoped local credentials. No implicit reader, write, compensation or cleanup. The regression runs the actual booking HTTP application, loses its completion acknowledgement, expires the lease and independently reads one scoped persisted booking. There are still **zero** ordinary completion receipts, no finding, one job and the same unresolved investigation. SQLite was executed for this new path; no claim of a fresh post-expiration live PostgreSQL or hosted run.

## Independent reproduction

~~~text
node --test --test-concurrency=1 test/build56-durable-adaptive.test.mjs test/build56-workspace-recovery.test.mjs test/cancellation-reconciliation.test.mjs
node --test --test-concurrency=2 test/build54-receipt-integrity.test.ts test/campaign-investigation.test.ts
~~~

The tests create new private temporary directories, a separate control database (`plan.sqlite`) and a synthetic application database (`target.sqlite`). They stop real child processes, via IPC barriers, before dispatch, after physical commit/before acknowledgement, during collection and after verdict publication. Fresh CLI processes reopen both DB files. A non-killed former worker is also released **after** a competing lease holder publishes, and after cancellation. The oracle separately counts actual target attempts and rows and checks that only one publication reached the ledger. Tests also deny a changed/rehashed receipt, deletion, withdrawal, an unapproved additional source and a nested reset. The generic API regression interrupts a real transaction using a disposable SQLite abort trigger, reopens the database, and recovers via the signed-in route. Its late-packet test moves a synthetic stored heartbeat past the actual two-minute policy instead of waiting two wall-clock minutes.

## Boundaries

The local adapter is single-host, trusted-local, single-run per directory. Do not place live state in a shared database folder, synchronize open SQLite files between devices, or allow untrusted users/symlink manipulation in its directory. Finished reports establish what was observed in their scoped snapshot; they are not ongoing surveillance of the target. Status revalidates stored receipt bytes against the originally stored digest and scope, not current target contents. Source changes, including switching from a source checkout to a differently compiled package, require a fresh review/run. Since approvals, anchor and evidence reside on the same trusted machine, adversarial replacement of **all** local state is outside the trust boundary. Abrupt power loss is subject to filesystem/database durability; process-exit recovery is what was executed. No general hostile sandbox, distributed/hosted worker or native Windows execution is implied.
