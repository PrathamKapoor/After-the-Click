# Build 37: pull request evidence gate

`.github/workflows/release-gate.yml` is a real read-only GitHub Actions PR check and reusable workflow. It collects evidence, calls the **existing** portable CLI and fails the check according to reviewed policy. No GitHub write permission, secret, deployment, or PR comment is needed. Results appear in the Actions check's run summary; reviewers can download `after-the-click-evidence` from that run. This is not an installed GitHub App and does not create a separate comment or status via write API.

## Bootstrap and use

Review and merge the gate, collector and policy into the trusted baseline branch first. A PR whose base predates the gate installation intentionally fails with a bootstrap diagnostic. Subsequent PRs fetch complete history, select exact base and head commit SHAs from the event, detach at base so the trusted policy/collector/evaluator do not come from the candidate, and extract the reviewed target file by its exact revision. No mutable ref can be passed to the local runner. Reusable calls accept full immutable SHA inputs; those objects must be available in the checkout.

The bundled target is **only a synthetic independent SQLite retry application**, not an actual customer integration. Its first process commits a booking/job but loses its response; its second process retries with identical owner/request identity. The trusted adapter starts both processes and independently reads the persisted SQLite tables for the scoped intent. A one-line change to the application (always insert the confirmation job) is the seeded mutant. The source comparator binds each side to its exact Git tree manifest SHA-256 and exact target blob digest. The actual run times, terminal attempt outcomes, scoped record IDs, reviewed policy and collector digest are preserved. Withheld readback is represented as absent, not zero. No guarantee about email delivery is made.

## Policy and local reproduction

The machine-readable `examples/ci/release-policy.json` contains the project, action, policy, adapter, target path, trusted collector path, reviewed case coordinates, retry window, stable obligation IDs, semantic versions, predicates and independent gate choices. Each gate choice is `fail` or `warn`; default fail-closed policy blocks both contradiction (10) and unresolved/incomparable (11). A supported candidate exits 0. Warning mode changes the outer process exit to 0 but leaves the evaluator verdict and underlying exit code unchanged. Invalid input/infrastructure errors exit 2 and never become warnings. This adapter supports a bounded single-file Node 24 SQLite fixture; actual application integrations require separately reviewed trusted collectors and a documented execution schema, not inference from repository contents.

From a trusted checkout:

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/atc-release-gate.mjs --repo . --base BASE_FULL_SHA --head HEAD_FULL_SHA --policy examples/ci/release-policy.json --out fresh-result
node scripts/atc-cli.ts compare fresh-result/input.json --trusted-readback
node --test test/release-gate.test.mjs
```

Use a new output directory; the gate refuses to overwrite existing reports. Append `--withhold-candidate` only as a deliberate negative control. The test creates actual commits in a temporary Git repo and exercises a safe change, duplicate mutant, withheld evidence, both warning policies, and mutable-ref rejection. `input.json` is the exact evaluator envelope, `receipt.json` the portable CLI receipt, `gate-result.json` contains revision and collector bindings plus actual process outcomes and both gate/evaluator exits, and `summary.md` is a reviewer-friendly Markdown report. The local CLI command recomputes the result from the retained records; it cannot prove the application still has those records or authenticate the collector. Recollect to establish current evidence.

## Trust boundary

Use a normal unprivileged `pull_request` workflow, never `pull_request_target`, with no write token or secrets and a disposable hosted runner. Baseline checkout and base-owned policy prevent accidental candidate rule replacement in the runner, **not** hostile candidate code or a malicious workflow edit: child code has the runner's OS permissions, and a PR can change workflow definitions. This example is for reviewed code in controlled disposable test environments, not an untrusted-code sandbox or an authoritative enterprise merge policy. Require independent branch protection or organization-managed pinned reusable workflows and isolated execution/collector separation for adversarial PRs. Never supply live credentials, customer data or production endpoints. The example artifacts contain synthetic IDs only; adapt artifact retention/access deliberately when adding real collectors.

The local test and check summary can be demonstrated without opening a real PR. A hosted PR run requires an authorized push and was not performed here.
