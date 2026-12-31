# KNOWN LIMITATIONS · Build 64 baseline / Build 65 candidate

> **Status note:** This file previously described the historical Build 33 release candidate (`dc25bd9`). It is updated to reflect the Build 64 frozen local baseline (`079c69b4e0585fb6db7012360fd330079c25e027`) and open Build 65 gates. Existing hosted sites (`aftertheclick.vercel.app`, `aftertheclick-next.vercel.app`) remain intact and unchanged.

## Execution isolation & container runtime

- The local runner executes manifest `argv` with an environment allowlist (runner credentials and host secrets excluded), disposable work directories, per-step and total timeouts, buffer caps, process-tree kill on timeout, and cleanup.
- It does **not** run inside an OS container when no container runtime is present. In the Build 64 Linux environment, the container qualification check exited `2` (blocked — no Docker/Podman runtime) and refused to silently downgrade to a trusted host process.
- The hosted judge never executes imported repositories. Local runner execution requires explicit consent and an approved revision-pinned binding.

## Cooked & external application scope

- The browser **Cooked** panel replays a **recorded** casebook (`e57aa2fe…6ed29`). It does not call Cooked live from a hosted serverless function.
- **₹699** and **₹1,398** are **simulated** local debit ledger entries driven by observed test tickets, never real payments or bank charges.
- Native Cooked live execution (`scripts/serve-local-cooked.mjs`) requires an authorized prepared checkout of `Cooked@9016008fe72f8beda0ceb06d33056025e92b8fb4` on loopback. Controlled post-commit response loss and seeded duplicate variants require in-application fault hooks on an isolated copy.
- **StudyPilot** (historical note: blocked in Build 33) was subsequently exercised locally in Build 60/64 (practice + memory: 6/6 expected). It is still not a hosted integration or general production claim.

## Claim status: local / recorded / hosted / unverified / unsupported

Each public claim carries a status (see scripts/claims.json):
- **local:** executed on this host in this campaign (e.g. certificate/print lab, portable matrix, qualification primary).
- **recorded:** replayed from pinned local evidence, not re-executed live (Cooked casebook, Library replay).
- **hosted:** runs on a public deployment (the standalone judge); revision read from /api/version at runtime.
- **unverified:** prepared but not yet executed on final candidate (qualification holdout, cross-baseline comparison).
- **unsupported:** explicitly not claimed (real payment/email delivery, hosted OAuth/Neon, ARM64 native hardware, Docker isolation without a Linux host).

No generic green badge is used for claims with materially different scopes; historic Windows 443/457 and audit Linux 449/457 outcomes are baseline-only, not fresh results. Browser 31/37 and the six opt-ins are tracked separately.

## Benchmark & evidence limitations

- **No universal accuracy, speedup, or savings claim:** Build 64 sealed independent evaluation covered 10 **authored synthetic** target families (100/100 expected outcomes, 30/50 physical fault recall, 30/30 sufficient-evidence recall, 0/50 false reassurance, 30 abstentions, 70/100 coverage). These are not 10 independently sourced commercial applications.
- **Conventional baseline was faster:** on the Build 64 paired benchmark (54 trials, 18 valid pairs, shared cloud hardware), conventional Playwright + scoped SQL had median wall time **726.43 ms** vs **1,842.18 ms** (reviewed) and **1,899.33 ms** (assisted). No causal human productivity claim is made.
- **Experiment selection savings:** across 9 immutable selection pairs in Build 64, conservative selection kept all **18/18** actions (**0 executions saved**).
- Build 64 metrics are historical baseline measurements pending Build 65 re-verification on the final frozen candidate.

## Hosted authentication, database & deployment

- Hosted Google Sign-In, Neon PostgreSQL, GitHub Actions CI artifact runs, and standalone Vercel preview deployment for Build 65 remain separate gated steps until explicitly executed and verified against `/api/version`.
- `DATABASE_URL` takes precedence over `POSTGRES_URL` fallback. Local disposable native PostgreSQL 17.12 passed 15/15 controls in Build 64; hosted Neon connectivity is verified separately during deployment.
- Per-instance `/api/compare` rate limiting (in-flight cap, body/deadline limits, monotonic token bucket) is not a distributed quota.

## Native Windows & ARM64

- Build 64 qualification ran on Linux x64. Portable Node/PowerShell scripts are prepared for Windows x64 and ARM64, but full native Windows hardware qualification remains open until executed directly on target hardware.

## Evaluator

- `atc-eval-5` is the platform evaluator; frozen v1/v2 remain authoritative for their historical datasets.
- Fault-schedule identity is recorded in bindings; verify compatibility carefully before comparing runs produced under different schedules.

## Historical Build 33 (`dc25bd9`) baseline preserved

- Original `main` / `alt` / `aftertheclick.vercel.app` / `aftertheclick-next.vercel.app` references remain preserved; no consolidation or alias cutover occurs automatically.
