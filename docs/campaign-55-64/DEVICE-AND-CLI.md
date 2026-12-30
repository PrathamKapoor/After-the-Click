# Start on the owner's device, without publishing
Use the final transfer's outer SHA and internal manifest before executing anything.
The judge starts without an account or a hosted service. These commands act on
this checkout, not on the public demo. Do not put a Google, Neon, GitHub or
Vercel credential into the synthetic quickstart.

## Windows x64 (8 GB) / Snapdragon Windows ARM64
Install **matching-architecture Node 24 with npm** and Git. Start from a short
local folder such as `C:\ATC`. Open PowerShell in the extracted After-the-Click
repository (not its parent). No administrator shell or execution-policy change
is needed for `node`. When invoking `npm` or `npx` directly in PowerShell, use
`npm.cmd` and `npx.cmd` if `npm.ps1` is blocked by execution policy. Stop if
either architecture is unexpected. Do not copy x64 `node_modules` or browser
binaries to ARM64. Run the optional browser install only if the installed
Playwright version offers a compatible local browser. Build 64 qualification ran
on Linux x64; Windows native execution must be verified on the actual device.

~~~powershell
node --version
node -p "process.arch"
git status --short --branch
node scripts/atc-device.mjs diagnose
node scripts/atc-device.mjs setup
node scripts/atc-device.mjs test
node scripts/atc-device.mjs start
~~~

Open the localhost URL printed after the judge is actually listening. The managed
synthetic workspace uses loopback port 4174 and an in-memory database; start
refuses an occupied port rather than terminating any existing process. In a second
terminal in the SAME checkout:

~~~powershell
node scripts/atc-device.mjs reset-synthetic-data --confirm
node scripts/atc-device.mjs stop
~~~

Reset requests a fresh **in-memory** synthetic workspace only. Current demo
sessions vanish. No persisted or hosted data is deleted. Wait for the new
listening message before reconnecting. Stop also works via Ctrl+C in the first
terminal. The local control record is not a PID authority; never kill a process
identified only by a stale PID. If the supervisor was forcibly terminated, verify
its terminal has exited and that port 4174 is free via diagnose before moving
the stale .local/build64-device-control.json to a private backup. Its token is
local-only: do not commit, upload or paste it. Alternatively use a fresh checkout.
If local script execution is allowed, scripts/atc-device.ps1 accepts
setup, start, test, diagnose, stop and reset-synthetic-data -ConfirmReset.
Linux provides the same operations via sh scripts/atc-device.sh. Offline setup
accepts --offline (PowerShell wrapper: -Offline) and requires fully populated
platform-specific dependency caches. **First** setup may need registry access.
On an 8 GB device, keep one Node/browser test worker and run suites sequentially.

## Private packed CLI, external consumer
No public package is published. From the source checkout after root `npm ci` (`npm.cmd ci` on Windows PowerShell if needed):

~~~powershell
$Repo = (Get-Location).Path
$Scratch = Join-Path ([System.IO.Path]::GetTempPath()) ("atc65-" + [guid]::NewGuid())
New-Item -ItemType Directory $Scratch | Out-Null
node scripts/pack-developer-cli.mjs (Join-Path $Scratch 'package')
Push-Location (Join-Path $Scratch 'package')
npm.cmd pack --ignore-scripts --pack-destination $Scratch
Pop-Location
$Consumer = Join-Path $Scratch 'consumer'
New-Item -ItemType Directory $Consumer | Out-Null
Push-Location $Consumer
npm.cmd init -y
npm.cmd install --ignore-scripts --no-audit --no-fund (Join-Path $Scratch 'after-the-click-developer-local-1.0.0.tgz')
.\node_modules\.bin\atc.cmd doctor
.\node_modules\.bin\atc.cmd quickstart demo --approve-local-synthetic
Pop-Location
~~~

On Linux use mktemp -d, mkdir, npm pack --ignore-scripts --pack-destination,
and ./node_modules/.bin/atc directly. The compiled package contains ordinary JS,
the safe examples and an exact TypeScript parser dependency. It contains no
copied node_modules, stores no authentication, and needs no global Git identity
or runtime network account. The independent demo creates its own Git repository
with fixture-only metadata, selects known example bytes, explicitly approves only
that synthetic scope, and runs actual SQL observation. Success prints
quickstartVerified=true, gateExit=10: the target's deliberately duplicated
confirmation job was caught. This is not production validation. The digest
should be saved separately if the report is handed to another person.

## Bringing a reviewed application
1. **Propose:** atc discover SOURCE_DIRECTORY FILE... (only approved relative
   source files); inspect hypotheses and missing runtime facts. The proposal
   is not evidence. Example from source: node scripts/atc.mjs discover
   fixtures/independent-async-documents package.json server.mjs worker.mjs.
2. **Configure:** atc init project.json creates an inert draft. Set two immutable
   full Git SHAs, repository, trustedPolicyRoot, policy path and a NEW output
   directory. Review explicit obligations, interactions and collector mapping,
   allowed scenarios and physical case/run budgets. The sample quickstart writes
   a complete worked configuration; do not point its collector at arbitrary
   applications or production. External endpoints are unsupported by this facade.
3. **Approve:** atc review project.json prints the exact digest and required runs.
   Only after inspecting actual policy and collector bytes, atc review project.json
   --approve-digest SHA --out review.json. A changed config, policy or collector
   requires re-review. Pass no secret on the command line.
4. **Execute trusted-local only:** atc investigate project.json review.json
   --trusted-local. Exit 0 pass, 10 contradiction, 11 unresolved. Invalid input
   is 2, receipt mismatch is 3, infrastructure failures in the portable comparison
   evaluator are 4. A legacy warning policy may return gate exit 0 for a warning;
   this reviewed facade refuses such policies.
5. **Recover a durable adaptive local example:** atc adaptive init NEW_STATE
   --fixture duplicate --approve-local-synthetic; atc resume NEW_STATE --json
   advances one bounded step. atc adaptive status NEW_STATE is read-only;
   atc adaptive run NEW_STATE advances until terminal or bounded wait. A missing
   collector or unresolved crash is not permission to launch another side effect.
   This reference adapter does NOT resume an arbitrary Git gate. A regular gate
   only reruns with explicit authorization and a new isolated output directory.
6. **Compare:** atc compare input.json for an imported/non-authoritative evaluation;
   --trusted-readback is reserved for a locally trusted operator and collector,
   not a way to promote an unknown dataset. atc verify receipt.json
   --expected-sha256 SHA recomputes a trusted historical receipt offline.
7. **Report:** atc report EVIDENCE gives a historical JSON view. To write a
   portable no-script HTML page or a redacted folder, add --expected-sha256 SHA
   --html NEW.html or --bundle NEW_DIRECTORY. New output only. Export includes
   enumerated clause statuses, exact revision IDs and receipt digest, not raw
   payloads, owner/row identities, pathnames or free-form app text. The bundle's
   SHA256SUMS.txt detects transport changes; preserve the original digest outside
   the bundle. A historical anchor does not make withdrawn runtime evidence current.

If a prerequisite fails, doctor shows Node, Git, browser binary detection, npm,
optional psql/container clients, machine/process architecture, free memory and
the requested local port. Availability is not proof that a container or native
browser runs. A slow install is not the same measurement as quickstart execution.
