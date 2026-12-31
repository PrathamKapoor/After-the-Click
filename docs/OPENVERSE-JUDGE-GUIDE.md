# After the Click — OpenVerse '26 Judge Guide

**Review branch:** [`review/openverse-build652`](https://github.com/PrathamKapoor/After-the-Click/tree/review/openverse-build652)  
**Standalone Build 65.2 judge URL (target):** [`https://after-the-click-openverse-652.vercel.app`](https://after-the-click-openverse-652.vercel.app) (new standalone project; deployed from the exact review-branch tip; the deployed revision is read from `/api/version` and `/atc-build-manifest.json` at runtime, not hardcoded here)  
**Deployed source identity:** derived live from build metadata (`sourceRevision` + `sourceRevisionOrigin`) — `review/openverse-build651` at `fd357ea...` remains the preserved Build 65.1 publication and active fallback until 65.2 passes the judge gates.

> **Preserved fallback deployments (unchanged):**
> - Original Stable (`v1.0.0`): [`https://aftertheclick.vercel.app`](https://aftertheclick.vercel.app) (`edab464`)
> - Extended: [`https://aftertheclick-next.vercel.app`](https://aftertheclick-next.vercel.app) (`d176673`)
> - Build 65 Judge Fallback: [`https://after-the-click-openverse-65.vercel.app`](https://after-the-click-openverse-65.vercel.app) (`dpl_9fFZoiDUrsxqNjmRESc9nBUwK99B`)
> - Build 65.1 Judge (preserved): [`https://after-the-click-openverse-651.vercel.app`](https://after-the-click-openverse-651.vercel.app) (`fd357ea`)


---

## Evaluation Journeys

### 30-second evaluation
1. Open [`https://after-the-click-openverse-652.vercel.app`](https://after-the-click-openverse-652.vercel.app) (no account, install, or API key).
2. Click **Run live investigation**.
3. Observe both Reference **A** and Candidate **B** returning `Request processed` (HTTP `504 → 200`), while independent readback proves **1 → 2 confirmation jobs** (**Regression**).

### 2-minute evaluation
1. Click **Open evidence** on the live Workshop result to inspect correlated SQLite records and source references.
2. Click **No trusted evidence** to withhold readback and confirm the verdict becomes **Unresolved** (unknown is never treated as zero or safe).
3. Scroll to **Would you retry a ₹699 order?**, click **Open recorded Cooked cases**, and step through **B** (2 tickets, ₹1,398 simulated), **A** (1 ticket, ₹699 simulated), **C** (withheld → unknown), and **D** (repaired to 1 ticket while preserving B's failure). **All Cooked INR values are simulated ledger entries — no real money moves.**

### 5-minute technical evaluation
1. Click **Workspace** in the top navigation to open the anonymous **Developer Explorer** (`#developer-explorer`).
2. Review all five tabs: **Application families** (6 families labeled `LIVE`, `RECORDED`, or `LOCAL CLI`), **Obligations & AST**, **Release impact**, **Exit codes & trust**, and **Reproduce locally**.
3. Inspect live release identity endpoints: [`/api/version`](https://after-the-click-openverse-652.vercel.app/api/version), [`/api/ready`](https://after-the-click-openverse-652.vercel.app/api/ready), [`/api/health`](https://after-the-click-openverse-652.vercel.app/api/health), and [`/atc-build-manifest.json`](https://after-the-click-openverse-652.vercel.app/atc-build-manifest.json).
4. Reproduce locally from this branch (see [Quickstart](../README.md#quickstart)).

---

## Live vs Recorded vs Local Capabilities

| Capability | Mode | Notes |
|---|---|---|
| Workshop registration (`A vs B`, `A vs A`, `B vs A`, withheld, subset, repeats) | **Live** | Executes fresh disposable SQLite ledgers per run |
| Cooked ₹699 / ₹1,398 casebook (`B → A → C → D`) | **Recorded** | Pinned local experiment (`9016008`), SHA-256 verified, simulated INR ledger |
| Library reservation replay | **Recorded** | Synchronized event trace & readback |
| Anonymous Developer Explorer (5 tabs, 6 families) | **Interactive / Hybrid** | Safe zero-account exploration; no arbitrary code execution |
| AST discovery, Commerce Git A/B/C remediation, Equipment Desk, Durable Adaptive | **Local CLI** | Run locally with explicit operator approval |
| Hosted Neon DB + Google OAuth workspace | **Unsupported on public URL** | Cleanly hidden (`authConfigured: false`, zero HTTP `503` console errors) |

---

## Technical Q&A

1. **Why not use Playwright and SQL directly?** Competent Playwright + scoped SQL is a strong baseline and can catch the same duplicate (in our paired Build 64 benchmark it was faster: 726.43 ms vs 1,842.18 / 1,899.33 ms median wall). After the Click adds reusable reviewed obligations, explicit failure schedules, three-valued abstention, revision-bound receipts, stale-approval refusal, and release/repair comparison.
2. **What is genuinely innovative?** Binding human-reviewed promises about durable side effects directly to controlled retry schedules, independent read-only ledger readback, and fail-closed three-valued verdicts (`Supported`, `Refuted`, `Unresolved`) across immutable Git revisions.
3. **How is independent evidence established?** Read-only queries executed separately from the HTTP response path against scoped durable tables (bound by owner, request key, revision, and pre/post baseline). HTTP `200`/`202` or stdout alone never proves a write.
4. **What happens when observations conflict?** Conflicting observations yield `Unresolved` unless a decisive scoped violation is independently established.
5. **How does the system avoid false reassurance?** Missing, withheld, partial, expired, or unparseable evidence never defaults to `0` rows or `No alert`. Empty obligation comparisons (`compareObligations([], [])`) return `Unresolved comparison`.
6. **How does it support unfamiliar applications?** Cross-file AST discovery proposes routes, workers, SQL writes, and user-facing retry wording (9 semantic proposal fields on supported targets). Proposals stay drafts until a human approves exact bytes and collector bindings.
7. **How are release differences analyzed?** Reverse import graphs, route/queue/retry changes, and runtime-loaded wording identify affected obligations; dynamic imports, schema migrations, renames, or file-mode changes conservatively trigger full reviewed execution.
8. **How does repair verification work?** The exact same reviewed action, fault schedule, scope, and collector run on the repaired revision while retaining the original failing receipt and unaffected owner controls.
9. **Which features operate live?** The stateless Workshop comparison runs live on `https://after-the-click-openverse-652.vercel.app` using disposable SQLite ledgers.
10. **Which demonstrations are recorded?** The Cooked ₹699/₹1,398 casebook and Library replay are SHA-256-pinned recorded local experiments.
11. **What does AI assist with?** Static/assisted discovery only proposes obligations and hypotheses; AI never overrides the deterministic evaluator or declares a test passed.
12. **Which conclusions are deterministic?** All verdict transitions (`Supported` / `Refuted` / `Unresolved`), receipt digests, exit codes (`0` / `10` / `11` / `2` / `3` / `4`), and integrity checks are deterministic.
13. **What are the scalability limitations?** Public Workshop uses per-instance bounded admission and stateless disposable SQLite. Distributed quotas, hosted PostgreSQL/Neon workspaces, and Linux container runners require separate provisioned infrastructure.
14. **How would this be integrated into CI/CD?** Via `scripts/atc-release-gate.mjs` / `scripts/check-release-artifact.mjs` and `.github/workflows/release-gate.yml` (triggered explicitly on `workflow_call` with reviewed immutable base/head SHAs and policy digest).
15. **What prevents invalid or misleading conclusions?** Immutable payload binding, canonical JSON receipt digests, policy/collector SHA-256 checks, stale-approval HTTP `409` rejection, fail-closed `approved_at`/`expires_at` parsing, and honest `build-manifest` vs `vercel-git` provenance reporting.

---

## Verified Test Summary (Build 65.1)
- **Full Node suite (Windows 11 x64, Node v24.19.0, 114 files):** **`443 passed, 0 failed, 14 skipped (457 total)`**, exit `0`.
- **Public exact-SHA smoke:** `0` failures, `0` warnings, exit `0`.
- **Public browser QA (Chromium 1200 + Microsoft Edge):** Both PASS, `0` `/api/auth/` calls, `0` `503`s, `0` console errors, `8/8` viewports overflow-free, 200% zoom overflow-free.
- **Historical Build 64 sealed evaluation (bounded authored fixtures):** `100/100` expected outcomes across 10 authored families; `30/50` physical recall (`30/30` with sufficient evidence), `0/50` false reassurance, `30` abstentions. Not universal real-world accuracy.
