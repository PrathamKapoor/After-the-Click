# Build 51 — scoped adaptive investigations and executable downstream controls

## Implementation scope

This increment preserves the prior six generic direct HTTP modes and their existing runner bindings. The five additional modes are real **application-specific, synthetic trusted-local** capabilities supplied by the separate reviewed Python asynchronous-order fixture. They are not generic direct-HTTP injection capabilities for arbitrary imported applications; no hosted, production, container isolation, or hostile-target claim. The generic workspace registry still advertises its existing supported direct modes.

The fixture adapter binds explicit supported scenario, exact source SHA-256, operation, effect, seed/withhold choice, physical limits and approval digest. A changed configuration, forbidden capability, unsupported mode or insufficient minimum budget stops before launch. This is a trusted operator-side contract, not a security boundary against a caller able to forge approval objects. The actual target runs only in fresh synthetic disposable storage and receives no platform credentials. Its stdout readiness markers merely schedule independently owned observations; no child output establishes a durable effect. On error or timeout, cleanup is attempted, failures and actual physical cost are retained, and absent data does not imply zero. Linux only was exercised; subprocess semantics for Windows and complete descendant isolation are not established.

| App-specific mode | Actual mechanism / independent boundary |
|---|---|
| Delayed processing | Submit, independently see durable pending job and no delivery, wait controlled interval, independently see pending still present, then execute worker and verify complete terminal job/delivery IDs. |
| Partial downstream failure | Target worker exits injected failure code 75; separately read persisted order, pending job, recorded failed attempt and no delivery; retry worker, verify terminal state. |
| Worker restart | Worker commits delivery while leaving acknowledgment pending; independently read checkpoint, kill actual worker PID, verify process exit and preserved checkpoint, execute fresh worker, read terminal identities. |
| Repeated webhook | Actual local HTTP server, two identical event payloads and observed HTTP 200 statuses; independent read after first and second deliveries; no claim of transaction-level overlap. |
| Database rollback | Target opens writer transaction and inserts; host probes SQLite writer lock without committing data, separate read shows no visible row, releases explicit rollback barrier, observes process exit and empty durable set, retries and reads terminal orders. This is controlled rollback fixture evidence, not production database behavior. |

For every mode the safe target yields one independent scoped identity; seeded target deliberately creates two; withheld final readback leaves the evaluator unresolved. These are distinct experiments in a synthetic fixture, with app-specific failure mechanisms explicitly labeled. Scope and correlation remain fixed for each interaction while each experiment starts a fresh directory and unique key. The fixture does not use real customer data or external calls.

## Adaptive controller

`runAdaptiveInvestigation` in `src/platform/adaptive-investigation.ts` consumes a reviewed obligation, exact capabilities, required scenario coverage, fresh independently obtained assessment evidence, per-experiment and cumulative physical limits, and a trusted executor callback. It reuses the prior deterministic `recommendExperiment`, rejecting malformed, foreign, stale, tampered, withdrawn or unapproved evidence. It recomputes deterministic obligation results via the existing evaluator; no model or inferred hypothesis can create the final verdict. It checks collector ID, payload hash, freshness, effect, operation, execution scope, correlation, current approval and revision. Its caller must supply an authenticated evidence source; the module is not a new unauthenticated endpoint.

Each decision records the recommendation, exclusions, estimated cost, measured interactions/launches/reads/wall time, remaining budget, evidence references, acquired information and count alternatives. Hypotheses are limited to observable count alternatives (zero/one/multiple/incomplete). Distinct causal explanations cannot be resolved by counts alone. Evidence is never merged across fresh correlations. A scoped contradiction stops immediately unless explicitly doing exhaustive control, all required scenario support is necessary for a supported decision, and missing/disputed observations trigger eligible follow-up without borrowing unrelated evidence. An unknown measured execution cost stops further spending. Existing fresh admissible evidence may resolve a case without an additional experiment. A pending capability produces an approval-required stop, not execution.

The controller is a local reusable execution interface, exercised via the real synthetic adapter in the comparison script. It is not yet wired into every persisted workspace investigation API or UI; that remains an integration limitation. The existing persistent workflow and six prior direct modes are preserved.

## Reproduce and measured acceptance

```sh
node --test test/build36-experiment-planner.test.ts test/build51-adaptive.test.ts test/build51-downstream.test.mjs
node scripts/verify-downstream-experiments.mjs /tmp/downstream-result.json
node scripts/compare-adaptive-investigation.mjs /tmp/strategy-result.json
npm run typecheck
```

Python 3 and Node 24 are required. All scripts use local synthetic disposable workloads. The initial concurrent-load worker restart test failed because repeated polling exhausted the approved collector read cap before readiness. It was corrected by using the target readiness marker only for scheduling a single independent boundary read; no sleep-based assertion relaxation or increased budget. That failed test remains recorded. The corrected focused suite passed 18/18 (including existing six planner tests). All 15 actual mode/control outcomes matched.

The prepared-fault strategy comparison is one real run for each condition, no timing superiority claim:

| Synthetic workload | Strategy | Executed experiments | Physical interactions | Launches | Independent reads | Verdict |
|---|---|---:|---:|---:|---:|---|
| Seeded webhook retry regression | Adaptive | 1 | 2 | 1 | 2 | contradicted |
| Seeded webhook retry regression | Fixed | 4 | 10 | 9 | 12 | contradicted |
| Seeded webhook retry regression | Exhaustive | 4 | 10 | 9 | 12 | contradicted |
| Seeded webhook retry regression | Low-cost-first | 1 | 2 | 1 | 2 | contradicted |
| Positive with one withheld check | Adaptive | 5 | 12 | 11 | 15 | supported |
| Positive with one withheld check | Fixed | 5 | 12 | 11 | 15 | supported |
| Positive with one withheld check | Exhaustive | 5 | 12 | 11 | 15 | supported |
| Positive with one withheld check | Low-cost-first | 5 | 12 | 11 | 15 | supported |

Adaptive and low-cost both choose the informative/cheap webhook first on this seeded workload. The positive workload needs all required checks; follow-up recovers missing terminal readback. These are actual measured operation counts on prepared scenarios, not a blinded benchmark or general superiority result. Real elapsed durations and full decisions/receipts are in the generated evidence JSON. 
