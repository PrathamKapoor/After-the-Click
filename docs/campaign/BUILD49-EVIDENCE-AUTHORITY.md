# Build 49 evidence authority hardening (Stream A)

Baseline `b7a5bcd`. Current platform evaluator `atc-eval-7`. Historical verdicts are not rewritten. Current revision-bound evaluations require a matching source digest, run identity, and payload digest for each attributed record; absent, foreign or changed evidence is excluded. Legacy direct evaluator probes without explicit revision context retain their established semantics. The platform caller must establish expected and actual revision identities from the reviewed obligation and executed manifest, not infer either from submitted evidence.

- Response evidence must be independently collected and scope-bound. Every successful original/retry pair must identify its operation, correlation key and successful HTTP status; merely repeating response IDs with zero durable records cannot establish an original durable outcome. A persisted record alone cannot establish exactly-once terminal delivery. Count-bound duplicate-resource remains distinct from exactly-once delivery.
- Evidence citations for current verdicts are causal: response observations are relevant for retry equivalence or an explicitly attributed trigger when a complete read sees zero rows; count-only decisions do not depend on an unrelated observed response. An unknown trigger is not explicit non-applicability. Withdrawal of cited evidence supersedes the current verdict, preserving historical results.
- SQLite readback accepts only ordinary main-schema durable tables, not views which can synthesize or suppress rows, nor virtual/shadow tables. Declared text correlation/owner comparisons are binary and exact even under a column's case-insensitive collation. Numeric-only scope needs a distinct explicitly reviewed collector mapping. Identity fields must be nonempty exact strings or safe integers. Implicit SQLite rowid remains supported for ordinary tables where unshadowed.
- Identical physical query declarations with different collector labels are not independent mappings. The declaration parser rejects ambiguous/malformed extra correlation parameters and only accepts literal `127.0.0.1` HTTP origins with explicit ports. Different spelling of a filesystem path is not an independently verified distinct physical source; operator/runner target review is still required.

## Reproduction and evidence

New negative regressions first failed on the baseline, including cross-revision/run provenance, mismatched nested response attempts, exactly-once delivery from a single record, fabricated SQL view, and duplicate collector aliases. The new tests distinguish unavailable/withdrawn evidence from a positive or negative count and preserve unaffected independent evidence.

Executed in isolated Stream A worktree (Node test runner):

```
node --test test/build49-evidence-authority.test.ts test/build34-platform-evaluator.test.ts test/build42-multi-collector.test.ts test/independent-sqlite-collector.test.mjs test/independent-sqlite-rowid.test.mjs test/independent-http.test.mjs
```

20 passed, 0 failed, 0 skipped. Original 11 adversarial regression assertions plus the independent bounded count oracle (360 cases) unchanged except relocation of import paths: 11/11 and 360/360. Exact logs are collected in campaign evidence directory under Stream A. Standalone initial typecheck was blocked by missing lockfile-installed `tsc`; root integrated typecheck belongs to final acceptance. These are real local SQLite/HTTP fixture and deterministic evaluator tests, not a claim of production execution, live PostgreSQL, external delivery support or independent source attestation beyond the specified manifest identity.
