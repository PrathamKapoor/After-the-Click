# Build 55: from an unexecuted source snapshot to a scoped check

**Static proposals are questions, not results.** The CLI and workspace inspect only the selected files. A source line can suggest where to look; it cannot establish what happened. Every proposal starts as an editable draft with `bindingDraft.consent === false` and `sourceTrace.executionAuthorized === false`. There is no network call, repository checkout or target startup during discovery.

## Reproduce

From the repository root on Node 24, after the locked root install:

```sh
node scripts/atc.mjs discover fixtures/equipment-desk-55 package.json server.mjs desk.mjs panel.tsx
node scripts/verify-onboard-express.mjs equipment-desk-55 --trusted-local
node scripts/atc.mjs discover fixtures/independent-async-documents package.json server.mjs worker.mjs
npm --prefix fixtures/independent-async-documents ci --ignore-scripts --no-audit --no-fund
node scripts/validate-async-documents.mjs maintenance-results.json maintenance
node --test test/build55-source-trace.test.ts test/build55-impact-fallback.test.ts test/build43-onboarding-proposal.test.ts test/platform-execution.test.ts
```

The equipment desk is a new, self-authored synthetic application with no external dependencies, not an independently acquired or blind target. The server, aliased imported handler, durable loan table and illustrative client are separate selected modules. The client source is not a deployed frontend. The trace links form submission, matching literal POST, potential retry, imported handler, request identity, INSERT site and literal response, with file, 1-based line and SHA-256 anchors. It is not a control-flow proof. The workspace harness checks that its saved proposal exactly matches CLI output, starts with zero execution jobs, rejects an omitted obligation decision, then explicitly approves the obligation and authorizes a disposable loopback runner binding. Two requests with one key yielded 1 loan (supported), 2 after a deliberately seeded duplicate (contradicted) and 1 physically present with readback withheld (unresolved). Each mode checks a separate unrelated row is excluded. No claim about another application, production actor or hosted deployment follows.

## Nine-field comparison

The unchanged Build 54 maintenance harness uses a known, nonblind application. Its exact denominator remains endpoint, audit table, wording, row-ID column, correlation column, database filename, request correlation field, response outcome-ID field and method. For **each** of the four original variants (base, schema rename, wording change, route move), 9/9 suggestions matched the expected mapping, compared with 3/9 in the historical baseline. Per variant: 9 correct / 9 offered (precision), 9 offered / 9 requested (coverage), zero semantic corrections, six categories of manual runtime inputs and two approval actions. Do not report 36 new independent cases. All 12 original strategy × variant executions completed; comparator timings include machine-authored configuration and are not estimates of human time saved.

The source relationship is grounded in the literal route's write, DDL, explicitly referenced child process, and the worker's UPDATE on a matching table and SQLite filename. An identically named library or file is not a live identity proof. A partial snapshot missing the worker, different database filenames, multiple viable effects, unsupported aliases and dynamic registration can leave proposals unknown. The two configured runtime readbacks remain independent of the source analysis.

## Source and scope limits

- `sourceTrace.version: 1` adds a reviewed-obligation draft, source links, unknowns and manual requirements. Explicit timing, complete readback, tenant scope, request body, ephemeral port, runtime readiness and authorization must not be inferred from text.
- Known patterns: literal routes, named local ESM handler imports and aliases, transaction statements, simple SQLite DDL and chained prepared writes, literal success response shapes and explicitly referenced worker entry points. Computed imports, default/re-exported router chains, middleware, arbitrary control flow, dynamic SQL and transpiler-specific paths need manual inspection. A matching name in another file is not a mount.
- Missing or misspelled mapping/obligation decisions do not authorize action. A mapping for a superseded source cannot simply be reconfirmed; review a fresh mapping against the new snapshot. Historical results remain historical, not automatic permissions for new bytes.
- Filesystem reads, worker/process loading and ambiguous relative imports can conceal runtime dependencies. The impact selector now falls back to full verification when these coincide with executable changes. This sacrifices possible speedups to avoid false reassurance. A static omission is not a pass.
- The legacy 8-reference discovery test assumed an unbound variable in one ES module referred to another module's export. Its unchanged precision threshold first failed at 6/8 after correcting that assumption. The positive fixture now contains the actual import; a distinct negative keeps the original unbound shape and demands no mounted route. No expected case or threshold was removed. Raw initial and corrected results belong in Evidence/a.

Local developer controls are trusted synthetic equivalents, not Windows or hosted acceptance. See the integrated gate matrix and final revision in the outer release manifest.

### Current and historical review

The list endpoint exposes both `recorded_review_state` (what was decided about those bytes) and `review_state` (whether that review belongs to the current intake). A new source intake requires a new obligation review, including if original bytes later return. An already-completed historical investigation remains inspectable; it is not a new authorization. Missing/ambiguous latest snapshots and obsolete review attempts fail closed. Planning and the transaction that publishes the first runner job recheck current project, snapshot and digest. The independent review reproduced a stale approval before repair; after repair, the old source is labeled stale, its recorded approval remains, both old re-review and new investigation return 409, and a plan made before the change stops unresolved without a job.
