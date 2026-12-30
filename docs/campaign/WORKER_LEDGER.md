# Worker ledger

| Date (UTC) | Worker | Task | Result |
|---|---|---|---|
| 2026-12-29 | Orchestrator (Kilo / GLM flash) | Campaign Builds 13–15: platform, auth, discovery, runner, collectors | Done (commits through 6d480e3) |
| 2026-12-29 | Orchestrator | Completion campaign: investigation engine + timeline UI + demo driver (8d515ab, abc4717, 6d480e3) | Done |
| 2026-12-29 (Builds 18–23) | Orchestrator | Defect reproduction: 5 evaluator findings reproduced with executable probes | Done |
| 2026-12-29 (Builds 18–23) | Orchestrator (Sol-role: evaluator semantics) | atc-eval-4: effect bindings, record identity dedup, partial-observation truth table, per-kind predicate semantics, unknown-predicate rejection | Done (d680c6c) |
| 2026-12-29 (Builds 18–23) | Orchestrator (Terra-role: execution) | Execution bindings (Build 19), CAS advance, runner env allowlist + secret isolation (Build 22), finding supersession on withdrawal (18F) | Done (d680c6c, 5250a91) |
| 2026-12-29 (Builds 18–23) | Orchestrator (Luna-role: UI) | Superseded-finding markers; UI build verified | Done (5250a91) |
| 2026-12-29 (Builds 18–23) | Orchestrator | Verification: 264 tests (257 pass / 0 fail / 7 skip), 31 browser tests, 7/7 smoke, demo + mutant detection re-run | Done |
| 2026-12-29 (final campaign) | Orchestrator | Build 24 correctness closure: 5 defects reproduced and fixed, atc-eval-5, atomic advancement, free polling (f736b76) | Done |
| 2026-12-29 (final campaign) | Orchestrator | Build 25: real Cooked runtime investigation - 2 durable orders observed, retry-safety contradicted (11e1773) | Done |
| 2026-12-29 (final campaign) | Orchestrator | Fresh-clone verification at 11e1773: 260 pass / 0 fail / 7 skipped | Done |
| 2026-12-29 (integration/release) | Orchestrator | Build 29: Cooked attribution corrected - contamination reproduced, contract fixed, unmodified app supported, seeded mutant contradicted (549f4ad) | Done |
| 2026-12-29 (integration/release) | Orchestrator | Builds 30+32: guidance registry + comparison workbench (API+UI), POSTGRES_URL precedence (1242596) | Done |
| 2026-12-29 (integration/release) | Orchestrator | Verification: 270 tests (263 pass/0 fail/7 skip), browser 31 pass, smoke 7/7 | Done |


## 2026-12-30 — six parallel build streams and integration

| Stream | Work | Result |
|---|---|---|
| Evaluator | Build 34 and planner 36 | Original 11/11 + legacy 360/360, planner 6/6 |
| Execution security | Build 35 and HTTP observer | Authorized lifecycle and scope regressions pass; old protocol probes preserved |
| Collector & orchestration | Build 34/36, terminal CAS | Fabricated output unresolved; actual safe and duplicate readbacks; concurrent lifecycle safeguards pass; Cooked bootstrap blocked |
| CI and real app validation | Build 37 and StudyPilot | Local exact refs safe/duplicate/withheld; StudyPilot 3/3 |
| Blinded independent target | Build 38 | Sealed commerce verdicts 7/7 executed; conflict at evaluator boundary |
| Frontend / UX | Build 39 | Five widths signed-out/in, result and consent actual browser gates |
| Integration | Build 40 | Tested code 57b4fa3; full Node 310 passed/7 skipped; browser 31 passed/6 skipped, wrapper and landing pass |

No remote write or deployment. [Acceptance and limitations](BUILD34-40-ACCEPTANCE.md).
