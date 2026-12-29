# RC.3 candidate

This release candidate adds the versioned judge exchange and scope validation, a recorded Library replay, a local portable CLI, and revised first-scroll proof. Release certification requires a Git-backed production deployment with the expected exact source revision, Node 24 runtime, successful CI, and signed-out browser checks. The source release candidate can be verified locally before that deployment.

## Data flow

```mermaid
flowchart LR
  G[Reviewed guide and release configuration] --> Q[Versioned request scope]
  Q --> F[Two controlled executions]
  F --> H[HTTP responses]
  F --> S[Independent SQLite readback]
  H --> E[Managed evaluator]
  S --> E
  E --> V[Validated verdict and snapshot receipt]
  V --> U[Judge workbench and export]
```

## Release changes

- Workshop requests bind a UUID and generation to the complete request, guide, releases and evidence scope. The same portable evaluator runs on the server and verifies the browser snapshot. A corrupt or mismatched result clears the current state and export.
- The local engineer records bounded source, dependency and runtime provenance along with the evidence seal. A legacy seal, changed source or unavailable ledger cannot approve or export a current comparison. Authentic historical findings remain visible with their scope.
- The recorded Library reservation uses a standalone loopback route with separately queried SQL. The browser can switch scope, adjust the typed pickup notice maximum and inspect evidence within a budget. The Cooked recordings retain their historical source pin. The current candidate has no fresh Cooked run without an authorized local fixture.
- The portable CLI ingests reviewed JSON, emits stable comparison output and verifies receipts. Use separately trusted evidence, a digest or a detached signature according to the required trust boundary.

## Verification and limitations

- [Local verification and test inventory](VERIFICATION.md)
- [Deployment, identity, and rollback](JUDGE-DEPLOYMENT.md)
- [Benchmark methods, denominators, and limitations](BUILD-10-STUDY.md)
- [CLI and CI adoption](PORTABLE-CLI.md)
- [Public and local architectural boundaries](ARCHITECTURE.md)
- [Third-party notices](NOTICES.md)

The standalone replay fixture and measured regressions are synthetic. They establish tested behavior under the declared scopes. Independent external benchmark and human reader results remain pending. The public handler uses instance-local admission control. The operator uses local synthetic identities and keeps persistence on loopback.
