# Worker ledger

Persistent record of who did what. This campaign runs with the authorized
orchestrator/worker split; entries are appended per work unit.

| Date (UTC) | Worker | Task | Result |
|---|---|---|---|
| 2026-12-29 | Orchestrator (Kilo / GLM flash) | Repo survey; confirmed stable commit `edab464` in `atc-release` checkout; baseline 188 pass / 0 fail / 7 skipped; created `product/next` worktree | Done |
| 2026-12-29 | Orchestrator | Auth library evaluation against installed `better-auth@1.7.32` source (Google provider PKCE + ID token verification verified; Kysely adapter + node-sqlite dialect verified end-to-end) | Done → D1 |
| 2026-12-29 | Orchestrator | Database selection (Neon Postgres via Kysely; SQLite for tests/local) | Done → D2 |
| 2026-12-29 | Orchestrator | Build 13 vertical slice: platform db layer, Better Auth config, workspace entities + authz, Vercel functions, judge-web UI (sign-in, workspace panel), 20 new tests, migration script, setup guide | Done |
| 2026-12-29 | Orchestrator | Verification: typecheck 0 errors, lint clean, 208 pass / 0 fail / 7 skipped, 31 browser tests pass, 7/7 workspace smoke checks pass | Done || 2026-12-29 | Orchestrator | Build 14 slice 1: lexer-based source discovery engine (JS/TS + Python), snapshot identity, import endpoints with budgets/traversal/cross-user guards, prompt-injection resistance, discovery UI, migration 003 | Done |
| 2026-12-29 | Orchestrator | Verification: typecheck clean, 219 pass / 0 fail / 7 skipped, judge UI rebuilt, 7/7 smoke checks pass | Done || 2026-12-29 | Orchestrator | Phase 1: PostgreSQL dialect acceptance + live harness (f3bd3ef) | Done |
| 2026-12-29 | Orchestrator | Phase 2: TypeScript AST discovery + adversarial review + precision/recall (ac26fbc) | Done |
| 2026-12-29 | Orchestrator | Phase 3: GitHub repository connector with safe tarball extraction (14aedd4) | Done |
| 2026-12-29 | Orchestrator | Phases 4-6: mappings + runner control plane + collector SDK (35b5cc3) | Done |
| 2026-12-29 | Orchestrator | Phase 7: Cooked generic-pipeline integration against the real public repo (e6a6e1a) | Done |
| 2026-12-29 | Orchestrator | Phase 8: lifecycle product experience (de16dcd) | Done |
| 2026-12-29 | Orchestrator | Verification: 249 Node tests, 31 browser tests, 7/7 smoke, real-repo integration run | Done |
| 2026-12-29 (completion campaign) | Orchestrator | Investigation engine: obligations, atc-eval-3, full lifecycle, retry-probe target, reports (8d515ab) | Done |
| 2026-12-29 (completion campaign) | Orchestrator | Investigation timeline UI + local no-auth demo driver (abc4717) | Done |
| 2026-12-29 (completion campaign) | Orchestrator | Verification: 255 Node / 31 browser / 7 smoke; mutant detected (contradicted); demo 1.0s no-auth | Done |
