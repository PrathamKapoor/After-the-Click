# After the Click · Product Engineering Campaign (Builds 13–22)

Master plan for the `product/next` development branch, created from the verified
v1.0.0 stable commit `edab4647b76684500c78c22a3392e4e85698dac6`.

**Current extension:** [Builds 34–40 independent hardening and acceptance](BUILD34-40-ACCEPTANCE.md). Retain dashboards, agent features, domains, motion and enterprise functionality; no unverified production promotion.

## Invariants (apply to every build)

1. The stable release (`main`, `alt`, `aftertheclick.vercel.app`, deployment
   `dpl_8UT65BqH74yY4UxGmE2QnB7Y6K3G`) is never replaced by an unverified build.
   All experimental work deploys only to separate preview projects/databases.
2. Anonymous judge access is preserved unconditionally. Sign-in is optional.
   Unauthenticated visitors are never forced through onboarding.
3. Synthetic judge data never becomes production identity. The local operator
   account picker stays synthetic and is never connected to Google identities.
4. Every private resource is authorized at the server boundary
   (ownership or membership). Client-supplied workspace identities are never trusted.
5. Three-valued evidence semantics are preserved. The evaluator remains the
   authority; agents may plan and explain but never override semantics.
6. Stable product contract is re-verified continuously:
   anonymous demo, Workshop comparison, recorded Cooked, Library replay,
   evidence withdrawal/export, evaluator archives, portable CLI.

## Build sequence and current state

| Build | Focus | State |
|---|---|---|
| 13 | Google Sign-In + persistent workspaces | **In progress** |
| 14 | App onboarding + repository intelligence | Planned |
| 15 | Execution + collector infrastructure | Planned |
| 16 | Behavioural contract intelligence | Planned |
| 17 | Advanced verification engine | Planned |
| 18 | Autonomous investigation platform | Planned |
| 19 | CI/CD + release intelligence | Planned |
| 20 | Incident + support intelligence | Planned |
| 21 | Team platform + product experience | Planned |
| 22 | Security, scale, validation, release | Planned |

See `CURRENT_CHECKPOINT.md` for live state, `DECISIONS.md` for architecture
decisions (including the Build 13 authentication assessment),
`FEATURE_MATRIX.md` for capability status, `WORKER_LEDGER.md` for worker
attribution, and `HANDOFF.md` for the reproducible handoff.

## Infrastructure and cost policy

- Authorized Vercel infrastructure only; no new paid subscriptions.
- Development database: dedicated Neon branch/database via `DATABASE_URL`
  (owner action if credentials are missing; missing credentials are a localized
  setup prerequisite, never a reason to abandon unrelated work).
- Local tests use Node's built-in `node:sqlite` through the Better Auth
  Kysely adapter dialect; no cloud dependency for CI.
- No secrets in chat, logs or repositories. `.env` files are git-ignored.

## Gates per build

1. Acceptance criteria written before implementation.
2. Focused implementation behind feature flags where needed.
3. Independent review pass (separate worker/session where available).
4. Regression tests (full existing suite must stay green).
5. Relevant security tests (auth, isolation, injection, DoS boundaries).
6. Browser verification (Playwright) including anonymous journeys.
7. Architecture documentation updated.
8. Feature matrix updated.
9. Reproducible handoff with exact commands, exit codes, commit.
