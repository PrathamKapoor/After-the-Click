# Public judge deployment

This is a stateless, reproducible Workshop comparison interface. Each comparison executes the repository's actual `RegistrationRun` fixture against a fresh SQLite ledger per release/repetition, evaluates the requested claim, returns scoped run evidence, and removes the temporary databases. It is not the persistent engineer workstation and does not send a real registration or perform a live Cooked call. The Cooked panel is a labeled recording of sealed Build 08C evidence. No provider key or external environment is required.

## Run the exact public interface locally

Use Node 24 (the controlled local validation/CI reference remains Node 24.21.0). From the repository root:

```sh
npm ci
npm --prefix judge-web ci
npm run build:judge
npm run dev:judge
```

Open `http://127.0.0.1:4174/`. Set `PORT` to change the local preview port. The same two Web Request handlers are used by the local preview and Vercel. The preview deliberately exposes no private application API and binds to loopback. For the complete engineer workstation, use the separate existing `npm start` path and its documented prerequisites.

## Deploy a preview of the branch

1. Import or link the repository as a Vercel project with **repository root** as its project directory, Node.js 24.x, and no framework override. The checked-in `vercel.json` installs both lockfiles, builds `judge-web/dist`, and exposes the two root `api/` functions. Vercel controls the Node 24 minor/patch, which is reported by `/api/version`.
2. Deploy the review branch as a **preview**, not a production alias change. Prefer the Git integration so revision metadata is supplied by Vercel. If deploying through the Vercel CLI, use a connected authorized project and `vercel` (no `--prod`) unless a production deployment is explicitly requested.
3. Verify `/api/version` against the exact deployed branch commit and run the independent preview acceptance checks. Verify the freshly rendered UI including its bundled JS/CSS assets, evidence details, keyboard and narrow viewports. If a service does not report source identity, label it unavailable rather than guessing.
4. Only after successful preview verification and explicit production authorization should the production alias be promoted. Repeat the checks against that URL, not only the preview.

## API contract

- `GET /api/version`: health/mode, package version, runtime, source revision and its origin. A clean local checkout or Vercel Git deployment can report a revision; an uncommitted checkout cannot.
- `GET /api/compare`: Workshop guide and bounded options, plus labeled recorded Cooked evidence and scope information.
- `POST /api/compare`: JSON object, maximum 8 KiB. Defaults are A→B, `saved` schedule, both obligations, one repetition, evidence visible. Accepts `baseline`/`candidate` A/B/C, `schedule` `saved`/`closed`/`late_save`/`late_stop`, boolean `withhold`, unique nonempty `effects` drawn from `booking` and `job`, integer `repeats` from 1 to 3, and `workflow: "workshop"`. Unknown fields, nulls, wrong types and cross-origin browser execution are rejected.

```sh
curl -fsS http://127.0.0.1:4174/api/compare \
  -H 'Content-Type: application/json' \
  --data '{"baseline":"A","candidate":"B","schedule":"saved","withhold":false}'
```

Results contain immutable executed parameters, comparison ID, execution timestamp, provenance, per-release first/retry responses, per-repetition scoped SQLite records and clause-level findings. The compact `counts` summary is the first repetition; all repetitions are retained in the returned result. Evidence withheld at execution is excluded from evaluation and hidden from the response, rather than merely hiding the count in the UI. HTTP 200 and a successful retry cannot certify durable effects when readback is absent.

The response's receipt digest identifies the returned JSON snapshot, not a digital signature or a live proof of a retained database. A consumer can recompute SHA-256 over `JSON.stringify(response without evidence.receiptDigest and evidence.receiptDigestAlgorithm)` using the returned field order. Do not imply previous public executions can be re-opened or that local approvals are available in stateless mode.

Limits: local Workshop fixture only; no private imported source, live Cooked credentials, durable investigations, or approval writes. Each operation is bounded, but this unauthenticated public demo has no distributed per-user rate limit; apply project-level protection before exposing at substantial scale.
