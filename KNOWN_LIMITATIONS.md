# KNOWN LIMITATIONS · release candidate `dc25bd9`

## Execution isolation

The runner executes manifest argv with: environment allowlist (runner
credential and host secrets excluded), disposable work directories, per-step
and total timeouts, buffer caps, process-tree kill on timeout, and cleanup.
It does **not** run inside a container in this environment: a determined
manifest step could still touch host filesystem/network within the OS user's
rights. The hosted product never executes imported repositories; runner
execution requires explicit local consent and an approved binding. A
containerized runner configuration is the documented next step — no
sandboxing claim is made beyond the tested controls.

## Cooked fault schedule

Native HTTP 503 before write and controlled post-commit response loss
require an in-application fault schedule (modifying the application copy).
The unmodified-app repetition scenario, seeded duplicate mutant,
contamination control and withdrawal control were executed and verified.
StudyPilot remains blocked (no authorized checkout).

## Hosted authentication

Google Sign-In credentials exist but hosted sign-in was not exercised end to
end (deferred by campaign instruction). `POSTGRES_URL` fallback is now
supported and tested at the unit level; a live Neon connection was not
available on this machine, so hosted database connectivity remains to be
verified by the deployment step.

## Evaluation

atc-eval-5 is the platform evaluator; frozen v1/v2 remain authoritative for
their historical datasets. The registry's comparison verifies compatibility
by effect binding and operation, but fault-schedule identity is recorded in
bindings, not yet enforced as a comparison precondition.

## Operational

- Preview deployment verification (`aftertheclick-next`) is delegated to the
  authorized Vercel connector (see `DEPLOYMENT_HANDOFF.md`); local machine
  has no Vercel credentials.
- `main` consolidation is deliberately deferred until the deployment
  relationships are verified post-deploy.
