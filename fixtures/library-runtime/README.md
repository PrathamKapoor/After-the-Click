# Library reservation runtime transfer

This executable fixture exercises a third workflow through a standalone loopback HTTP route, a lending service and dedicated SQLite storage. It is separate from the static-analysis input under `fixtures/source-analysis/library`.

Run `node --test test/library-runtime.test.ts` from the repository root. Set `BUILD03_LIBRARY_EVIDENCE=1` to regenerate sanitized runtime evidence at docs/evidence/test-results/library-runtime.json (generated locally; not a retained file in this source package).

`POST /reservations` accepts a synthetic item and request key. The first attempt returns a controlled 504. One retry with the same item and key can return a 200. The service can commit, stop or pause the original so the test can distinguish the different durable results behind the same retry receipt.

SQLite reserves a copy by atomically decrementing inventory and recording a unique reservation. A second write stores the independently keyed pickup notice. Both releases reuse the reservation. Library-L1 also reuses the pickup notice. Library-L2 uses an attempt-scoped pickup key, so both successful attempts can queue a notice. This fixture observes enqueueing. Pickup and notification delivery remain unknown.

The Node test compares direct SQL counts with the separate [oracle](outcome-oracle.json) and passes normalized runtime evidence to the existing evaluator. The oracle was set before runtime code and pins the evaluator SHA-256. The test exercises 24 fresh databases and checks unresolved pre-retry evidence, race ordering, stock conservation, retry identity and expiry. All databases created by the test use a temporary directory and are removed.

This is an internal transfer check. The synthetic conditions and expected outcomes were authored locally. External validation and human setup effort remain pending. The historical measured authoring interval was recorded in docs/evidence/benchmarks/library-adaptation.json; that artifact is not in the supplied source or checked device transfer, so no reproduction of that historical measurement is claimed.
