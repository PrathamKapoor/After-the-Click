# Current checkpoint

Last updated: 2026-12-29 (UTC), continuation phases 1–8 delivered at commit
`de16dcd` on `product/next`.

## Commits this session

| Commit | Phase | Content |
|---|---|---|
| `f3bd3ef` | 1 | PostgreSQL dialect acceptance tests + live-database harness |
| `ac26fbc` | 2 | TypeScript AST discovery + adversarial review + precision/recall |
| `14aedd4` | 3 | Authorized GitHub repository connector |
| `35b5cc3` | 4–6 | Execution mappings, runner control plane, collector SDK (migration 004) |
| `e6a6e1a` | 7 | Generic-pipeline integration with the real Cooked repository |
| `de16dcd` | 8 | Signed-in lifecycle product experience |

## Verification record (this session)

Environment: Windows, Node 24.19.0, worktree `C:\Projects\after-ze-clike\atc-next`.

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | 0 errors |
| Node suite | `node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs` | **249 pass / 0 fail / 7 skipped** (was 219) |
| Engineer browser suite | `node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line` | 31 passed / 6 skipped |
| Judge UI build | `npm --prefix judge-web run build` | built |
| Preview smoke | `node scripts/smoke-workspace.mjs` | 7/7 pass |
| Real-repo integration | `node scripts/integrate-cooked.mjs` | generic pipeline onboards PrathamKapoor/Cooked at HEAD; 100 files, 634 KB, 327 candidates; 4.3 s; zero bespoke config |

## Phase status

| Phase | Status | Notes |
|---|---|---|
| 1 · Build 13 real acceptance | partial | PostgreSQL dialect + constraints + concurrency + recovery verified through the in-process PostgreSQL emulator with every limitation documented and mirrored by a stronger live-harness assertion. **Live Neon verification requires DATABASE_URL (owner action): `npm run test:pg-live`**. Google OAuth live verification also requires owner credentials; local handshake is fully tested with stubbed network + real RS256 tokens. |
| 2 · Discovery review | done | AST (TypeScript compiler) for the TS family; lexer for Python + fallback. Precision ≥ 0.99, recall = 1.0 on the reference fixture; adversarial suite covers mounts, imports, dynamic registration, wrappers, transactions, obfuscation, minified/malformed input. Cross-file bodies remain documented misses. |
| 3 · Repository connector | done (public) | Real GitHub tarballs (gzip), header-only safe extraction, symlink skipping (never followed), budgets, commit-SHA identity, lockfile identity, changed-source re-discovery. Private repos need an owner-provided `GITHUB_TOKEN` (contents:read). |
| 4 · Mapping workbench | done | Provenance model (static/inferred/observed/verified/unknown), confirm/reject with reviewer + audit, automatic staling on source change. UI ready. |
| 5 · Runner | done (local) | Scoped hashed credentials, 12 h expiry, revocation, exclusive leases with heartbeat reclaim, argv-only manifests (shells refused), budgets, cancellation, cleanup, recovery. E2E test drives the real runner binary against an in-process control plane. **No Vercel-hosted execution** by design. |
| 6 · Collector SDK | done | Versioned registry (sqlite, postgres, http, otel, events) with declared authority/completeness/limitations; payload digests; scoped withdrawal with reason + audit. Postgres collector uses read-only paths; telemetry never claims durability. |
| 7 · Cooked integration | partial | Generic onboarding proven against the real public repository end to end. Runtime execution of the Cooked app through the runner + contract evaluation on recorded evidence remains open (tracked below). |
| 8 · Product experience | done | Lifecycle UI against live APIs; meaningful empty states; anonymous demo untouched. |
| 9 · Acceptance | this document | Full regression green; remaining external validations below. |

## Remaining work (prioritized)

1. **Owner actions (blocking external validation only):** Google OAuth credentials; Neon `DATABASE_URL` (+ `npm run test:pg-live`); Vercel preview deployment of `product/next` as a separate project; optional `GITHUB_TOKEN` for private repos.
2. Runner executes a real application runtime for an authorized authorized target (Cooked pickup comparison through the generic path) — needs an execution manifest referencing the app's own test tooling and a collector pointed at its SQLite store; the runner infra for it now exists.
3. Contract evaluation wiring from evidence records into the frozen evaluator (Build 16/17 continue).
4. Organizations/invitations and deeper product IA (Build 21).

## Honest limitations

- The PostgreSQL emulator does not scope transactions per pool client and does not enforce CHECK constraints; both facts are asserted in the live harness instead and are labelled in the test files.
- Discovery remains static analysis: `runtime observed` and `independently verified` provenance values exist in the model but are only produced by runner evidence (not yet wired into mappings automatically).
- The runner executes what an authorized member's manifest says; there is no sandbox beyond argv-only spawning, budgets and temp-dir isolation. Host filesystem and network access of spawned processes are the operator's responsibility for now — containerized isolation is a Build 22 item.
