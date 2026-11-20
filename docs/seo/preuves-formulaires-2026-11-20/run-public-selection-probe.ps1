param(
  [switch]$Execute,
  [string]$OutputPath
)
$ErrorActionPreference = 'Stop'
$probeCode = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'probe-public-selection.cjs') -Raw
$probeRunner = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'probe-public-selection.py') -Raw
$encodedRunner = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($probeRunner))
$probePayload = @{ code = $probeCode } | ConvertTo-Json -Compress
$executionFlag = if ($Execute) { ' --execute' } else { '' }
$remoteProbeCommand = "python3 -c `"exec(__import__('base64').b64decode('$encodedRunner'))`"$executionFlag"
$probeOutput = $probePayload | ssh -o BatchMode=yes alliance $remoteProbeCommand
$probeExit = $LASTEXITCODE
if ($OutputPath) {
  # Output contains only the probe's allowlisted booleans, counters and public versions.
  $probeOutput | Set-Content -LiteralPath $OutputPath -Encoding utf8
}
$probeOutput
if ($probeExit -ne 0) { throw 'Isolated production-selection probe failed; inspect sanitized result.' }
