# After the Click — Builds 34–40 campaign
30 December 2026 • Development candidate, not a deployed release

## Goal and scope

Pratham asked to keep dashboards, agent capabilities, synthetic domains, animations and enterprise functionality, and to implement the attached Builds 34–40 engineering campaign using multiple parallel streams. This package preserves those existing capabilities. No remote repository, branch, PR, application account, production database or deployment was modified. All experiment resources were local/isolated and synthetic; the previous stable competition alias remains unchanged.

Starting revision: `d56a3462f5cf34005ee7318d14b948016a5907a6` on `product/next`. Six separate implementation streams and an integration pass produced a committed review branch. The exact final SHA and verification results follow below.

## What changed and why

| Build | Implemented | Gate/remaining |
|---|---|---|
| 34 Evidence correctness | Runner-owned read-only SQLite collector with reviewed scope, independent identities and driver hash; stdout demoted to telemetry; current evaluator atc-eval-6; strict nested comparison, scoped pairs, malformed/conflicting/identity-invalid evidence handling; exports actual evaluator and readable timeline. | Original 11 evaluator probes pass without changing assertions; 360 legacy oracle cases pass; original fabricated-output driver now abstains. Real arbitrary-code isolation and full target application attestation remain open. |
| 35 Permissions and lifecycle | Approved exact manifest binding for raw jobs; fenced lease identity, heartbeat status, fail-closed stale lease; immutable terminal completion; viewer cancellation denied; source import write roles; immutable commit download and resource bounds; remove shared ambient token from public connector; old evaluator verdicts remain history. | Original older security probes are archived and rerun, but two cannot complete old setup because the required binding/lease protocol changed. Correctly authorized equivalent regression tests exercise the intended invariants and pass. No hosted security/tenant certification. |
| 36 Investigation | Runner-owned exact approved two-sequential-request loopback HTTP mode, bounded sizes/time, no redirects, records response identity separately from durability. SQLite readback independent from response. Budgeted exact-scope experiment planner distinguishes eleven scenarios, only enabled actual sequential repetition with evidence capability. Registry refuses unequal/missing fault schedule and collector context. | Actual safe and duplicate local direct controls observed and checked; richer fault schedules still require target-specific approved capability and independent observation. Planner recommendations are not proof of execution; no model-generated verdict or new live provider invocation. |
| 37 GitHub CI | Read-only PR/reusable Actions workflow, base-owned reviewed policy, exact immutable ref comparison, real fixture runs then portable CLI, contradiction/unresolved configurable gate exits, summary and evidence artifact. | Local commits exercise safe 0, duplicate 10, withheld 11, warnings 0. Hosted GitHub PR/branch protection not executed, baseline must first contain trusted gate. This is not a hostile PR-code sandbox. |
| 38 Validation | Independently authored Python relational SQLite commerce target, sealed expected-result digest, actual Playwright request + independent SQL baselines. Separate actual StudyPilot local Python practice save integration, safe implicit rowid support. | Generic seven executable blinded cases exact 7/7, eighth conflict separately passed evaluator-level actual SQL observations (no full multi-collector run). StudyPilot baseline/mutant/withheld 3/3. Generic Cooked local API run blocked by repeated bootstrap timeout despite Next readiness; prior legacy Cooked integration remains distinct. Browser localStorage StudyPilot progress is not validated. |
| 39 UX and onboarding | Fix CTA result focus/scroll, mobile clipping/stacked proof, keep animation/identity, result-first presentation, interactive trace/evidence nodes, role lenses, readable export, prior result/consent invalidation, explicit draft mapping confirmation. Six-step signed-in onboarding reviews exact script hash, SQLite fields, scope/endpoints/budget and optional explicit loopback HTTP. | Actual local browser checks at 320/390/768/1440/1920, signed-out and authorized synthetic account; public aliases unchanged. Hosted OAuth unavailable/unverified. |
| 40 Acceptance and release | Consolidated branch, frozen test gates, audit replay wrapper, reproducible evidence and reviewable Git bundle. | Local tests reported below; hosted PR, OAuth/database, production preview exact revision, deployment and promotion not done. Do not deploy before owner authorization and separate acceptance. |

## Precise validation interpretation

- The original 11 evaluator probes and 360 legacy count enumeration cases are separate. The security probes use revised *setup protocol* only where necessary, preserving exact archived originals and the original secure expectations. Retrying a job cannot overwrite the successful terminal record; raw unapproved jobs rejected; stale lease fails closed rather than replaying ambiguous work; viewer mutation denied; snapshot archive fetched by resolved SHA. Passing synthetic cases is not a general security certification.
- The fabricated process stdout was not independently observed from a database and now results in unresolved. The new runner-owned SQLite query proves scoped counts in the approved local database, not the truth of arbitrary target code or full app source. Driver hash is not complete-repository attestation. Direct HTTP observes actual response identifiers but cannot claim delivery or persistence from HTTP alone. Do not let target code share privileged runner/collector resources in production; OS/container isolation is still a gate.
- The independent external fixture's pre-run expected digest is `389e6b9e6fa0d18030fb2d0ffc4c5b39702001d72eae78ed15bf4cd818d9675d`. Seven complete workflow verdicts: two safe supported, two visible regressions contradicted, three expected abstentions, zero false reassurance. Four physical regressions exist; two are purposely unobservable to the engine (50% physical recall; 100% recall for the two evidence-available positives). Eighth conflicting full observation was tested at the evaluator boundary only. HTTP status-only missed four physical duplicates; response-ID comparisons caught four **on this particular fixture**, and scoped SQL is an equally valid count oracle. The product adds source and obligation binding, experiment/approval workflow, uncertainty and release reporting, not a universal speed or accuracy win.
- StudyPilot pinned `e72cb0df0724f1108d12ae4c3a289600a9422fa6` practice-save flow: unchanged 200 then 409 with 1 scoped row (supported durable-count); isolated seeded uniqueness removal 200 then 200 and 2 rows (contradicted); independent readback withheld (unresolved). Separate response telemetry is not ATC's durable source. No claim of equivalent response on retry, live hosted course progress, actual learners, or deployment.
- All demo examples are synthetic or real public application source executed on disposable data, deliberately mutated copies only. Cooked generic bootstrap timed out; do not substitute legacy harness success for generic success.

