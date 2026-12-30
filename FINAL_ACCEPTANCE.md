# FINAL ACCEPTANCE · After the Click release candidate

> **Builds 41–48 local review candidate:** see [integrated independent acceptance](docs/campaign-41-48/ACCEPTANCE.md). New review branch is not deployed; previous evidence is historical.

> Historical Build 33 acceptance snapshot. For the subsequent **local** hardening candidate, see [Builds 34–40 independent acceptance](docs/campaign/BUILD34-40-ACCEPTANCE.md). The earlier deployment state below has not been re-promoted.

**Accepted revision: `dc25bd9` on `product/next`** (pushed to origin).
**Verification: fresh clone at the same SHA — 284 tests · 277 pass / 0 fail / 7 skipped.**

## P0 acceptance (all established)

| Criterion | Evidence |
|---|---|
| No decisive verdict from the wrong execution scope | `test/campaign-investigation.test.ts` strict-scoping suite; the atc-eval-5 fallback removal |
| No false upper-bound support from incomplete evidence | one witness in a partial read = unresolved; two distinct witnesses refute from any read |
| No duplicate jobs from concurrent advancement | checkpoint compare-and-swap; 5 concurrent advances → 1 job, 1 step |
| Polling consumes no investigation steps | 10 polls → 0 steps; slow-but-successful experiment completes |
| Cancellation cannot be overwritten by late completion | guarded terminal writes; late runner completion refused (regression test) |
| Actual application revision identity is verified | execution bindings pin revision digests; mismatch → unresolved |
| Sample fixture never silently substituted | missing binding → explicit stop; sample only for flagged sample projects |
| Evidence withdrawal invalidates current findings | supersession with reason; registry + reports mark it |
| Stable competition deployment unchanged | no promotion; `aftertheclick.vercel.app` untouched |

## Build 29 correction (P0, external validation corrected)

The Build 25 Cooked duplicate-regression claim was an **attribution error**:
the driver read global pickup state and counted an order from a previous
experiment process (different owner identifier). Corrected contract
(`fixtures/attribution-filter.ts`): owner-scoped delta, pre/post state,
exclusions listed. Corrected rerun: **unmodified Cooked is supported**
(1 attributed record; retry returned the same ticket — the application has
genuine request-scoped idempotency). Labelled seeded mutant: **contradicted,
2 records** — the apparatus detects real violations. Contamination negative
control is a permanent test. Full detail:
`docs/campaign/COOKED_EVIDENCE_CORRECTION.md`.

## Build 33A registry and comparison correctness (all fixed + regression tests)

1. Comparison identity: predicate + effect binding + operation must all
   match; duplicate matches stay unresolved with a diagnostic.
2. Verdict selection: latest completed investigation, deterministic
   tie-break; cancelled/failed never contribute.
3. Withdrawal propagates to findings AND guidance verification status
   (superseded).
4. Identical revisions are a labelled self-check; unreviewed obligations
   make a comparison non-verifiable.
5. Guidance registry shows the actual user-facing wording persisted at
   import (migration 007) with exact file/line locations; staleness is
   computed against the latest revision (a reserved-word DDL defect was
   found and fixed during integration).

## Build 33B browser acceptance

12 Playwright journeys over the developer workspace (production auth
handlers, loopback-only demo session): landing/workbench, overview, project
creation, source import + discovery, guidance registry, obligation approval,
execution binding with consent, investigation launch, server-side
awaiting-runner state, mobile 390px overflow check, keyboard navigation —
**all pass**, with screenshots (`docs/campaign/evidence/screenshots/`).

## Verification counts (this exact candidate)

| Check | Result |
|---|---|
| Typecheck / lint / judge-web build | clean |
| Node suite (working tree) | 284 tests · 277 pass / 0 fail / 7 skipped |
| Node suite (fresh clone, same SHA) | identical: 277 pass / 0 fail / 7 skipped |
| Chromium suite | 31 passed / 6 skipped |
| Workspace browser journeys | 12/12 pass + 4 screenshots |
| Anonymous smoke | 7/7 pass |

## Deferred / blocked (honest)

- Google Sign-In: deferred (credentials exist in Vercel; `POSTGRES_URL`
  fallback now supported with documented precedence).
- `aftertheclick-next` deployment: handled by the authorized Vercel
  connector — see `DEPLOYMENT_HANDOFF.md`.
- Cooked fault-injection cases (native 503, response loss): require an
  in-application fault schedule — documented, not run.
- StudyPilot: blocked (no authorized checkout resolvable here).
- Containerized runner isolation: not implemented (documented residual
  risk; env allowlist + credential separation are tested).
