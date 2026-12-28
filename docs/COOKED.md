# Recorded and live Cooked evidence

The recorded example uses an isolated Cooked installation at revision `9016008fe72f8beda0ceb06d33056025e92b8fb4`. The authentic route returned HTTP 503 before persistence. Read-only SQLite observation found no ticket or receipt at the failure boundary. An identical retry returned HTTP 200 and the ledger contained one ticket, a receipt and one held credit derived from the ticket state.

The deliberately seeded duplicate is a separate scenario where the harness withheld a real upstream success. Its readback showed one ticket in the authentic run and two in the seeded run. Without authorised terminal readback, the comparison remains unresolved. The investigator uses scoped observations and records its checks and cost. A cancelled collection is incomplete and cannot be exported as a completed finding.

To run the optional local adapter, obtain authorised access to a Cooked Git checkout that contains the pinned commit. From the project root with Node 24.21.0 and npm 11.19.0:

```powershell
node scripts/cooked-materialize.mjs 'path-to-authorised-Cooked-checkout' .local/cooked-source
node scripts/cooked-prepare.mjs .local/cooked-source .local/cooked-prepared
$env:COOKED_SOURCE_DIR = Join-Path $PWD '.local/cooked-prepared'
npm.cmd start
```

Choose new output directories for preparation. The runner checks the source pin and the dependency receipt, then creates disposable data for each variant. These checks validate the local inputs. Cooked and its installed dependencies are obtained separately.

With `COOKED_SOURCE_DIR` set, use the **Cooked pickup** workspace or invoke the synthetic verification driver:

```powershell
node scripts/verify-release-investigations.mjs .local/cooked-prepared .local/cooked-verification
```