## How to integrate safely

No GitHub credentials are required to inspect or apply this package. The bundled branch is committed on top of the public starting revision; the standalone patch is provided too. From the user's own Git checkout:

```sh
# First confirm working tree is clean, or preserve your work separately.
git status
git bundle verify /path/to/After-the-Click-builds-34-40.bundle
git fetch /path/to/After-the-Click-builds-34-40.bundle campaign/builds-34-40:refs/heads/campaign/builds-34-40
git switch campaign/builds-34-40
git log --oneline -10
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
npm run build:judge
```

Alternatively clone the Git bundle into a new directory to inspect the exact tree. Do not overwrite an existing branch or force-push. If upstream advanced since d56a346, review/rebase and independently rerun before any push. Do not merge to main or deploy stable; submit to a separate protected preview branch only when authorized. The separate developer deployment presently served main in the previous audit, not this candidate; no fresh deployment is claimed.

## Hackathon demo and practical next steps

1. Anonymous public-style Workshop comparison: two successful responses, hidden confirmation job; result visible in one click. No email delivery claim.
2. Withhold readback → unresolved, not a reassuring green result. Show result graph and Markdown/JSON evidence.
3. Show independently collected local commerce and actual StudyPilot controls, including a seeded regression and separate count oracle; state the Cooked generic limitation honestly.
4. Show actual local CI check summary and artifact, then later run a real authorized pull request against a trusted base with the gate installed.
5. Present broader roadmap without cutting features: dashboards/role-specific views, further synthetic domains, motion/animation polish, optional AI hypotheses and plan suggestions under explicit permissions, shared team obligations, private runner/SSO/retention/custom collectors. None are evidence authorities by themselves. Complete generic Cooked, multi-collector conflict and controlled faults before expanding claims.

The no-code-cut approach is compatible with a focused judge story. Ready for local review/demo of bounded flows, **not production certification**, no guaranteed judging score. A real authorized PR run and separate preview deployment/identity check are the next presentation gates.


## Frozen code verification

Exact tested code revision: `57b4fa31c43dd25e195385f111103d696cc02703`. 35 integration commits, 69 changed files before the final documentation/replay-tool-only handoff. Linux x86_64 Node 24.24.0; locked root and frontend dependencies freshly installed. Playwright uses fallback Chromium 143.0.7499.0 because the exact documented bundle's CDN was unavailable during the earlier audit.

- Full Node suite: **317 tests; 310 passed, 0 failed, 7 skipped** (73.06s Node reporter).
- Full Playwright engineer suite: **37 tests; 31 passed, 0 failed, 6 opt-in skipped**.
- Five-width Build 39 independent UI acceptance: pass, including signed-in/signed-out headers, actual result, focus, evidence graph/export, stale state, explicit mapping and collector/consent API submissions (50.75s).
- Typecheck, lint and judge build: pass. Root build initially coincided with replay's temporary archived original security test copies; these have old API signatures and untyped variables. Once replay removed them, the unchanged root build passed. The final replay tooling places original probes outside the build tree; no test result is reclassified as a production defect.
- Unchanged archived evaluator: 11/11, legacy 360/360. Original fabricated-collector driver: unresolved; no supported verdict. Unchanged old security suite exits nonzero for two obsolete setup assumptions; runnable authorized regression suite passes, including replay/lease fencing, role, raw queue and source archive checks.
- Latest integrated direct HTTP safe and duplicate, independently checked count 1 and 2: both pass assertions.
- Latest integrated sealed external verdicts 7/7 executable, 1 not executed at generic integration layer; separate conflict regression passes in Node suite. Actual StudyPilot three scenarios pass.
- Earlier build (before final atomic investigation CAS fix) also passed full Node (309), full browser (31), wrapper and landing, with no ordinary product failures. No aggregation of overlapping runs.

Seven Node and six browser default opt-ins include historical Cooked source/retained data, capture and additional live modes. The audit previously exercised actual legacy Cooked in isolation; this campaign's generic Cooked integration did not produce a valid run. Hosted Google OAuth, live Neon and hosted PR release-gate runs remain unverified. A clean local replay is not production certification.

Frozen code wrapper preview and landing polish also passed (fresh actual HTTP results, stale/focus/keyboard, 320px geometry, reduced/normal motion and sampled automated accessibility). The final delivery commit updates documentation and the replay wrapper only, preserving the tested product code. Full test log includes the transient concurrent-tooling build issue and successful retry.
