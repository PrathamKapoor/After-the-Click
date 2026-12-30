# Build 38 — StudyPilot repeat-save validation

## Scope and exact source

StudyPilot revision [e72cb0df0724f1108d12ae4c3a289600a9422fa6](https://github.com/PrathamKapoor/StudyPilot/tree/e72cb0df0724f1108d12ae4c3a289600a9422fa6). Its hosted course progress uses browser localStorage in `webchat/src/course.js` (not SQLite); this is **not** a claim about the hosted course, calendar, browser storage, authentication, or model. The real separate local Python learning service persists practice evidence in SQLite. That is a supported collector integration.

The actual routes in `server.py` create a synthetic learning fact, grade an AVL-rotations answer and generate a signed save receipt. `POST /api/practice/save` verifies the receipt; `carry.py:208` inserts the evidence, and the schema's `receipt TEXT UNIQUE` prevents a duplicate. A duplicate save in the unchanged service returns 409; the first returns 200. This tests the narrower durable-count promise, **not** equal HTTP responses, exactly-once delivery, or browser course progress.

## Reproduction

```sh
git clone https://github.com/PrathamKapoor/StudyPilot.git /tmp/studypilot-validation
git -C /tmp/studypilot-validation checkout e72cb0df0724f1108d12ae4c3a289600a9422fa6
npm ci --ignore-scripts --no-audit --no-fund
node scripts/validate-studypilot-platform.mjs /tmp/studypilot-validation /tmp/study-result.json
node --test test/independent-sqlite-rowid.test.mjs
```

The adapter copies only exact Git blobs of the needed local Python service modules to disposable directories; it rejects an unexpected source revision. No actual learner data, cloud API calls, hosted OAuth, real credentials, or remote modification. Every variant has a fresh isolated database and a distinct synthetic learner ID. The generated correlation key is the owner; the explicit fixed scope is the practice field. The driver performs the real grade and twice-save HTTP workflow on loopback and never emits durable rows. Separate runner SQL readback selects the real evidence table's approved implicit row identity. The collector reads only identity, and rejects shadowed rowid, views and WITHOUT ROWID. The actual Python SQL INSERT is discovered by the generic source scanner; the driver selects its exact source line, approves the associated duplicate-resource obligation, registers a binding, creates an investigation, and advances the real runner through the generic API. No app-specific verdict bypass exists. Standard-library HTTP route-path recognition is not automatic; mapping to the actual POST route is explicit.

The mutant changes only the copied `carry.py` schema text `receipt TEXT UNIQUE` to `receipt TEXT`; no changes to StudyPilot itself. Withheld evidence uses the original revision and an untrusted/no-primary collector declaration. The conventional baseline independently runs the same actual HTTP operations and read-only SQL count in a separate isolated directory. Its statuses are preserved as telemetry only, not supplied to the ATC evaluator.

## Observed run

Linux, Node 24.24.0, Python 3.12.16; total elapsed 9.061s. All three generic investigations completed:

| Variant | Separate HTTP result | Separate scoped SQL count | ATC verdict | Generic counted rows |
|---|---|---:|---|---:|
| Actual baseline | 200 then 409 | 1 | supported | 1 |
| Local duplicate-receipt mutant | 200 then 200 | 2 | contradicted | 2 |
| Withheld primary readback | 200 then 409 | 1 | unresolved | none |

Measured prepared-script onboarding elapsed 0.928s, 0.280s, 0.125s. Generic investigation elapsed 1.079s, 1.136s, 2.456s. Conventional direct HTTP/SQL elapsed 0.684s, 1.161s, 0.773s. These are one run on a prepared adapter; they do not measure manual developer onboarding or establish superiority. Generic validation added approval, scope binding, evidence provenance, findings and abstention; simple independent SQL is a fair lower-complexity comparator for the count.

Before adding true implicit rowid projection, this application correctly abstained, because `SELECT *` does not expose StudyPilot's implicit rowid; reusing receipt as ID would hide the seeded duplicate. After the minimal rowid collector improvement, the unchanged application and mutant were correctly distinguished. The collector's two added tests and original independent collector test passed (3/3). This is a targeted nonblinded real-project validation, not the separate blinded external evaluation or real deployed customer use.
