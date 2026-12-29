# Architecture and evidence boundaries

## Comparison contract

```text
reviewed promise + chosen release pair + exact failure schedule
  → isolated execution for each declared repetition
  → independent persisted-state readback + scoped trace
  → shared obligation evaluator
  → clause-level finding / unresolved
  → current evidence integrity check (local approval/export)
```

Builds A/B/C are controlled Workshop variants. They model different deduplication policies; they are not independent production services. Response-loss and delayed-commit schedules test fault boundaries explicitly. The evaluator uses complete or partial observations with a three-valued evidence domain. A response timeout or success alone is not proof of an effect. A queued job is not proof of delivery. A verdict refers to the executed release pair, configuration, scenario, and reviewed obligation only.

## Full local workspace

```text
Browser → Node HTTP server → isolated SQLite execution ledger
                         ↘ reviewed obligation comparison → clause and evidence links
                         ↘ optional pinned Cooked runner → independent read-only SQLite observation
```

The TypeScript server uses Node's built-in SQLite API. Its loopback operator interface serves synthetic comparisons, review and saved results. `PORT` selects the listener, `DEMO_DIR` selects the SQLite workspace, and `COOKED_SOURCE_DIR` selects a separately verified external installation. The server initializes storage when the directory is empty. Retain the whole data directory for operator persistence across restarts.

Historical evidence and current verifiability are distinct: if required raw ledger records are missing or changed, an old observed result must not qualify as a current verifiable finding or justify a new approval. Do not confuse a digest of local evidence with independently authenticated or signed storage. Unique declared repetition coordinates, scoped record identity and terminal observations are part of the coverage boundary.

For a restricted local judge workspace, set `JUDGE_MODE=1`, an absolute writable `DEMO_DIR`, and `PORT`. The judge can use Workshop and view recorded Cooked evidence. Live external execution, imports and source analysis are operator functions. Judge sessions isolate visitors and require a fresh session after restart. `/health` is the readiness check. This local judge namespace is not production authentication. A separately deployed stateful operator backend would need a trusted reverse proxy, private backend listener, authenticated authorization, protected persistent writable storage and exact HTTPS origin configuration. Do not expose it as the public stateless demo.

## Stateless public judge interface

```text
React + TypeScript static UI (judge-web)
  → same-origin /api/compare
  → shared TypeScript evaluator + two isolated RegistrationRun ledgers
  → response containing executed parameters, outcome, records, trace and scope
  → cleanup disposable data
```

The deployable wrapper is versioned separately from the full local server. It does not host the private persistent workspace, a live Cooked checkout, operator approvals or external side effects. An executed parameter snapshot (not the currently edited form) determines the result labels. Changed controls invalidate the visible association with older results; a stale network response must not overwrite a newer run. Where trusted readback is deliberately withheld, the response must not imply that missing durable state was observed.

The version endpoint and deployment metadata establish source/build identity. The result receipt is a scoped execution-time artifact, not proof that ephemeral storage is available for subsequent inspection on Vercel. The public Cooked recording is clearly separate, pinned to the isolated source revision documented in [COOKED.md](COOKED.md), and contains no live customer data.

## Reproduction and limits

The current production alias is linked in the README. Build and verify the branch-local wrapper before deployment; branch changes alone do not prove the alias was updated. Vercel invocation limits, runtime and exact deployed revision are independent verification items. Read [verification scope](VERIFICATION.md) before reporting results. Neither fixture agreement nor successful reproduction of a deliberately seeded mutation demonstrates generalized release-verifier accuracy.

## RC.3 judge and developer boundaries

- The public comparison route accepts a bounded, versioned Workshop request. Its peer validates the exact request, the returned scope and provenance, the actual per-run observations and deterministic clause evaluation before rendering or exporting. The canonical receipt establishes snapshot integrity within the declared authority.
- Local engineer comparisons seal independent SQLite evidence alongside a bounded execution inventory. Historical evidence and current source freshness are checked separately. Source or dependency drift, missing ledger data and legacy unbound seals prevent current approval.
- The public Library replay runs the same evaluator on a bundled sanitized capture. It can expose recorded readback through a bounded, effect-scoped check. Cooked stays a labeled recording in the hosted UI. The operator server binds to loopback and its account names are synthetic identities.
- The portable CLI accepts a reviewed and bounded JSON transport. Imported telemetry alone cannot establish persistence. Portable receipt authentication is conditional on an independently trusted digest or signing key.