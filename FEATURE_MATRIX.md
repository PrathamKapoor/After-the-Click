# FEATURE MATRIX · Build 64 baseline / Build 65 candidate

> **Status note:** This file preserves historical Build 33 (`dc25bd9`) and Build 34–48 summaries below while adding the current Build 64 frozen local baseline (`079c69b4e0585fb6db7012360fd330079c25e027`). Build 65 re-verification is pending final integration. Neither `aftertheclick.vercel.app` nor `aftertheclick-next.vercel.app` has been altered.

Classification: **verified (Build 64 local)** / **partial** / **recorded** / **blocked** / **pending**.

## Build 64 local baseline (historical pending Build 65 re-verification)

| Capability | Status | Evidence / scope |
| --- | --- | --- |
| Repository connector, AST source discovery & staleness | verified (Build 64 local) | Cross-file AST imports/aliases, 9/9 assisted fields on 4 supported variants; stale reapproval returns `409` |
| Guidance registry & typed obligations | verified (Build 64 local) | Review states, staleness, 7 typed predicates |
| Durable adaptive investigation & lease fencing | verified (Build 64 local) | Process-kill barriers, cancel/expiry fences, terminal state retention |
| Failure experiment controls (2 boundaries × 7 schedules) | verified (Build 64 local) | **42/42** portable controls (14 supported, 14 contradicted, 14 unresolved) |
| Anonymous Workshop judge demo | verified (Build 64 local) | Live fresh disposable SQLite ledgers; ordinary Playwright suite **31/37** (6 skipped opt-ins) |
| Cooked browser casebook (₹699 / ₹1,398 simulated) | **recorded** | Pinned local recording (`e57aa2fe…6ed29`); no hosted live call, no real payments |
| Cooked native loopback kiosk | verified (local opt-in) | Pinned `Cooked@9016008`; 2-guest session capture; requires authorized prepared checkout |
| StudyPilot local practice & memory portfolio | verified (Build 64 local) | **6/6** expected in pinned portfolio (supersedes Build 33 "blocked" note for local scope) |
| Independent sealed synthetic evaluation | verified (Build 64 local) | **100/100** expected across 10 authored synthetic families (30/50 physical fault recall, 30/30 sufficient evidence, 0 false reassurance, 30 abstentions) |
| Paired developer benchmark & selection | measured (Build 64 local) | 54 trials / 18 pairs: conventional Playwright + SQL **faster** (726.43 ms vs 1,842.18 / 1,899.33 ms median wall); 9 pairs saved **0** executions |
| Native disposable PostgreSQL 17.12 | verified (Build 64 local) | **15/15** controls (migrations, crash/rollback/reconnect, scoping, cleanup) |
| Private packed developer CLI & release gate | verified (Build 64 local) | Offline tarball, exits `0`/`10`/`11`, policy-bound artifact verification |
| Ordinary Node test suite | verified (Build 64 local) | **418 passed, 0 failed, 8 skipped (426)** |
| Containerized runner isolation | **blocked** | Exit `2` — no Docker/Podman runtime; no silent trusted-host downgrade |
| Native Windows x64 / ARM64 execution | **pending** | Scripts prepared; full native hardware qualification not yet recorded |
| Hosted Vercel Build 65 preview / Neon / Google OAuth / Actions | **pending** | Separate gated steps; existing sites remain untouched |

## Historical Build 41–48 & Build 34–40 context

- **Builds 41–48:** see [integrated independent acceptance](docs/campaign-41-48/ACCEPTANCE.md).
- **Builds 34–40:** see [detailed independent gate results](docs/campaign/BUILD34-40-ACCEPTANCE.md).

## Historical Build 33 (`dc25bd9`) baseline

| Capability | Status (Build 33) | Historical evidence |
| --- | --- | --- |
| Repository connector (GitHub, safe archives, commit identity) | verified | `test/platform-repository-connector.test.ts` |
| AST source discovery + token scanner | verified | `test/platform-source-discovery.test.ts` |
| Guidance registry & typed obligations | verified | `test/campaign-guidance.test.ts`, `test/campaign-investigation.test.ts` |
| Investigation engine & `atc-eval-5` | verified | evaluator + attribution + registry suites |
| Runner control plane & evidence withdrawal | verified | `test/platform-execution.test.ts` |
| Release comparison & reports | verified | `test/campaign-registry.test.ts` |
| Anonymous judge demo | verified | smoke 7/7; browser suite 31 pass |
| StudyPilot investigation | blocked (superseded in Build 60/64 local scope) | no authorized checkout resolvable in Build 33 |
| Google Sign-In (hosted) | deferred | credentials present; `POSTGRES_URL` fallback supported |
| Official competition report | deliberately not generated | — |
