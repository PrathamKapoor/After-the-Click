#!/usr/bin/env python3
"""Write new, nonpublishing device/Deployment wrappers under the transfer root.
Run only AFTER make-git-transfer.py or equivalent exact candidate preparation.
Existing files are never replaced. No network calls, provider configuration or publication."""
from pathlib import Path
import argparse,json,re,subprocess
self=Path(__file__).resolve().parent
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('transfer',type=Path);a=p.parse_args();root=a.transfer.resolve();repo=root/'After-the-Click'
 sha=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip();assert re.fullmatch('[a-f0-9]{40}',sha)
 docs=repo/'docs/campaign-55-64';ls=root/'Local-Setup';dp=root/'Deployment'
 ls.mkdir(exist_ok=True);dp.mkdir(exist_ok=True)
 outputs={
  ls/'Verify-Transfer.py':(self/'Verify-Transfer.py').read_bytes(),
  ls/'Device.ps1':b"""[CmdletBinding()]
param([Parameter(Position=0,Mandatory=$true)][ValidateSet('setup','start','test','stop','reset-synthetic-data','diagnose')][string]$Action,[switch]$ConfirmReset,[switch]$Offline)
$ErrorActionPreference='Stop'
$Repo=Join-Path (Join-Path $PSScriptRoot '..') 'After-the-Click'
$Parameters=@((Join-Path $Repo 'scripts/atc-device.mjs'),$Action)
if ($ConfirmReset) { $Parameters += '--confirm' }
if ($Offline) { $Parameters += '--offline' }
& node @Parameters
exit $LASTEXITCODE
""",
  ls/'Device.sh':b"""#!/bin/sh
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$here/../After-the-Click/scripts/atc-device.mjs" "$@"
""",
  ls/'Start-Runner.mjs':b"""// Local-only runner. Never logs token values or contacts a hosted control plane.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
try {
 if(process.argv.length!==3||process.argv[2]!=='--acknowledge-trusted-local')throw Error('Supply --acknowledge-trusted-local only after reviewing the disposable target and repo grant.');
 if(!process.env.ATC_RUNNER_TOKEN||!process.env.ATC_CONTROL_PLANE)throw Error('Set a scoped local runner token and loopback control-plane origin first.');
 const u=new URL(process.env.ATC_CONTROL_PLANE);if(!['http:','https:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.username||u.password||u.hash||u.search||u.pathname!=='/')throw Error('Only a loopback origin without credentials or path is permitted.');
 const root=fileURLToPath(new URL('../After-the-Click/',import.meta.url));
 const r=spawn(process.execPath,['scripts/atc-runner.mjs'],{cwd:root,env:process.env,stdio:'inherit',windowsHide:true});
 r.on('exit',s=>{process.exitCode=s??4});r.on('error',()=>{console.error('Could not start local runner');process.exitCode=4;});
 for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>r.kill('SIGTERM'));
} catch(e){console.error(e.message);process.exitCode=2;}
""",
  ls/'README.md':(docs/'DEVICE-AND-CLI.md').read_bytes(),
  dp/'PUBLICATION-MANUAL.md':(docs/'PUBLICATION-MANUAL.md').read_text(encoding='utf8').replace('ACTUAL_VERIFIED_FINAL_SHA',sha).replace('Replace\n'+sha+' with the full current qualified commit from the\nmanifest.', 'The SHA shown below is the packaged candidate. Confirm that it matches the independently verified final manifest.').encode(),
  dp/'environment.example':b"""# Blank names only. Preview must use assets isolated from both existing sites.
DATABASE_URL=
POSTGRES_URL=
PUBLIC_ORIGIN=
BETTER_AUTH_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
# The persistent runner is separate from Vercel. Only set in its trusted environment:
ATC_CONTROL_PLANE=
ATC_RUNNER_TOKEN=
""",
 }
 existing=[str(f.relative_to(root)) for f in outputs if f.exists()];assert not existing,'Refusing overwrite of '+', '.join(existing)
 for path,data in outputs.items():
  with path.open('xb') as f:f.write(data)
  if path.suffix=='.sh':path.chmod(0o755)
 print(json.dumps({'sourceCommit':sha,'staged':[str(f.relative_to(root)) for f in outputs],'mutableExternalStateChanged':False}))
if __name__=='__main__':main()
