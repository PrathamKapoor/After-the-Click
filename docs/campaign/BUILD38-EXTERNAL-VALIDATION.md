# Build 38: independently authored external commerce validation

This is a separate synthetic Python stdlib HTTP and relational SQLite application, not Cooked, a replay, or the existing Node fixture. It uses an ordinary checkout endpoint that accepts request_id/customer/item/quantity and writes a purchase. Two implementations are selected by controlled runtime variant; these are not two independently deployed releases. There is no real commerce data or payment.

The eight scenarios were authored by an independent worker in commit ae362471c92c3f9fd10cede4cdb066bf60844c06. Expected outcomes were held in a separate private file, SHA-256 **389e6b9e6fa0d18030fb2d0ffc4c5b39702001d72eae78ed15bf4cd818d9675d**, before running the engine. The expected file was not shared with evaluator/collector implementers and the generic driver does not import it. It was disclosed after the first recorded run. Input variants themselves necessarily reveal what behavior they exercise; this is a small sealed synthetic assessment, not a statistically blinded field trial.

## Reproduce

Requirements: Node 24, Python 3, pinned npm deps. Run from the checkout:

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/validate-external-baselines.mjs /tmp/atc-external-baselines.json
node scripts/validate-external-platform.mjs /tmp/atc-external-platform.json
node scripts/score-external-validation.mjs /tmp/atc-external-baselines.json /tmp/atc-external-platform.json fixtures/external-validation/expected.json
node --test test/build38-external-baselines.test.mjs
```

The platform driver imports the **real** Python source, reviews the discovered SQL INSERT obligation, approves a revision-bound local binding, queues through the normal investigation API, leases and executes through the ordinary runner and obtains independently read scoped SQLite records. Stdlib Python route handlers are not automatically discovered; the reviewer explicitly authorizes the POST checkout endpoint and provides the readback table, key and customer scope. The platform generates the correlation key. The child stimulus only reports HTTP observations; its stdout is not durable authority. The automatically proposed INSERT obligation is exactly-one (duplicate resource); for these accepted valid checkouts, that is equivalent to at-most-one duplicate detection. Invalid requests exit the stimulus nonzero; the engine abstains rather than proving absence.

The baseline actually uses Playwright APIRequestContext (status and success message, then a stronger comparison of returned IDs) plus a separately parameterized, read-only direct SQL query. The oracle counts physical scoped rows independent of evidence withholding. The SQL fair baseline abstains when the corresponding evidence mode is not full, which is a conventional authored policy, not an automatic benefit unique to ATC. A database query and code can assert the same expected outcome.

Collector absence is modeled by a deliberately nonexistent read-only database path; stimuli still run and the evaluator abstains. Withholding uses no authorized collector. Conflicting independently authoritative observations cannot presently be expressed through the single-collector binding, so this case is explicitly **not executed** in generic integration; evaluator-level conflict regressions are separate evidence. The baseline records its physical SQL result and expected information-limited abstention.

## First integrated run

Combined isolated checkout: 287d1e2 (evaluator, security, and collector changes cherry-picked independently). Seven of eight cases exercised the actual pipeline, every exercised verdict matched the sealed oracle. Two safe controls supported, two observable duplicate regressions contradicted, three missing/invalid/unavailable cases unresolved. One conflicting-readback case was not executed. No false reassurance in exercised cases. Evidence-available decisive precision and recall were 2/2 each; physical regression recall 2/4 (the two other defects were withheld/unavailable), and correct abstention 3/3 among exercised expected-abstention cases. This is narrow fixture coverage, not a claimed accuracy on real applications.

The status/message-only baseline missed all four physical duplicates. ID comparison detected all four **on this particular application**, where duplicates return different IDs; this does not prove persistence independent of HTTP. Same-information SQL baseline matched 8/8 by following the predefined availability policy. Unrestricted physical SQL identified all four physical duplicates. Therefore ATC's potential value is workflow, scope, evidence/approval provenance, and explicit abstention, not more accurate counting than SQL.

Record timings from the per-case JSON output. Setup and scripted onboarding time are machine measurements; they do not measure human learning or onboarding time. The test is local and disposable; no hosted deployment, model provider, application external network, or account credentials are needed.

A dedicated evaluator-boundary regression additionally exercises case 105 using actual read-only SQL snapshots before and after the external application transaction. It deliberately presents the stale zero-count snapshot as a second complete terminal observation against the genuine one-record snapshot; the evaluator abstains. Run `node --test test/build38-external-conflict.test.mjs`. This does NOT resolve the product's missing generic multi-collector capability, nor mean eight full generic workflows were executed.
