# FEATURE MATRIX · release candidate `dc25bd9`

> **Builds 41–48 local review candidate:** see [integrated independent acceptance](docs/campaign-41-48/ACCEPTANCE.md). New review branch is not deployed; previous evidence is historical.

Classification: **verified** / partial / experimental / blocked / deferred / not implemented.

## Core product pipeline

| Capability | Status | Evidence |
|---|---|---|
| Repository connector (GitHub, safe archives, commit identity) | verified | `test/platform-repository-connector.test.ts`; real gzip tarballs |
| AST source discovery (TS family) + token scanner (Python/fallback) | verified | `test/platform-source-discovery.test.ts`, precision/recall suite |
| Guidance registry (real wording, review states, staleness) | verified | `test/campaign-guidance.test.ts`; workspace UI |
| Typed obligations (7 kinds, predicates, provenance) | verified | `test/campaign-investigation.test.ts` |
| Mapping review + staleness on source change | verified | `test/platform-source-intel.test.ts` |
| Execution bindings (consent, revision pinning) | verified | `test/campaign-investigation.test.ts` |
| Investigation engine (plan → execute → evaluate → finding) | verified | full lifecycle + mutant + cancellation + failure tests |
| atc-eval-5 (strict scoping, record identity, predicate semantics) | verified | evaluator + attribution + registry suites |
| Runner control plane + local runner | verified | `test/platform-execution.test.ts` incl. real runner binary E2E |
| Evidence collection (sqlite/http/otel/events/postgres registry) | verified | collector registry + storage tests |
| Evidence withdrawal → finding supersession | verified | `test/platform-execution.test.ts`, registry propagation test |
| Machine + human investigation reports | verified | report export tests |
| Release comparison (transitions, compatibility gating) | verified | `test/campaign-registry.test.ts`; UI section |
| Anonymous judge demo (stable contract) | verified | smoke 7/7; browser suite 31 pass |
| Guidance registry UI | verified | journey screenshots + API tests |

## Partially verified

| Capability | Gap |
|---|---|
| Real application investigation (Cooked) | repetition + contamination + mutant run against the real app; native-503/response-loss need an in-application fault schedule |
| Guidance registry staleness surfacing in UI | API verified; UI list computes staleness from obligations |
| Developer onboarding | demo driver is the documented path; independent-worker exercise not run |
| Hosted deployment | connector handoff prepared; live verification pending |

## Experimental / blocked / deferred

| Capability | Status |
|---|---|
| Containerized runner isolation | experimental/blocked in this environment; residual risk documented (`RUNNER_SECURITY.md` notes) |
| StudyPilot investigation | blocked (no authorized checkout resolvable) |
| Google Sign-In (hosted) | deferred (credentials present; `POSTGRES_URL` fallback now supported) |
| Release-comparison fault schedules | not implemented (requires in-application fault hooks) |
| Official competition report | deliberately not generated |


## Builds 34–40 superseding candidate status

See [detailed independent gate results](docs/campaign/BUILD34-40-ACCEPTANCE.md). This is the new local review branch, not a deployed claim.

| Capability | Current scope |
|---|---|
| Independent scoped evidence | Verified SQLite + approved sequential loopback HTTP, bounded; stdout telemetry; no full app attestation |
| Evaluator / runner | Original evaluator and authorized lifecycle regressions passed; historical verdicts are not current assurance |
| Release gate | Actual local immutable-ref safe, seeded mutant, withheld; hosted PR gate pending |
| Generic application validation | External synthetic 7/7 executed, StudyPilot local practice-save 3/3; conflict evaluator-level only; generic Cooked bootstrap unverified |
| Investigation planner | Eleven explicit scenario descriptors; only implemented approved capabilities selected; no claims for unimplemented faults |
| Product UI | Result focus, mobile, graph/role views, consent, onboarding and accessible controls tested locally |
| Enterprise readiness | Existing features preserved; host isolation/tenant/OAuth/Neon/PR/deployment gates open |
