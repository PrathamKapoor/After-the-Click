# DEPLOYMENT_HANDOFF · historical release candidate `dc25bd9`

> **Historical reference only.** This document records the Build 33 (`dc25bd9`) handoff for `aftertheclick-next`. Both existing sites (`aftertheclick.vercel.app` and `aftertheclick-next.vercel.app`) remain intact and unchanged. For Build 64/65 manual release, isolation, smoke, and rollback procedures, follow [docs/campaign-55-64/PUBLICATION-MANUAL.md](docs/campaign-55-64/PUBLICATION-MANUAL.md) and [docs/campaign-55-64/RELEASE-BOUNDARIES.md](docs/campaign-55-64/RELEASE-BOUNDARIES.md).

For the authorized Vercel connector (project **aftertheclick-next**,
`prj_AVNuP2RkiYfqjMjirP2mOCO9iSec`, team **hex-sembly**).

## What to deploy

- **Final accepted SHA:** `dc25bd9` (branch `product/next`, pushed to origin).
- Prior observed preview revision `26fa3db` is superseded by this candidate.

## Deployment settings

- Production branch for this project: `product/next` (never the competition
  project's `main`).
- Build command: existing project configuration (installs judge-web, builds
  the static demo, compiles `api/*.ts` Node functions with `src/**`).
- The `api/auth/[...path].ts` and `api/workspace/[...path].ts` functions
  require `includeFiles: src/**/*.ts` (already in `vercel.json`).

## Required environment variables

| Variable | Source |
|---|---|
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | already configured in Vercel (deferred sign-in) |
| `BETTER_AUTH_SECRET` | long random value (`openssl rand -base64 32`) |
| `DATABASE_URL` **or** `POSTGRES_URL` | the authorized Neon Next database; `DATABASE_URL` wins if both set (tested precedence, `src/platform/server-env.ts`) |
| `PUBLIC_ORIGIN` | `https://aftertheclick-next.vercel.app` |

## Migration (run once, non-destructive, idempotent)

```sh
DATABASE_URL="<neon-url>" node scripts/db-migrate.mjs
```

Applies better-auth core tables (library runner, refuses unsafe changes) and
workspace tables 002–007 idempotently. Never touches another database.

## Post-deploy smoke (verify the live revision before claiming success)

1. `GET https://aftertheclick-next.vercel.app/api/version` → JSON with
   source revision `dc25bd9…` (dirty-tree attestation absent).
2. `GET /` → signed-out judge demo renders and runs a comparison.
3. `GET /api/workspace/overview` → `401` JSON (never an open bypass).
4. `GET /api/auth/sign-in/social?provider=google` → 302 to Google (or a
   clear 503 auth-not-configured if OAuth remains deferred — never a fake
   login).
5. Sign in with Google → personal workspace provisions automatically.

## Rollback

Keep the previous production deployment (revision `bcd818d`) as the rollback
target; rollback is a Vercel redeploy of that deployment, no data migration
needed for the rollback direction (migrations 002–007 are additive).

## Branch consolidation (after deploy verification)

`main` is at `bcd818d`; `product/next` at `dc25bd9` is ahead with zero
behind. Fast-forward `main` only after confirming this project's production
branch is `product/next` and the competition project remains pinned to its
own deployment. Retain `alt` and release tags as archival references.
