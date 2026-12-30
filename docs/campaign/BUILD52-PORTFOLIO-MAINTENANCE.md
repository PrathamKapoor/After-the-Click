# Build 52 — actual application portfolio and paired maintenance

Owner-identity local stream from b7a5bcd3fca60d088c17e0f42f8d29029143dfca. All work uses disposable synthetic inputs, local processes and scoped independently read state. No production data, external model, remote mutation or hosted check.

## Preserved real integrations

- Cooked exact source 9016008fe72f8beda0ceb06d33056025e92b8fb4 re-cloned, materialized against pinned source inventory, installed in fresh isolated prefix with Node 24.21.0/npm 11.19.0 and lockfile/dependency receipt; all seven actual scenarios rerun. Authentic supported, dedupe mutant contradicted, withheld unresolved, native pre-write terminal supported, response-loss terminal supported, response-loss mutant contradicted, cancellation persisted job/investigation cancelled and published no evidence. Conventional independent same-scenario HTTP+SQL observations establish native pre-write and controlled loss boundaries; the generic terminal collector only independently certifies scoped ticket evidence. One target-side ticket still persisted after cancellation, not rollback. The initial replay on Build48 does not establish later cancellation reconciliation.
- StudyPilot exact source e72cb0df0724f1108d12ae4c3a289600a9422fa6 re-cloned: practice and memory workflows each supported, seeded mutant contradicted, withheld unresolved; 6/6. No additional course-import defect assumed.
- Commerce prior sealed oracle: unchanged 8/8, including actual conflicting projections; 2/2 decisive detection and 4/4 correct abstention, zero false reassurance. Physical recall 2/4 because two faults intentionally withhold authority.
- Existing unfamiliar Express onboarding: safe supported, seeded duplicate contradicted, withheld unresolved, 3/3. Existing actual auto proposal and explicit review path.

Reproduction commands in previous Build45 documentation plus:
```sh
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix fixtures/independent-reservation-express ci --ignore-scripts --no-audit --no-fund
node scripts/verify-onboard-express.mjs
```

## Additional independent target: asynchronous document processing

New independently authored synthetic Express document intake and distinct Node worker process. The API atomically persists one visible submission receipt and one background job, then returns HTTP 202 with the submission ID. The separate worker changes queued jobs to complete. A deliberately seeded mutation produces a second job on retry while **HTTP status, message and submission ID remain identical**. This differs from checkout duplicate-row tests: the downstream durable consequence is invisible even to a conventional ID-equality HTTP assertion.

Case inputs and SHA256 of expected verdicts/counts sealed before observation in local commit 21ac782. Expected file revealed after first actual generic run in 7cd12da. This was a developer-authored independent synthetic fixture, not private blind evaluation. Its five scenarios:

| Case | Generic verdict | Scoped physical jobs | Conventional HTTP identity equality |
|---|---|---:|---|
| async-201 safe | supported | 1 | true |
| async-202 seeded duplicate | contradicted | 2 | true |
| async-203 unrelated controls | supported | 1 | true |
| async-204 seeded duplicate with readback withheld | unresolved | 2 | true |
| async-205 conflicting projection | unresolved | 1 actual + conflicting identity in projection | true |

All independently queried scoped jobs completed in the separate actual worker. Generic collector verifies job identities/insertion count only, not completion or exactly-once external delivery; the independent SQL baseline separately observes completed status. The conflict is two actual mutually inconsistent identity sets from primary and seeded projection tables written by the same SQL transaction, not invented rows or general distributed-replication evidence. Unrelated controls include conventional pre-existing records under another owner or request key; generic readbacks additionally exclude conventional baseline records. No false reassurance in 5 executed cases, 1/1 decisive regression detected, 2/2 expected abstentions; physical duplicate recall 1/2 due deliberately withheld authority. Complete direct SQL independently detects both physical duplicates. In the first mutant run, direct Playwright+SQL took 116 ms (including waiting for worker completion), generic execution to result 225 ms, scripted auth/onboarding 239 ms, end-to-end 797 ms. No throughput or human effort superiority claim.

```sh
npm --prefix fixtures/independent-async-documents ci --ignore-scripts --no-audit --no-fund
node scripts/validate-async-documents.mjs /tmp/async.json
node --test test/build52-independent-async.test.mjs
```

## Paired maintenance: actual executed modifications

Each run copies actual target source into separate disposable workspace and actually applies one controlled revision (not an estimate of hypothetical code changes), starts the server and independent worker, executes HTTP+SQL verification. Each strategy uses equivalent reviewed requirement, same program version, same synthetic payload, separate fresh device/correlation and same authoritative database count. A conventional configuration artifact is written and its in-memory values drive the benchmark; B reviews and binds explicit configuration; C accepts exact matching values from actual static proposal only, manually resolves ambiguity, runs actual impact analyzer on source snapshots and verifies the selected queue obligation through the actual generic pipeline. C cannot auto-assume the queue table is the visible submission table.

