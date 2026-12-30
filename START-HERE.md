# Start here: After the Click · local development candidate

This checkout is prepared as the Build 65 candidate on top of the frozen Build 64 local baseline (`079c69b4e0585fb6db7012360fd330079c25e027`, tree `5a24a4d0b11d9dde859a3e46627b8cd43488604a`). It is not yet published as either existing hosted site:

- `https://aftertheclick.vercel.app/` remains intact and unchanged.
- `https://aftertheclick-next.vercel.app/` remains intact and unchanged.

Do not clone the older public `product/next` branch for these builds. If working from a transfer archive, verify the enclosing transfer's `START-HERE` and `SHA256SUMS` before proceeding.

## Windows PowerShell and Linux

Install Node **24.x** matching your OS and CPU architecture (Git, Python 3 optional for some independent fixtures and transfer verification). Run from this directory:

~~~sh
node --version
node -p "process.arch"
git status --short --branch
node scripts/atc-device.mjs diagnose
node scripts/atc-device.mjs setup
node scripts/atc-device.mjs test
node scripts/atc-device.mjs start
~~~

On Windows PowerShell, `node` runs without changing script execution policy. When invoking npm directly in PowerShell, use `npm.cmd` (and `npx.cmd`) if `npm.ps1` is blocked.

Open the printed loopback URL. The synthetic workspace is in-memory, and its credentials are not production identity. In another terminal in this checkout:

~~~sh
node scripts/atc-device.mjs reset-synthetic-data --confirm
node scripts/atc-device.mjs stop
~~~

For the stateless judge specifically, after locked setup, run `npm run build:judge` and `npm run dev:judge` (`npm.cmd run build:judge` / `npm.cmd run dev:judge` on PowerShell). The Workshop executes real fresh synthetic SQLite ledgers. The Cooked casebook shows recorded local experiments with **simulated** ₹699 / ₹1,398 ledger entries; no real payment or hosted external execution occurs. See [judge guide](docs/campaign-55-64/JUDGE-GUIDE.md) and [device/CLI guide](docs/campaign-55-64/DEVICE-AND-CLI.md).

Full developer CLI quickstart with a new empty output directory and explicit synthetic approval:

~~~sh
node scripts/atc.mjs doctor
node scripts/atc.mjs quickstart ./new-atc-demo --approve-local-synthetic
~~~

Verify the exact candidate release via the corresponding evidence ledger. Old root `SHA256SUMS.txt` files describe earlier historical captures, not current file integrity; use the enclosing transfer's `SHA256SUMS.txt` for archive verification. Do not publish, deploy, or migrate a hosted service from setup. See the manual-only [publication guide](docs/campaign-55-64/PUBLICATION-MANUAL.md).
