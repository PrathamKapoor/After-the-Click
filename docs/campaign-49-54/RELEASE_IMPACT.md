# Build 51 — release impact intelligence

## Local reproduction

```sh
node scripts/atc-impact.mjs /path/to/local/repository BASE_REF CANDIDATE_REF review.json impact.json
node scripts/verify-impact-fixture.mjs /tmp/impact-oracle.json
node --test test/build51-release-impact.test.ts
npm run typecheck
```

`review.json` is either an array or an object with `obligations`, optional `candidateObligations`, `mode` (`full`, `impact`, `selected`) and `selectedIds`. Each reviewed row has `id`, `wording`, `operation` (e.g. `POST /checkout`), repository-relative `sourcePaths`, exact `reviewedRevision` commit ID and optional `verificationHistory` strings. Explicit candidate review changes are not assumed from source changes. The CLI resolves literal branch/tag/SHA references to immutable commit IDs and reads Git tree/blob objects. It never checks out or runs imported source; no arbitrary Git revision operators/options, shell, remotes, diff driver, or filesystem traversal. File text and total tree reads are bounded; opaque changes cannot support a selective omission. The local CLI takes an explicitly trusted repository root; a hosted web endpoint must never accept arbitrary paths.

## Interpretation

Graph nodes retain their static, inferred, reviewed or unknown classification. Edges connect changed source files and top-level symbols to discovered candidate routes, interactions, persistence/queue/external call sites, possible user wording, reverse static import dependencies and reviewed source anchors. `siteChanges` distinguishes removed and introduced discovered candidate sites. Historical references are retained but stale links do not establish current observations. Static paths are not runtime proof; the report does not return a behavioral verdict. A reviewed mapping at the baseline is a historical anchor, not automatic approval for a changed candidate.

Conservative fallback to full is used for incomplete inventories, opaque executable sources, unknown dynamic dependencies, changed shared schema/config, middleware/mount changes, unsupported changed file types, renames, changed/removed reviewed obligation definitions, stale or missing anchors, a changed executable file with no reviewed path, or path-analysis budget limits. Only known source paths are analyzed; arbitrary framework dependency injection, reflective loading, runtime-generated routing, JS aliases and unsupported language graphs can require full verification. Review exact candidate before execution. The selected mode never silently labels omitted obligations passing: every omission is a non-execution record. Full mode overrides selection if uncertainty requires it.

## Controlled validation

- Tests cover unchanged and documentation-only source; independent route changes, shared static utility, changed wording, route replacement, queue publication, retry/key/payload changes, schema and reviewed configuration changes, missing/removed/stale anchors, dynamic dependency fallback, explicit selection, immutable Git references and exact-blob moves. No arbitrary imported code is executed by the analyzer.
- `verify-impact-fixture.mjs` creates known synthetic source and two isolated SQLite effects, reads exact known local Git revision files and executes only those generated fixture functions as an independent oracle, then compares full vs selected. A seeded checkout regression changes one persisted count from 1 to 2 while the refund count stays 1. The documentation-only pair has an existing checkout contradiction in both revisions and deliberately omits both obligations as **not executed**, not passing. Output contains actual elapsed times, relevant obligations retained, incorrectly excluded relevant obligations, and selection trace. Single controlled observations are not statistical speedup claims; do not advertise broad coverage or compute savings based on this fixture alone.

## Independent false-omission controls

A package self-reference via `package.json` `exports` (bare import), Git executable mode-only change (identical blob), and runtime-loaded Markdown were independently reproduced as false omissions against the initial analyzer. The corrected version treats unresolved bare imports (excluding explicit `node:` modules) as incomplete dependency coverage; includes Git tree object mode/type in path identity; follows literal relative URL resource references; and limits documentation exemptions to conventional known documentation paths where runtime resource loading or unresolved dependency uncertainty is absent. These changes intentionally reduce selectivity when a project crosses unsupported boundaries. All three frozen independent controls were rerun.