Three independent actual modifications plus unchanged baseline:
- schema rename job_queue → work_items in server and worker (2 target files);
- changed wording to "Document accepted. Retrying the same request does not add another processing job." (1 target file);
- moved route /documents/submit → /documents/process (1 target file).

All 12 strategy/revision runs supported the reviewed one-job requirement. Direct SQL/HTTP assertions explicitly adapted table/path/wording; generic API bindings re-import exact changed source, re-review and collect from updated scope. Static proposal accepts endpoint, database filename and method (3 of 9 compared semantic fields); other 6 plus separately listed runtime facts remain manual. B manually configures all nine; both B and C require two explicit approval actions. These counts are automated configuration inventories, not a human typing study. All three edited artifacts selected the reviewed obligation in actual D analyzer, which conservatively fell back to full mode; no omissions or claimed execution reduction. Only one reviewed obligation supplied, so no precision claim for unrelated obligation selection. Actual impact computation and fallback details retained in raw output, as are reference/candidate proposal and discovery deltas. Wording discovery misses the changed wording in this fixture; review explicitly supplies it rather than claiming complete automatic understanding.

Measured milliseconds from one machine-run (descriptive, no repeats/CI/error bars):

| Change | A baseline verification | B onboarding / generic execution | C onboarding / generic execution | C actual impact computation |
|---|---:|---:|---:|---:|
| unchanged | 73 | 685 / 245 | 214 / 228 | n/a |
| schema rename | 82 | 273 / 225 | 636 / 231 | 382 |
| wording | 62 | 286 / 291 | 263 / 546 | 22 |
| route move | 94 | 239 / 356 | 726 / 331 | 24 |

Actual recorded machine timings include normal warm/cold variability; B/C also perform the separate equivalent baseline within their target to verify parity. B/C onboarding includes auth, import and review, so not measured human authoring. A is faster on raw verifier invocation in these trials. B/C add orchestration, reviewed provenance/approval and impact report, not demonstrated economic benefit. Source-copy/patch and configuration serialization times, target changed file count, manually configured fields, explicit approval count, exact reports and evidence are separately retained. No human participants, independently measured human effort, productivity superiority or statistically valid time-savings claim.

```sh
node scripts/validate-async-documents.mjs /tmp/maintenance.json maintenance
```

Default resolves the integrated local impact analyzer; development run directly imported the explicitly supplied D worktree implementation before merge and recorded its exact source SHA per run. No remote access, no hypothetical timing substituted. Remaining gates: actual owner/team human study, complete assisted discovery of ambiguous durable tables, change-selection corpus with multiple independent obligations, and repeated randomized measurements. No claim these results constitute 100% real generalization or production readiness.

## Integrated rechecks and actual post-cancellation reconciliation

Separate immutable mid-integration checkout 3b1e668be67d48a17e04920a7d7094795a28a7e4 (root 1378033 plus E commits) re-ran actual portfolio: asynchronous regression 5/5 (Node test 1/1), maintenance 12/12, commerce 8/8, StudyPilot 6/6, Express 3/3, and Cooked seven scenarios, all exit 0. Integrated impact analyzer selected the queue obligation 3/3 with full fallback and no omissions. These are exact mid-integration runs, not a claim about unrelated subsequent changes or final frozen artifact.

Further integrated checkout a9317864cc6879dba54eadf1406c58fb0d5811a7 included the separately consented cancellation-reconciliation API and operator CLI. First attempt failed before target launch because reused base dependencies lacked newly pinned pg. Clean npm ci of exact integrated lockfile resolved this; failure log retained. The actual pinned Cooked native-control run was cancelled while leased, original job/investigation stayed cancelled, no completion evidence published. Owner receipt initially showed durable effect unknown. Explicit owner consent bound the previously assigned collector and original runner; a separate read-only actual CLI with exact operator-approved disposable SQLite path observed one real ticket. Independent SQL matched the receipt's record ID. Durable target effect now observed, execution stopped and cleanup remain unknown in the receipt, compensation unavailable, rollbackGuaranteed false. Original cancelled state/evidence remained unchanged; only afterward did the local fixture cleanup complete. Receipt digest e721cdfb049108bee4e5f8c663e0a3042997457cab79e117a3fdf619152cab59. This accurately exposes post-cancel persistence, not rollback, compensation or instant interruption. New optional rerun:

```sh
node scripts/validate-cooked-platform.mjs /path/to/prepared /tmp/cooked-reconciliation.json cancel-reconcile
```

Requires exact Node 24.21.0, exact prepared Cooked source, integrated lockfile including PostgreSQL driver, and reconciliation APIs. No live production action.
