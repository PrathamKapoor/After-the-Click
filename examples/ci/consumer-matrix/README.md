# A local consumer release gate

This deliberately synthetic repository is assembled by the verifier from real, independent Git revisions. The reviewed promise is “A retry creates at most one confirmation job.” The app writes primary and secondary SQLite projections. The trusted collector reads both ordinary tables using exact owner and request-key scope; an independently inserted other-owner row is excluded. Agreement in this fixture is not independence against a malicious writer.

Run from the trusted ATC checkout using Node 24 and Git:

    node scripts/verify-consumer-matrix.mjs <new-output-directory>

| Candidate | Evidence and result |
|---|---|
| A, correct | Both records agree on one confirmation job; exit 0. |
| B, seeded regression | Both independent table reads return two; exit 10. |
| C, corrected | Compared against B, both return one; exit 0 within tested scope. |
| D, unrelated documentation | Actual Git diff is README only, full scoped experiment still runs; exit 0. |
| E, readback withheld | Two target attempts but no authorized candidate readback; exit 11. |
| F, conflicting projections | Actual candidate projections contain one and two scoped rows; adapter records both observations and withholds an authoritative merged count; exit 11. |
| G, changed reviewed contract | The candidate changes text, semantic version and count limit. Policy no longer matches: no target launch or behavioral verdict, exit 11. |
| H, unsupported runtime | Candidate requests qualified isolation that the trusted fixture does not support. No local downgrade or target launch; exit 11. |

The wrapper is opt-in: declare a version-1 `consumerContract` in the trusted policy. Its path must point to a versioned, ordinary Git file inside the consumer. The exact base and candidate declarations must agree with trusted policy on the target, reviewed obligations and allowed prerequisites. Unsupported scopes fail closed. This wrapper supports Node 24 and the built-in SQLite runtime, not generic executable prerequisites or a container sandbox. Compatible selections still run all reviewed cases. The default Build 48 gate remains usable without this extra declaration.

The program preserves a synthetic Git bundle, exact revision IDs, preflight records, gate receipts for the six executed comparisons, scoped effect counts, decisions and elapsed times. Blocked cases have only preflight records, not synthetic execution receipts. Reviewable checks run locally, not in a hosted pull request. Seeded mutations, reconciled two-projection reads and these public controls do not establish statistical accuracy.

## Portable CI installation
From a trusted full checkout, install the locked project dependencies and run:
    
    node scripts/pack-ci-gate.mjs /path/to/new/portable-ci

Move this directory to a new location and run `node scripts/verify-consumer-matrix.mjs /path/to/new/results` there. The matrix uses Node 24 and Git; the generic portable evaluator remains `node scripts/atc-cli.js`. The broader `scripts/atc.mjs` developer facade, source-discovery, local operator UI and impact analyzer are in the full source transfer rather than the compact CI installation. A portable evaluator alone never provides target isolation.

For the optional reusable workflow, `consumer-actions.yml` shows the boolean `consumer_preflight: true`. Omitting it preserves the legacy comparison path. Review and install the gate and policy on the trusted baseline before trying a PR. Require the intended `release-evidence` check, confirm the tested revision, and inspect its actual job and uploaded artifacts. A skipped job or an untested hosted template is not a pass. Do not supply production secrets to either path. The workflow selection and execution script were checked locally; authenticated GitHub Actions and branch protection remain unverified.
