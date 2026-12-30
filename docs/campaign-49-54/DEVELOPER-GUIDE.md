# Release intelligence developer guide

## Install and launch (source checkout)

Node 24, npm, Git. Python 3 is needed for the explicitly labelled Python fixtures.
```sh
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web run build
node scripts/atc.mjs doctor
node scripts/serve-judge.mjs
```
Open the loopback address printed by the server. Anonymous comparison is always available. The isolated local demo account is a synthetic development fixture, never production identity. Hosted persistence/Google sign-in require separately configured authorized infrastructure. Use local OS environment variables or a private untracked file; never paste tokens into the UI.

## Local CLI

```sh
node scripts/atc.mjs help
node scripts/atc.mjs init project.json
node scripts/atc.mjs discover SOURCE_DIR app.js schema.sql
node scripts/atc.mjs review project.json
```

Discovery only proposes metadata. For the portable gate, populate the draft's exact baseline/candidate Git revisions, repository and explicitly trusted policy root/path. The gate policy is the authoritative reviewed configuration: copy its reviewed obligations, action as the sole interaction, collectorPath as the sole collector mapping, and unique required scenario names. Set failureBudget.maxCases for each release's required case count and maxRuns for both releases. Endpoint allowances are not supported by this facade; it refuses a nonempty endpoint policy instead of claiming enforcement. Inspect every trusted collector and limit execution to disposable trusted targets.

```sh
node scripts/atc.mjs review project.json --approve-digest EXPECTED_SHA256 --out reviewed.json
node scripts/atc.mjs investigate project.json reviewed.json --trusted-local
node scripts/atc.mjs report atc-evidence
```

Any config, policy or collector digest change invalidates the receipt. A local review file is not an external signature or hostile-code sandbox. The explicit execution option is required. Exit 0 only applies to the gate's reviewed scope; 10 contradiction, 11 unresolved; 2 invalid input/prerequisite, 3 receipt mismatch, 4 infrastructure failure when applicable. The original comparison/replay CLI remains compatible; the small compiled CI package deliberately supports its documented narrower command surface, including consumer preflight.

## Impact and CI

See [release impact](RELEASE_IMPACT.md), [CI gate](../CI-RELEASE-GATE.md), [consumer protocol](../../examples/ci/consumer-matrix/README.md) and [remediation](../CI-COMMERCE-REMEDIATION.md). Import an actual report in the UI. A local exact operator/repo may be explicitly configured by ATC_IMPACT_USER_ID and ATC_IMPACT_REPO; the route is unavailable to other users and hosted Vercel. Omitted obligations are unexecuted, not verified. The portable release gate still runs its full reviewed case set; selective savings are measured in a distinct controlled oracle, not generalized release certification.

## Cancellation and evidence

See [runtime acceptance](RUNTIME-ACCEPTANCE.md). Cancelling an investigation is not compensating the operation. If an approved persistent collector and original runner remain, an owner/editor can separately approve a scoped read-only reconciliation, then execute the displayed local runner command. No candidate action is replayed. Missing, corrupted, changed, withdrawn or out-of-revision cited records invalidate active claims; historical findings remain visible.

## Scope and research

The additional five executable fault modes use an independent application-specific synthetic adapter. See [adaptive investigations](BUILD51-ADAPTIVE-EXPERIMENTS.md). The portable adaptive controller is tested locally but not yet integrated in the general persistent runner workflow. The prior six direct HTTP modes remain available. The controlled independent applications, actual authorized Cooked and StudyPilot workflows, and maintenance comparison are documented in [portfolio](../campaign/BUILD52-PORTFOLIO-MAINTENANCE.md). No human effort improvement or general accuracy superiority is asserted. The actual PostgreSQL run does not establish production Neon, container or Windows qualification.
