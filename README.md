# After the Click

**After the Click compares two releases and shows when identical success screens hide different outcomes.**

[Run locally](#run-locally) · [Try the Workshop demo](#try-the-workshop-demo) · [Cooked integration](docs/COOKED.md) · [Verify](#verify) · [Architecture](docs/ARCHITECTURE.md)

![After the Click landing page with an interactive Workshop demo and a recorded Cooked example](docs/media/workshop-demo.png)

## Try the Workshop demo

1. Choose **Run the demo**, then **Register**. The first request times out. Choose **Try Again**.
2. Confirm the interpretation and choose **Run comparison**. Both releases show success and retain one booking.
3. Open **at most one confirmation job**. The baseline has one job record and the candidate has two. The highlighted clause links to the persisted records. Actual notification delivery remains unknown.

Workshop runs locally with synthetic data and its own SQLite store. **View Cooked pickup recording** opens a labelled record of an earlier isolated experiment. The optional **Cooked pickup** path runs a fresh experiment and requires a separately authorised Cooked checkout. [Cooked setup and evidence](docs/COOKED.md)

## Run locally

Use Node **24.21.0** and npm **11.19.0**. From a fresh checkout in PowerShell:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
$env:PORT = '4275'
$env:DEMO_DIR = Join-Path $PWD '.local/publication-check'
npm.cmd start
```

Open <http://127.0.0.1:4275/>. The app initializes an empty data directory automatically. If the port is occupied, choose another free port and open the printed loopback URL. To start with a fresh ledger, stop this instance and set `DEMO_DIR` to a different empty directory. [Storage and judge mode](docs/ARCHITECTURE.md)

## Verify

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
node --test --test-concurrency=2 test/*.test.ts
npx.cmd --no-install playwright install chromium
node scripts/verify-browser.mjs --timeout=120000 --workers=1 --trace=off --reporter=line
```

The bundled default suites need no credentials or external application. Tests requiring prepared Cooked or deliberately retained readback are separate opt-ins. Browse [verification scope](docs/VERIFICATION.md) and the [GitHub Actions workflow](.github/workflows/verify.yml).

## What the evidence supports

Reviewed obligations connect guidance to actual records within a declared scenario. An interrupted collection stays incomplete. Missing authorised readback leaves the affected conclusion unresolved. An HTTP success establishes the response, while durable effects require separate observation. StudyPilot was evaluated separately in local experiments. No public HTTPS service, human validation or independent final review is claimed for this release candidate.

Version **1.0.0-rc.2**. [Third-party asset notices](docs/NOTICES.md)
