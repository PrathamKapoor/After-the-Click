# Start here: After the Click · local development candidate

This checkout is not deployed. Use the enclosing transfer's START-HERE and
SHA256SUMS before proceeding. Do not clone the older public product/next branch
for these builds. The prior release, existing hosted sites and history are
preserved.

## Windows PowerShell and Linux
Install Node 24 matching your OS and CPU architecture (Git, Python 3 optional for
some independent fixtures and transfer verification). Run from this directory:

~~~sh
node --version
node -p "process.arch"
git status --short --branch
node scripts/atc-device.mjs diagnose
node scripts/atc-device.mjs setup
node scripts/atc-device.mjs test
node scripts/atc-device.mjs start
~~~

Open the printed loopback URL. The synthetic workspace is in-memory, and its
credentials are not production identity. In another terminal in this checkout:

~~~sh
node scripts/atc-device.mjs reset-synthetic-data --confirm
node scripts/atc-device.mjs stop
~~~

For the stateless judge specifically, after locked setup, run npm run build:judge
and npm run dev:judge. The Workshop executes real fresh synthetic SQLite ledgers.
The Cooked casebook shows recorded local experiments; no payment or hosted external
execution. See [judge guide](docs/campaign-55-64/JUDGE-GUIDE.md) and [device/CLI
guide](docs/campaign-55-64/DEVICE-AND-CLI.md).

Full developer CLI quickstart with a new empty output directory and explicit
synthetic approval:

~~~sh
node scripts/atc.mjs doctor
node scripts/atc.mjs quickstart ./new-atc-demo --approve-local-synthetic
~~~

Verify the exact candidate release via the final transfer's evidence ledger. Old
root SHA256SUMS.txt describes earlier historical captures, not current file
integrity; use the enclosing SHA256SUMS.txt for transfer verification.
Do not publish, deploy or migrate a hosted service from setup. See the manual-only
[publication guide](docs/campaign-55-64/PUBLICATION-MANUAL.md).
