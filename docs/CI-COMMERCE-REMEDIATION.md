# Build 46 — portable continuous verification and verified remediation

## Demonstration

The separate Python stdlib HTTP/SQLite application in `fixtures/external-validation/checkout.py` was authored independently during Build 38. The previous Node release-gate fixture remains supported. This demonstration uses the actual Python app, not a replay of archived verdicts. Two requests use the same owner and key. A trusted collector makes the HTTP requests, selects independently persisted purchase IDs from a read-only SQLite connection, and excludes a same-key unrelated owner's purchase and a distinct-key purchase. The claim is about durable scoped cardinality rather than HTTP response identity or delivery.

Run:

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/demo-commerce-ci.mjs /tmp/commerce-demo-new-directory
node --test test/commerce-remediation.test.mjs test/release-gate.test.mjs test/portable-cli.test.ts
```

Requires Node 24, Python 3 and Git. The demo creates a disposable synthetic repository (A: original, B: one deliberate retry-branch mutation, C: reviewed correction). It prepares the correction as a patch, restores B within that disposable review copy, then validates and applies the patch there. It does not edit the independently authored source or any imported user repository. The output retains the exact A/B/C Git bundle and both correction patch and receipts. No pushed commits or hosted PR checks.

A locally observed run:

| Pair | Exit | Finding |
|---|---:|---|
| A → A | 0 | No alert |
| A → B | 10 | Regression |
| B → C | 0 | Possible fix in tested cases |
| A → C | 0 | No alert |
| A → B with withheld candidate readback | 11 | Unresolved comparison |

A→B had one reference purchase and two candidate purchases, with exactly two unrelated purchases excluded on each side. Remediation reran B→C and A→C, and withheld corrected-side readback. It verified the correction in the tested scope, while the withheld negative control stayed unresolved. The raw result contains generated synthetic identifiers, exact candidate revisions, policy and collector digests, source tree manifests, receipt digests and scoped observations. No production data is collected.

## Reusable integration

The gate still accepts the previous policy schema and exit codes. It accepts reviewed `.mjs` and `.py` single-file target paths and a trusted, locally supplied collector. The new `sourceMapping` is optional, explicitly reviewed, and identifies exact source path/line and user-facing wording per obligation. `findings.json` records affected obligations and revision; changed-path impact uses immutable Git diff and identifies target changes and paths outside the reviewed scope. Every reviewed case still executes even if the target is unchanged; other paths are never declared safe. This is deliberately scope-aware, not automatic whole-project coverage.

A local portable installation (nothing is published):

```sh
node scripts/pack-ci-gate.mjs /tmp/atc-ci-install
node /tmp/atc-ci-install/scripts/atc-release-gate.mjs --repo /path/to/local/repository --base FULL_SHA --head FULL_SHA --policy examples/ci/commerce-policy.json --out /tmp/ci-result
```

The installation uses the existing compiled dependency-free evaluator CLI, gate, remediation CLI, policies, adapters and sample Actions files. It requires no target npm install. For the independent commerce fixture, the reviewed Python app must be at the repository path `checkout.py`. Adapt and review the policy and trusted collector for other targets; do not infer runtime evidence from source or use arbitrary user-defined shell commands.

To set up GitHub Actions, review and merge a copy of the installation (for example under `.atc-ci`) into the trusted base revision first, then copy its `.github/workflows/release-gate.yml` into the repository's workflow directory. Set repository variables `ATC_RELEASE_GATE_ROOT=.atc-ci` and `ATC_RELEASE_POLICY=examples/ci/commerce-policy.json` (or use the reusable workflow with explicit `gate_root` and `policy_path` inputs). The included `examples/ci/commerce-actions.yml` demonstrates a source-root reusable call; if installed under `.atc-ci`, add `gate_root: .atc-ci`. Do not create redundant PR workflows if the direct trigger already suffices.

After publication authorization, create a PR on a disposable test repository carrying the deliberately seeded mutant. Confirm the check evaluates the actual base/head SHAs, fails exit 10, writes the PR check summary and uploads/links the retained evidence artifact even on failure. Then submit the reviewed correction, confirm success exit 0 and repeat the unresolved negative control on a private test branch. Verify required check identity and branch protection. No hosted check is claimed here. Do not use `pull_request_target` or pass secrets to candidate code.

## Verified remediation interface

A verified local original receipt and independently reviewed correction revision are required:

```sh
node scripts/atc-remediation.mjs --repo /path/to/checkout --original /tmp/original-gate --receipt-digest EXPECTED_DIGEST --correction REVIEWED_FULL_SHA --policy examples/ci/commerce-policy.json --proposal examples/ci/commerce-remediation-proposal.json --out /tmp/remediation-new
```

Use a separately recorded expected digest; do not treat a digest next to an untrusted receipt as authentication. The CLI recomputes the original evaluation against the supplied digest, checks original tree identities and the unchanged policy digest, demands a bound contradiction, records affected wording, expected predicate, observed witness IDs and source mapping, and separately preserves the exact original receipt. A reviewer-provided hypothesis is labeled unverified, a regression-test candidate is recorded, and the reviewed correction diff is exported. The CLI never edits the input repo. It evaluates the immutable correction revision twice (against the broken and original safe revision) and runs a withheld-readback negative control. A verified status requires both supported comparison results and unresolved withheld control; otherwise the status stays unresolved.

The output `remediation.json` is a version-1 report suitable for a developer review view, not execution authorization:

- `original`: exact original receipt digest, baseline/candidate revisions, affected obligations with expected/observed scoped evidence and source locations.
- `proposal`: hypothesis (unverified label), source references, reviewed correction revision, patch artifact/digest and proposed regression test.
- `reverification`: three linked, separately retained actual rerun receipts, finding, candidate status, evaluator exit and policy exit.
- `status`: `verified-in-tested-scope` or `unresolved`, plus limitations.

The review-copy apply step is shown concretely in the demo, not executed against an imported repository. The test candidate is independently run in the exact collector experiment. The program does not automatically generate or apply arbitrary patch suggestions.

## Trust boundary

The collector is a reviewed local integration with no secrets, minimal process environment and loopback-only target, not hostile-code containment. It runs a Python process under the invoking OS identity; malicious candidate code could forge artifacts or interact with host files. Do not present this as independent evidence against malicious code, use real customer data, or run it with a privileged token. Trusted baseline configuration protects against accidental policy changes; branch/organization controls and stronger process/collector isolation are needed for adversarial PRs. Scope-mapped source references are reviewer declarations, not automatic causal discovery. The correction verification supports the tested durable-count requirement only; it does not prove the hypothesis, global safety or response/delivery equivalence.
