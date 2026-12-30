# Real Cooked retry: run it locally

A customer confirms a synthetic ₹699 campus order, loses the first response, and retries the **same bytes under the same device**. All four retries receive HTTP 200. Do the tickets agree? This is real pinned Cooked application logic backed by fresh SQLite state, **not a real payment**. The ordinary anonymous Workshop does not launch Cooked. The public casebook is a labeled recording; the command below is the opt-in, private live version.

## Requirements and setup

Use Node **24.21.0** and npm **11.19.0** for this integration. Root dependencies must be installed from lock. Start in the repository root. Locate the verified Build 54 supplemental `approved-integration-material/Cooked-source` directory in the transfer; it is the authorized source inventory for `PrathamKapoor/Cooked@9016008fe72f8beda0ceb06d33056025e92b8fb4`. Do not substitute a different checkout or bypass integrity checks. The manifest verifies the provided bytes, not upstream account signatures.

Windows PowerShell example; fill in the actual source location:

~~~powershell
node -v
npm -v
npm ci --ignore-scripts --no-audit --no-fund
$source = Read-Host "Path to the transfer's Cooked-source directory"
$prepared = Join-Path $env:LOCALAPPDATA "ATC64-Cooked-Prepared"
$state = Join-Path $env:LOCALAPPDATA "ATC64-Cooked-Private-Kiosk"
node scripts/prepare-cooked-judge.mjs "$source" "$prepared"
node scripts/serve-local-cooked.mjs "$prepared" "$state"
~~~

Linux equivalent:

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/prepare-cooked-judge.mjs "/actual/transfer/path/Cooked-source" "./.local/cooked-64-prepared"
node scripts/serve-local-cooked.mjs "./.local/cooked-64-prepared" "./.local/cooked-kiosk-private"
~~~

Preparation takes a **new** target directory, never deletes an existing one. If needed pass an explicit absolute path to the reviewed npm 11.19.0 `npm/bin/npm-cli.js` as the third argument. It uses `npm ci --ignore-scripts --no-bin-links`, verifies source/dependency inventories, and issues a compatible installation receipt. Keep the prepared dependency tree **out of the submission**. Linux x64 actually executed; Windows x64 and ARM64 commands are prepared, not native acceptance. If a native optional package is unavailable, report that error and use the recorded casebook, not a pretend live run. No Docker is required for this trusted synthetic local integration.

## Browser

Open the **printed loopback URL** and click **Run live investigation**. One active capture, at most two queued, four isolated cases per capture. Read the first result as it arrives. Expand scoped receipts for the before/after read, original case integrity digest, retry body digest and repair relationship. Refresh reconnects to the same private session. A second browser profile gets a separate queue position and a different source-correlated run. The previous first two-session run produced its first complete A–D journey in 39.810s, both in 76.024s on the test cloud machine under concurrent load; these are not device guarantees or a human comprehension study.

Reset only clears your own terminal state. If active, reset requests a cooperative stop **between cases** and never promises rollback. Reset again when stopped to begin fresh. Closing and reopening the kiosk on the same port keeps completed sessions; deliberately reopen on a **different** port if the old port is occupied (browser cookies on the same host are not port-isolated). To use a stable port append an unused port, e.g. `4177`, to the CLI. A kiosk restart marks in-flight runs interrupted and does **not** re-execute them. Dedicated state directory: no other files; SQLite exclusive lease prevents concurrent servers on the same state. One-hour expiry, bounded guest count and rolling start budget. Browser secrets are HttpOnly; only hashed tokens persist. **Local trusted computer only:** encryption, hostile-local-user protection, authenticated hosted infrastructure and public multi-tenancy are not implied. Do not port-forward.

Stop with Ctrl+C. Kiosk waits for the current isolated case to finish before shutdown. If an unrelated process dies, inspect local temporary directories before clearing **only** scratch data you own. The historical recorded casebook and original production sites never change when you reset a private kiosk.

## What the four cases actually establish

| Case | Source and boundary | Cooked order/ticket records | Separate simulated charge ledger |
|---|---|---:|---:|
| A | Exact authentic deduplication guard | 1 | 1 physical synthetic debit, ₹699 |
| B | Intentionally weakened guard, same client-visible success | 2 | 2 physical synthetic debits, ₹1,398 |
| C | Same seed, terminal readback deliberately not performed | Unknown, not zero | Not settled or read; unknown |
| D | Seed applied, then isolated one-line fix restores authentic guard bytes | 1 | 1 physical synthetic debit, ₹699 |

A read-only observer opens Cooked's physical SQLite table `state`, key `pickup:v1`, filters `orders[]` by the hashed request owner, and records exact ticket IDs. A stored Cooked order **is** the pickup ticket, not two distinct independently verified objects. The menu's own pricing verifies one deluxe thali + four paneers + three sandwiches = 69,900 paise. A loopback relay forwards the real POST, confirms one durable record before returning any client bytes, then destroys the first response. The retry forwards the same content/correlation and gets 200. A late valid slot deliberately isolates deduplication from queue-backlog/slot availability; the first too-early candidate produced a real 409 and was not counted as a retry success.

The separate simulated ledger writes a real local SQLite debit row per observed ticket, commits, reopens read-only and totals those rows. It is a controlled downstream simulation driven by Cooked tickets; **not** an independent observation of a bank charge, payment processor, separate real kitchen system or a customer's money. C withholds final readback, not the first-commit scheduling boundary. D verifies exactly the original failing request plus a fresh second owner's unaffected one-ticket control, leaving the previously recorded B failure unchanged.

## CLI capture and verification

~~~sh
node scripts/cooked-judge-journey.mjs "/path/to/prepared" "fresh-cooked-journey.json"
node scripts/verify-cooked-journey-receipt.mjs
node --test test/build57-58-evidence.test.mjs test/build58-local-cooked-kiosk.test.mjs
node scripts/verify-local-cooked-kiosk.mjs "/path/to/prepared" "/path/to/new-browser-evidence"
~~~

Only the last command requires the locked project's Playwright Chromium browser. Optional `ATC_RECORD_COOKED=1` captures original silent browser footage and requires Playwright's FFmpeg helper. Fresh capture is immutable: existing output is refused. An optional last argument to the first command generates a **new** frontend anchor file for the exact supplied output; review the new bytes, do not replace a trusted asset automatically. The included casebook SHA-256 is `e57aa2fe0eda656ea7556ea1caf1a661ecd30ae84b2f8464701da38ffe76ed29`. The verifier checks identity/phase/digests, exact source, client success, read-only collector, per-ticket unique debit ID and count, C missingness and D's actual repair/control. This is integrity within a trusted local release, not external attestation. Local retained reports additionally verify per-session binding before being returned; corrupted state becomes invalid/unknown, not a stale finding.

For quick reproducibility inspect `scripts/cooked-judge-journey.mjs`, `scripts/serve-local-cooked.mjs`, `scripts/verify-local-cooked-kiosk.mjs` and `judge-web/public/evidence/cooked-journey-v1.json`. The app is never uploaded or executed by a hosted judge endpoint.
