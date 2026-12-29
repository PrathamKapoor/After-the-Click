# COOKED EVIDENCE CORRECTION (Build 29)

## What was claimed in Build 25

`docs/campaign/evidence/cooked-real-execution.json` reported "two distinct
Confirmed orders from the repeated booking" and was characterized as
contradicting a retry-safety obligation.

## Why that claim was not adequately established

The delivered evidence contains **two orders with different owner
identifiers**:

| Order | Owner prefix | Origin |
|---|---|---|
| `19e00e9d…` | `5fe27686…` | an earlier experiment process (its own device session) |
| `34d71019…` | `7672ac10…` | the capture run's device session |

The experiment driver read **all orders from the global pickup state**
(`state:pickup:v1`) instead of selecting records belonging to the
investigated identity. The store is global across device sessions, so the
second capture counted an order created by the first capture's separate
device. The two HTTP attempts of the actual investigated session returned the
**same ticket id** (`31059cd0…`) — the retry returned the original outcome.

**The "duplicate regression" was an attribution error, not an application
defect.** The original evidence file is preserved unchanged; this correction
supersedes its interpretation.

## Corrected evidence (new runs, `cooked-corrected-execution.json`)

Collected with the corrected contract (`fixtures/attribution-filter.ts`):
pre-experiment state captured, post-experiment state captured, records
attributed by `owner == sha256(device identity)`, unrelated owners excluded
and listed, raw global observations preserved separately for audit.

Unmodified application, one device identity, initial + retry:

- Global store: 2 → 3 orders (2 unrelated pre-existing orders excluded)
- Attributed to the investigation: **exactly 1 record created**
  (`31059cd0…`, Confirmed)
- Both HTTP attempts returned 200 with the **same ticket id**

**atc-eval-5 verdict on the corrected evidence: `supported`**
(at-most-once) and **`supported`** for the idempotent-retry obligation
(response equivalence: both attempts returned ticket `31059cd0…`).

The application implements genuine request-scoped idempotency:
`src/lib/pickup-store.ts` guards every action with
`key = owner + ":" + request; if (!store.requests[key]) { … }` — replays are
no-ops that return the original state.

## Seeded duplicate mutant (labelled)

A temporary copy of `src/lib/pickup-store.ts` replaced
`if (!store.requests[key]) {` with `if (true) {` (idempotency registry
bypassed — modelled defect class), the application was restarted against a
fresh store, and the same experiment was executed:

- Attributed delta: **2 distinct orders** for the investigated identity
- **atc-eval-5 verdict: `contradicted`** with `countedRows: 2`

This proves the apparatus detects the violation when it genuinely exists.
The mutant was reverted (`git checkout`) immediately after the run; the
unmodified application is restored and verified.

## Current status of the Cooked fault schedule

| Case | Status |
|---|---|
| Unmodified retry semantics (initial + retry, one identity) | **run — supported** |
| Seeded duplicate mutant | **run — contradicted** |
| Unrelated-customer contamination control | **run — excluded correctly** (2 unrelated orders in store, 0 attributed) |
| Evidence-withdrawal control | covered by suite (`test/platform-execution.test.ts`) |
| Native HTTP 503 before durable write | NOT RUN (requires an in-application fault schedule; the unmodified app's own 503 path cannot be triggered externally without modifying it) |
| Controlled post-commit response loss | NOT RUN (same prerequisite) |

The two fault-injection cases require running a labelled application copy
with an injected fault hook; the binding/runner/collector infrastructure for
them is in place and they remain the next authorized experiments.
