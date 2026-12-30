# Build 45 — real application validation

Local independent validation run against integrated implementation `6ccdaac` plus the Build 45 adapter commits. All target data were disposable synthetic inputs; no deployed target, real order, private record, model service or remote write was used.

## Cooked: genuine generic application binding

Target source **9016008fe72f8beda0ceb06d33056025e92b8fb4**, verified entire prepared source inventory and exact dependency receipt. Runtime Node **v24.21.0**, the version required by the pinned preparation. The previous generic bootstrap used a different runtime and incomplete prepared source copy. The successful independent boot uses the exact source manifest, verified dependencies, new local data directory, test clock and loopback preload, actual Next.js development process, and real `GET /api/pickup` 200 before onboarding. This establishes a working procedure, not a definitive root-cause diagnosis of earlier timeout. On Linux immutable dependency files are hard-linked into disposable checkout to limit duplicate disk consumption, checked before/after; application files themselves are copied. Seeded mutation changes only the copied pickup-store source.

Reviewer selects the actual detected SQLite state INSERT from `src/lib/db.ts` and maps the intended effect to JSON `pickup:v1.orders` scoped to SHA256 of the approved generated device UUID. The route's alias export is not automatically recognized; the reviewer explicitly authorizes pickup GET/POST. The source snapshot includes actual route, pickup-store, pickup rules and DB files; full boot inventory is separately verified. The approved stimulus runs activation and repeats identical booking request with one request key and device. The ordinary generic runner independently opens the actual SQLite JSON state, checking durable identities; target stdout is only telemetry, not authority. The conventional Playwright+SQL baseline uses a different device and remains in the store deliberately, demonstrating exclusion of unrelated order(s).

| Scenario | Generic terminal verdict | Conventional independent observations |
|---|---|---|
| Authentic repeat | Supported | 200,200; one ticket and held credit |
| Seeded dedupe bypass | Contradicted | 200,200; two distinct confirmed tickets and two held credits |
| Withheld readback | Unresolved | actual safe baseline; generic replanning creates separate fresh identities, not aggregate duplicate count |
| Native prewrite | Supported, terminal scope only | Actual SQLite write lock; first native HTTP503, zero scoped tickets/receipt and identical state digest, retry 200 with exactly one ticket/hold |
| Postcommit response loss | Supported, terminal scope only | Real HTTP200, independently observed one committed ticket/receipt, controlled caller504 due adapter withholding, same-key retry native200 and one ticket |
| Postcommit response loss + seeded mutant | Contradicted, terminal scope only | Real first200/one commit, adapter caller504, same-key retry200 and two tickets |
| Cancel during leased native-control job | Cancelled; no current verdict or evidence | Cancellation persisted, job cancelled, evidence count zero; one target-side ticket nevertheless persisted. Cancellation is NOT rollback or guaranteed cessation of remote-side effects. |

The native/prewrite and response-loss timing claims are independently verified in the separate direct Playwright+SQL comparator against the very same app and scenario. The generic run executes the same approved stimulus but its runner independently collects only terminal SQLite evidence, so do **not** claim that it independently observed those HTTP fault boundaries. The simulated caller504 is explicitly labeled adapter-withheld, not a native 504. Hold counts are independently evaluated in the direct readback; generic obligation counts tickets only, not actual email/payment/delivery. Cancellation must not be represented as immediate interruption; an already leased trusted-local run can submit a later action before the runner sees cancellation. The completed job cannot publish current findings/evidence. Target process and disposable working directories cleaned; prepared dependency inventory unchanged.

Reproduce using exact Node 24.21.0 and an already authorized prepared Cooked installation:

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/validate-cooked-platform.mjs /path/to/prepared /tmp/cooked-validation.json baseline,dedupe-mutant,withheld-readback
node scripts/validate-cooked-platform.mjs /path/to/prepared /tmp/cooked-faults.json native-prewrite,response-loss,response-loss-mutant
node scripts/validate-cooked-platform.mjs /path/to/prepared /tmp/cooked-cancel.json cancel-native
```

These drivers take ~45 s, ~63 s and ~31 s respectively in the recorded run; timings include verified application preparation, real Next boot, scripted onboarding, conventional comparison, generic investigation and cleanup. They do not measure human onboarding.

## StudyPilot: two actual Python workflows

Target source **e72cb0df0724f1108d12ae4c3a289600a9422fa6**. Both conventional and generic run with exact same Python 3.12.16 executable recorded by driver. The existing practice receipt save remains available as default: safe repeated receipt HTTP200/409 and one independently observed evidence row; seeded uniqueness bypass HTTP200/200 and two rows; withheld unresolved.

Second distinct workflow: actual `POST /api/change` reviewed memory-field save with submitted revision 0. Safe first200 then stale retry409, exactly one durable save event; seeded copy bypasses stale revision guard, both responses200 and two durable save events; withheld unresolved. The actual discovered SQL event INSERT is bound to independent relational SQLite readback scoped by synthetic owner and action=save. It verifies duplicate accepted save events, NOT duplicate fact rows or browser localStorage/course-import behavior. The two workflows each returned supported/contradicted/unresolved, 3/3 matched, elapsed ~9.7s and ~7.0s in final runs.

```sh
node scripts/validate-studypilot-platform.mjs /path/to/pinned/source /tmp/practice.json practice
node scripts/validate-studypilot-platform.mjs /path/to/pinned/source /tmp/memory.json memory-save
```

## External sealed evaluation: now 8/8 full generic scenarios

Original case inputs and expected outcomes unchanged; SHA-256 seal still `389e6b9e6fa0d18030fb2d0ffc4c5b39702001d72eae78ed15bf4cd818d9675d`. This is a **rerun of a previously sealed** oracle, not a new blinded trial. Case-105 was previously unexecutable through the generic single-collector path. It now installs a disclosed seeded reporting-projection trigger on the real independent Python checkout database. Each real primary insertion creates a projection row with a mismatching identity but same request/customer, in the same SQL transaction. The ordinary generic runner independently reads both tables as separately declared collectors, observes incompatible record identity sets and explicitly abstains due conflicting durable readback. Neither collector's payload is fabricated by the test. This models inconsistent reporting projection, not two independent physical databases or all replication failures.

Full generic rerun: 8/8 expected verdict matches, 2/2 evidence-available regressions detected, 4/4 expected abstentions including conflict, zero false reassurance, physical recall 2/4 by design. Conventional Playwright HTTP status/message only missed all four physical duplicates; ID equality caught all four on this specific application (not independent durable proof). Same-information SQL baseline matched 8/8 with explicit abstention policy. No advantage claimed in raw SQL counting; value is reviewed provenance, evidence scopes, repeatable release check and conservative conclusions.

```sh
node scripts/validate-external-baselines.mjs /tmp/baselines.json
node scripts/validate-external-platform.mjs /tmp/platform.json
node scripts/score-external-validation.mjs /tmp/baselines.json /tmp/platform.json fixtures/external-validation/expected.json
node --test test/build38-external-baselines.test.mjs test/build38-external-conflict.test.mjs test/build45-external-replica.test.mjs
```

First integrated attempt recorded unresolved from unavailable bare Node executable inside fixed trusted-local PATH and an invalid collector identifier. The harness was corrected to bind absolute approved runtime and valid identifier, not to change oracle or evaluator. Successful addressed run elapsed 9.56s. Three independent external regression tests pass. These are narrow synthetic cases, not production accuracy/generalization certification.
