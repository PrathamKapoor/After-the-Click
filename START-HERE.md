# START-HERE · After the Click release candidate `11e1773` (product/next)

## What this is

A developer platform that investigates whether the promises software makes to
its users survive retries: connect a repository, review behavioural
obligations, launch an authorized investigation, watch a real runner execute
the bound application, and receive an evidence-backed verdict with explicit
uncertainty.

## Quick start (local, no hosted auth needed)

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix judge-web ci --no-audit --no-fund
npm --prefix judge-web run build
node scripts/serve-judge.mjs        # anonymous demo + local product APIs
# in a second terminal:
node scripts/demo-investigation.mjs # full investigation workflow, no sign-in
```

The demo drives: local session → project → source import → discovery →
typed obligations → execution binding → investigation → **real runner
execution** → evidence-backed verdict → findings → reproducible report
(JSON + markdown written to a temp directory).

## Real application (Cooked)

```sh
git clone --depth 1 https://github.com/PrathamKapoor/Cooked ../cooked-clone
(cd ../cooked-clone && npm ci --no-audit --no-fund && node --run dev -- --port 3146)
node fixtures/cooked-experiment.mjs --base-url http://127.0.0.1:3146 \
  --data-dir ../cooked-clone/.campus-parties \
  --app-lib ../cooked-clone/src/lib/pickup.ts
```

Verified result: two distinct Confirmed orders from a repeated booking —
an independently observed retry-safety violation in the real application
(`docs/campaign/evidence/cooked-real-execution.json`).

## Hosted product

Sign-in (Google) is deferred and deliberately not required for local use.
Hosted deployment of `aftertheclick-next.vercel.app` requires an authorized
Vercel CLI session; see `DEPLOYMENT_STATUS.md`.

## Verification

```sh
npm run typecheck && npm run lint
node --test --test-concurrency=2 test/*.test.ts test/*.test.mjs
node scripts/verify-browser.mjs --timeout=120000 --workers=2 --reporter=line
node scripts/smoke-workspace.mjs   # with the preview server running
```

Current counts: 267 tests · 260 pass / 0 fail / 7 skipped; browser 31 pass /
6 skipped; smoke 7/7.
