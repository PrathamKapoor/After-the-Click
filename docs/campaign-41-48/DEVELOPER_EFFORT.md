# Developer effort and performance: executable protocol

This is **machine-assisted artifact measurement**, not a human study or a claim that After the Click saves developer time. Target: the independently authored synthetic commerce backend in `fixtures/external-validation/checkout.py`. No production system or personal data is used. The measurement script never opens the sealed expected-outcome key.

## Run

From a checked-out candidate with the pinned dependencies installed, Node 24 and Python 3 available:

```sh
node scripts/measure-developer-effort.mjs /tmp/atc-effort.json
```

One outer command performs five repeated fresh-process static onboarding commands, forty warm in-process proposal invocations, two nonexecuted source-change counterfactuals, and one actual conventional Playwright API/SQL baseline command over the synthetic case suite. The nested ordinary reproduction commands are:

```sh
node scripts/atc-onboard.mjs fixtures/external-validation checkout.py
node scripts/validate-external-baselines.mjs /tmp/baseline.json
```

The first times child launch, module load, static mapping and JSON serialization together. OS file caches are not flushed; these are cold **process** starts, not cold machines. Warm samples use the same already-loaded module, input and runtime. Five cold observations support a descriptive median, not p95. Forty warmed observations report a nearest-rank p95 descriptively; no statistical or cross-machine claim. Baseline fixture startup, real HTTP and actual read-only SQL time are captured separately per distinct case and not aggregated as repeated identical samples. Dependency installation, human reading, think time, mapping review, credentials and UI operation are excluded. The acceptance integration run separately measures actual ATC execution/planning/evidence/report generation; do not use static proposal latency as total onboarding latency.

## Observable engineering work

- Unknown proposal fields = count of `fields` entries with null value. Proposed fields also require review. A blank request body, missing runtime target, or missing collector mapping is **not** an executable configuration. Mandatory human approval is counted separately. The source-built draft is not proof of behaviour.
- LOC = physical and nonblank lines, including comments. The conventional authored test, common target lifecycle, historical ATC orchestration harness and historical explicit adapter are inventoried separately with file hashes. Existing framework libraries, transpilation output and generated assets are excluded. The ATC harness is not a pure assertion script: its lines include authentication, workspace setup and runner lifecycle. These are current artifact counts, not time spent authoring.
- Commands = executable command invocations in this protocol. Do not compare one wrapper command with an entire human setup flow. The process invocation count and case timings are recorded, not clicks or keystrokes.
- Maintenance: two in-memory copies of exactly the same source change (1) table name and (2) visible response wording. The script records literal occurrences in the relevant authored artifacts and reruns static proposal generation to show affected mapping fields and invalidation. These changes are nonexecuted counterfactuals; maintenance workflows are explicit planned steps, not measured human completion times. Exact changed-product semantics must be reviewed by a developer. A changed phrase does not automatically redefine a behavioral obligation.
- Both methods use the same synthetic target and same identity-scoped durable readback requirements. Conventional HTTP-only/response-ID and SQL baselines remain distinct. No method gets credit for a positive verdict when evidence is withheld or conflicting. The existing baseline shows its exact message assertion; current Python static guidance coverage may leave the actual promise unknown. Report this as a limitation, not missing human effort or a win for either method.

## Optional human study (not conducted)

The separate `human-study/` package provides blank consent, participant instructions, counterbalanced task orders, timing and scoring forms. Do not contact or enroll anyone without separate authorization. No response, participant, time, rating, or completion result has been collected. Run only disposable local fixtures; exclude credentials, account identifiers, and personal databases.
