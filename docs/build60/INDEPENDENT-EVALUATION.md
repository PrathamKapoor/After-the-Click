# What the sealed evaluation actually measures

A retry can return the same visible acceptance while creating a second physical effect. This evaluation asks whether After the Click's **portable reviewed-comparison CLI** distinguishes those outcomes using an explicitly trusted local reader. It does not test whether HTTP alone proves persistence or whether unreviewed code can safely execute. It is not a production pilot, a hosted result, a security boundary or a blind human study.

## Protocol, scope and provenance

At commit `fa9342aa8562b125bc688e9b8234091ed0632f6f` the reviewer froze the experiment plan, expected outcomes, scoring rules and 80/20 partition **before the first run**. See `fixtures/qualification60/seal.json`. The evaluator never receives the key or fault label; the target receives only its own fixed source revision, scoped key, disposable data directory and response-loss stimulus. No other team member needs to tune the evaluator on the key. Independently replay the exact serialized input using `scripts/atc-cli.ts compare`.

* **10 separately implemented, self-authored synthetic fixtures; 100 unique target × condition pairs, not 100 distinct bug mechanisms or 10 independent third-party products.** Eight use SQLite; two read real filesystem state. They share a harness, a Python process contract, the at-most-once obligation, and variants of a deliberately seeded deduplication fault. New implementations were not inspected by the platform stream before their design; they do not establish external validity. Genuine project integrations such as Cooked and StudyPilot are a different denominator.
* Checkout inserts real orders; outbox drains pending rows into tickets; a journal ties balanced debit/credit pairs to transfers; seatmap allocates real seats; reply cache maps prior responses to labels; an inbox trigger creates deliveries; inventory couples stock movement to a decrement; a fresh worker process drains jobs; object storage uses exclusive file creation; a journal appends and syncs events. No actual charge, email, or external delivery.
* Each first process commits and intentionally exits without a successful response; the retry opens fresh storage. Conditions vary exact scope, a visually confusable tenant, missing authority, an independently preserved lagging projection, and clean recovery/repair. A projection disagreement is identified by the reviewed adapter and does not produce a trusted readback. It is not evidence that the product reconciles arbitrary replicas. Same-key clean repair uses the original safe deduplication rule, not an automatically developed patch. Do not claim that a fixed false response always conceals a fault.
* The user-facing outcome is assessed through the real CLI, not an expected-value lookup. Source bytes, bound scope, times and independent receipts are recorded. The scorer separately reads actual raw stores with different queries and exact scope, checks physical cardinality, then scores the verdict against the frozen expectations. The SQL or filesystem data is deliberately **not passed to the evaluator** for withheld cases. The scoring process receives a quarantined post-run copy after product evaluation.
* The 20 unseen holdout *conditions* are a repair/reopen and a defect/reopen for each known family. None of their outputs were used to repair the harness. They are not ten new unseen application architectures. No claim about natural defects: this experiment seeds them deliberately.

## Results and failures, without double counting

1. First primary attempt: 80 executed, 27 harness errors from failing to recognize the exact existing literal `Supported in tested cases`. Of 53 decodable rows, 50 matched; three healthy composite-ID journal cases abstained. No falsely reassuring verdict.
2. After the decoding-only fix: all 80 produced usable receipts, 77 expected matches, physical scorer 80/80. The three same journal cases still abstained because punctuation-bearing composite record IDs do not meet the portable evidence contract.
3. The **collector serialization**, not the product decision or score key, was fixed: encode exact raw identifiers through scoped stable digests; retain raw physical identifiers separately. Frozen primary 80/80 and first untouched holdout 20/20, all 100 independently physically checked. Full figures below combine one final product result per unique case, not reruns.
4. **Physical fault recall 30/50 (60%).** Of the 20 undetected physical faults, 10 had evidence withheld and 10 had conflicting projections. Recall with sufficient evidence 30/30; false reassurance 0/50 defective; false alarms 0/50 healthy; precision 30/30; abstentions 30 (20 defective and 10 healthy); decisive coverage 70/100. “100/100 expected” includes abstentions; it is not 100% defect detection. Predeclared Wilson intervals, exact numerators, seeds and per-case outputs are emitted by the scorer. Constructed examples share code and conditions; their intervals are descriptive, not population reliability bounds.

## Reproduce from repository root (new output paths)

Use Node 24, Git and Python 3 with SQLite. No untrusted repository, service or hosted credential is required. Use a new empty parent output directory. Linux shell shown; the individual Node/Python commands also work in PowerShell with `python`/your Python 3 executable. The Node runner currently launches `python3`; native Windows must actually provide that command or use WSL. No native acceptance claimed.

~~~sh
mkdir e60
node --test test/build60-qualification-contract.test.mjs
node scripts/evaluate-qualification60.mjs e60/primary primary
node scripts/evaluate-qualification60.mjs e60/holdout holdout
python3 scripts/score-qualification60.py e60/results.json e60/primary e60/holdout
node scripts/replay-qualification60.mjs . e60/replay.json e60/primary e60/holdout
~~~

The target inputs and outputs are synthetic. The two raw physical stores, manifest, actual receipt and scoped independently observed rows are retained for each case. Replay recomputes decisions on identical evidence; it is not an additional target execution. The plan filename contains no oracle values; deliberately opening the scorer key before evaluation spoils independent replication.
