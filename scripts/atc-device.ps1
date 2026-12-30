[CmdletBinding()]
param([Parameter(Position=0,Mandatory=$true)][ValidateSet('setup','start','test','stop','reset-synthetic-data','diagnose')][string]$Action,[switch]$ConfirmReset,[switch]$Offline)
$ErrorActionPreference = 'Stop'
$Entry = Join-Path $PSScriptRoot 'atc-device.mjs'
$Parameters = @($Entry, $Action)
if ($ConfirmReset) { $Parameters += '--confirm' }
if ($Offline) { $Parameters += '--offline' }
& node @Parameters
exit $LASTEXITCODE
