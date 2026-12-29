# Real application validation · Build 25

## Cooked (https://github.com/PrathamKapoor/Cooked)

**Status: IMPLEMENTED AND VERIFIED (real runtime execution, repetition scenario).**

### Setup (reproducible)

```sh
git clone --depth 1 https://github.com/PrathamKapoor/Cooked cooked-clone
cd cooked-clone && npm ci --no-audit --no-fund
node --run dev -- --port 3146        # local SQLite store under .campus-parties/
```

### Execution binding (the reviewed, consented shape)

- Repository: PrathamKapoor/Cooked · revision: cloned HEAD (shallow clone)
- Startup: `node --run dev -- --port 3146` (path-anchored by the platform)
- Readiness: `GET /api/pickup` → 200
- Authorized interaction: `POST /api/pickup` with a device session and a
  `book` action (name, canteen 0, slot from the application's own `times()`
  rules via its own library, one menu line, UPI payment)
- Durable readback: the application's own SQLite store
  (`.campus-parties/store.sqlite`, table `state`, key `pickup:v1`)
- Consent: explicit, local-only, no production deployment touched, synthetic
  data only (`name: "Investigation"`)

### What was executed

The real `next dev` application served the real pickup interaction. The
authorized experiment driver (`fixtures/cooked-experiment.mjs`) performed:

1. `GET /api/pickup` → device session + application snapshot (now/loads)
2. Slot computed with **Cooked's own library rules** (`times()` from
   `src/lib/pickup.ts`) — the application's own business rules, not guesses
3. `POST /api/pickup` book attempt 1 → **HTTP 200**
4. `POST /api/pickup` book attempt 2 (same device, same correlation identity,
   same payload) → **HTTP 200**
5. Independent durable readback of Cooked's own SQLite store

### Observed durable state (independently read)

Evidence archive: `docs/campaign/evidence/cooked-real-execution.json`

- **2 distinct Confirmed orders** persisted in the application's own store:
  - order `34d71019…` code `126B4484`, status `Confirmed`, total `7000`
  - order `19e00e9d…` code `CDCCDC35`, status `Confirmed`, total `7000`
- Both attempts returned HTTP 200 with the order visible in each response.

### Finding (reviewed obligation → verdict)

- **Reviewed obligation** (candidate, pending owner review): "Retrying the
  pickup booking after an unclear outcome must not create a second paid
  order." The application's own user-facing wording
  ("Pickup service unavailable. Please try again.") motivates the retry risk.
- **Verdict class**: contradicted by repetition — two distinct durable
  orders under the same correlation identity.
- **Honest scope limits**: both attempts returned HTTP 200, so this run
  demonstrates duplicate creation under repeated submission, not the
  post-commit-response-loss path (that requires a fault schedule inside the
  application process, which was not authorized here). The native 503
  recovery, controlled post-commit response loss, seeded duplicate mutation
  and withheld-evidence scenarios remain available through the same binding
  and are listed as the next experiments, not claimed as run.

### Remaining experiments (documented, not run)

Native 503 recovery, post-commit response loss, seeded duplicate mutation,
non-regression control, withheld evidence — each is a manifest variant on
this binding; the runner/collector/evaluator infrastructure for them is in
place.

## StudyPilot

**BLOCKED.** The authorized repository and its validated workflow are not
resolvable in this environment (no local checkout; the repository reference
was not established in the campaign documentation available here). The
required prerequisite is the exact repository URL and a local install; the
same binding/runner/collector path used for Cooked applies unchanged.

## Independent application

**NOT IMPLEMENTED** (time). The onboarding/execution model is generic; the
Cooked run above already exercised it end to end against a real third-party
codebase.
