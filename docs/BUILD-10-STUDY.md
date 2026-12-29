# Build 10 synthetic workflow study

## Protocol

Measure whether scoped durable evidence detects seeded duplicate secondary effects and abstains when its inputs cannot establish the result. Use three bundled workflows with budgets and oracle rules fixed before running the study. Workshop and equipment share a fixture engine. Library uses different application code and a two-table SQLite write path. All three fixtures and the fault model are known to the project, so this is an internal transfer study. It does not establish blind detection in independent external codebases.

| Dimension | Fixed design |
| --- | --- |
| Scenario unit | One workflow × one schedule × one candidate profile, paired with that workflow's reference build |
| Workflows | Workshop registration (A against A or B), equipment hold (K against K or R), library reservation (L1 against L1 or L2) |
| Schedules | Saved original, stopped original, late saved original, late stopped original |
| Candidate profiles | Reference-equivalent negative control or shipped secondary-effect dedupe changed from request to attempt |
| Evidence treatments | Complete, all durable readback withheld, or secondary-effect read count inconsistent with its durable records |
| Order | Fisher–Yates shuffle with fixed unsigned seed `0x10ac2026`, with no adaptive search or case exclusion |
| Repetitions | One fresh pair of disposable SQLite ledgers per scenario and evidence treatment. Treatments are paired measurements of 24 scenario units, not 72 independent research examples. |
| Truth | Independently scan persisted SQLite rows without using evaluator output. Label a newly contradictory reviewed clause a positive. Both persisted attempts and returns remain observable in the synthetic fixtures. |
| Baselines | Reference scan counts every ledger record from the raw tables. HTTP-status baseline checks whether each original times out and its retry succeeds. The fixture's returned status codes are used without HTTP transport overhead. |

The expected complete-evidence split is 6 seeded defects and 18 correct controls, including the injection profile on schedules where the original stops before writing. The targets are 6/6 defect recall, 0/18 false alerts, 24/24 complete-evidence decisions, 24/24 abstentions with evidence withheld, and 24/24 abstentions with the secondary readback corrupted. Preserve all outcomes, and list misses by workflow and evidence treatment. Record scoped and status-only predictions before joining them to separate SQL-derived labels. These controls do not blind the experiment designers to the fixtures.

For the complete treatment, compare the three methods' median and 95th-percentile elapsed collection, classification and input-serialization times, returned durable rows, and serialized input sizes. Start measurement after fixture execution. Run the scoped method before the full scan so the prediction is captured before its SQL label. This fixed order can favor the full scan through filesystem caching. The full-scan baseline can see the raw ledger and acts as truth for the degraded treatments, while the scoped evaluator sees only its treatment inputs. Report timings as local observations from small disposable fixtures.

## Reproduction

Run from the release checkout with pinned Node 24. Redirect the per-case output to a private evidence directory.

```powershell
node scripts/benchmark-workflows.mjs | Set-Content ../atc-release-evidence/build10-workflows.json
```

## Observed internal study

All targets were met across 24 scenario units, 72 treatment measurements, and 144 disposable ledgers. The bundled scoped evaluator detected every seeded secondary-effect defect, including two each for Workshop, equipment, and library.

| Method | Defects detected | False alerts | Complete decisions | Withheld abstentions | Inconsistent abstentions |
| --- | ---: | ---: | ---: | ---: | ---: |
| Scoped durable evidence | 6/6 | 0/18 | 24/24 | 24/24 | 24/24 |
| HTTP status only | 0/6 | 0/18 | 24/24 | 0/24 | 0/24 |
| Full raw-ledger scan | 6/6 | 0/18 | 24/24 | 0/24 | 0/24 |

| Complete-evidence cost per run, 24 cases | Median elapsed across runs | P95 elapsed across runs | Total durable rows | Median input bytes | P95 input bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Scoped durable evidence | 4.45–4.46 ms | 5.65–5.95 ms | 102 | 23,448 | 29,317 |
| HTTP status only | 0.008–0.009 ms | 0.023–0.028 ms | 0 | 21 | 21 |
| Full raw-ledger scan | 3.70–4.08 ms | 4.50–4.90 ms | 102 | 721 | 905 |

The second run reproduced the same outcomes and input sizes. The timing ranges describe the per-run measurements. Each stored ledger contains a single synthetic run, so the scoped collector and the full scan returned the same number of durable rows. The scoped input also includes the bound trace, count summaries, and ledger observation metadata, which increased its serialized size. The status-only control received matching 504→200 results on both releases for every scenario.

## Additional regression oracles

The checksum-verified archived Workshop matrix reproduced all 216 one-repetition outcomes. The supplemental oracle reproduced the same 216 outcomes at two repetitions and again at three repetitions, for 648 total comparisons and 2,592 disposable SQLite executions. Each tier returned 66 no alerts, 108 unresolved comparisons, 14 regressions, 12 possible fixes, and 16 existing defects. The supplemental finite-domain count oracle passed 2,560/2,560 predicate combinations. These executions measure regression coverage. The research denominator remains 24 scenario units.

```powershell
node scripts/verify-regression-oracles.mjs | Set-Content ../atc-release-evidence/09a-repetition-predicate-oracles.json
```
