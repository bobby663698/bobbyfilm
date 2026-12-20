#requires -Version 5.1
<#
BobbyFilm acceptance runner (framework first shipped with v1.6.0).

Runs the checks it knows, writes one JSON report and a short plain-text summary.
Statuses: passed | failed | not-run | blocked.
It never kills processes, never fills a drive and never touches a real project.
Desktop cases A1-A7 stay not-run until their UI driver is added; unit and
environment samples run now. All tests write only under -OutDir.
#>
[CmdletBinding()]
param(
  [string]$Repo = '',
  [string]$Build = '',
  [string]$OutDir = '',
  [string]$Case = 'all',
  [switch]$SummaryOnly
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Repo) { $Repo = Split-Path -Parent $root }
if (-not $OutDir) { $OutDir = Join-Path $root 'acceptance-out' }

$script:Rows = New-Object System.Collections.ArrayList
$startedAt = Get-Date
$script:Started = [System.Diagnostics.Stopwatch]::StartNew()

function Now-Iso { (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss.fffK') }

function Add-Result {
  param(
    [string]$Id,
    [string]$Name,
    [ValidateSet('passed', 'failed', 'not-run', 'blocked')][string]$Status,
    [string]$Detail = '',
    [double]$ElapsedMs = 0,
    [string]$Evidence = ''
  )
  $row = [ordered]@{
    id         = $Id
    name       = $Name
    status     = $Status
    elapsedMs  = [math]::Round($ElapsedMs, 1)
    detail     = $Detail
    evidence   = $Evidence
  }
  [void]$script:Rows.Add($row)
  $color = switch ($Status) { 'passed' { 'Green' } 'failed' { 'Red' } 'blocked' { 'Yellow' } default { 'DarkGray' } }
  Write-Host ("[{0}] {1} {2} {3}" -f $Status.ToUpperInvariant().PadRight(7), $Id, $Name, $(if ($ElapsedMs) { "($([math]::Round($ElapsedMs)) ms)" } else { '' })) -ForegroundColor $color
  if ($Detail -and $Status -eq 'failed') { Write-Host ("         {0}" -f $Detail) -ForegroundColor DarkRed }
}

function Invoke-Step {
  param(
    [string]$Id,
    [string]$Name,
    [scriptblock]$Action,
    [string]$NotRunReason = ''
  )
  if ($Case -ne 'all' -and $Case -ne $Id -and $Case -ne 'sample' -and $Case -ne 'unit') {
    Add-Result -Id $Id -Name $Name -Status 'not-run' -Detail 'filtered by -Case'
    return
  }
  if ($NotRunReason) {
    Add-Result -Id $Id -Name $Name -Status 'not-run' -Detail $NotRunReason
    return
  }
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    $detail = & $Action
    $sw.Stop()
    $text = if ($null -eq $detail) { '' } else { [string]$detail }
    Add-Result -Id $Id -Name $Name -Status 'passed' -Detail $text -ElapsedMs $sw.Elapsed.TotalMilliseconds
  } catch {
    $sw.Stop()
    $message = $_.Exception.Message
    if ($_.Exception.InnerException -and $_.Exception.InnerException.Message) { $message += ' | ' + $_.Exception.InnerException.Message }
    Add-Result -Id $Id -Name $Name -Status 'failed' -Detail $message -ElapsedMs $sw.Elapsed.TotalMilliseconds
  }
}

function Invoke-NodeCheck {
  param([string]$Script, [string[]]$NodeArgs)
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'node was not found on PATH' }
  $full = Join-Path $Repo $Script
  if (-not (Test-Path -LiteralPath $full)) { throw "missing file: $Script" }
  $all = @($NodeArgs) + @($full)
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $node.Source @all 2>&1 | Out-String
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prev
  }
  if ($code -ne 0) { throw ("exit {0}: {1}" -f $code, (($out -split "`r?`n" | Select-Object -Last 12) -join ' / ')) }
  $summary = (($out -split "`r?`n" | Where-Object { $_ -match '^# (tests|pass|fail)' }) -join ', ')
  return $summary
}

function Get-Sha256 {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return '' }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $stream = [System.IO.File]::OpenRead($Path)
    try { return (($sha.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) -join '') }
    finally { $stream.Dispose() }
  } finally { $sha.Dispose() }
}

function Get-Volumes {
  $list = @()
  try {
    $disks = Get-CimInstance Win32_LogicalDisk -ErrorAction Stop
    foreach ($d in $disks) {
      if ($null -eq $d.Size) { continue }
      $list += [ordered]@{
        deviceId = [string]$d.DeviceID
        volumeName = [string]$d.VolumeName
        fileSystem = [string]$d.FileSystem
        totalBytes = [int64]$d.Size
        freeBytes = [int64]$d.FreeSpace
      }
    }
  } catch { }
  return ,$list
}

function Write-Report {
  param([string]$OutputDir)
  if (-not (Test-Path -LiteralPath $OutputDir)) { [void](New-Item -ItemType Directory -Path $OutputDir -Force) }
  $finishedAt = Get-Date
  $script:Started.Stop()
  $counts = [ordered]@{ passed = 0; failed = 0; 'not-run' = 0; blocked = 0 }
  foreach ($row in $script:Rows) { $counts[$row.status] = [int]$counts[$row.status] + 1 }
  $stamp = $finishedAt.ToString('yyyyMMdd-HHmmss')
  $buildInfo = $null
  if ($Build) {
    $buildInfo = [ordered]@{
      path = $Build
      exists = Test-Path -LiteralPath $Build
      sha256 = (Get-Sha256 $Build)
      bytes = if (Test-Path -LiteralPath $Build) { (Get-Item -LiteralPath $Build).Length } else { 0 }
    }
  }
  $report = [ordered]@{
    schema = 'bobbyfilm-acceptance/1'
    version = '1.6.0-candidate'
    startedAt = $startedAt.ToString('o')
    finishedAt = $finishedAt.ToString('o')
    elapsedSec = [math]::Round($script:Started.Elapsed.TotalSeconds, 2)
    host = [ordered]@{
      machine = $env:COMPUTERNAME
      user = $env:USERNAME
      os = [System.Environment]::OSVersion.VersionString
      powershell = $PSVersionTable.PSVersion.ToString()
      repo = $Repo
      outputDir = $OutputDir
    }
    build = $buildInfo
    volumes = Get-Volumes
    results = $script:Rows
    summary = $counts
  }
  $jsonPath = Join-Path $OutputDir ("acceptance-{0}.json" -f $stamp)
  $json = $report | ConvertTo-Json -Depth 8
  [System.IO.File]::WriteAllText($jsonPath, $json, (New-Object System.Text.UTF8Encoding($false)))

  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add("BobbyFilm acceptance report $stamp")
  $lines.Add("Build: $(if ($buildInfo) { $buildInfo.path + ' sha256=' + $buildInfo.sha256 } else { '(none given)' })")
  $lines.Add("Host: $env:USERNAME@$env:COMPUTERNAME  $([System.Environment]::OSVersion.VersionString)")
  $lines.Add("Elapsed: $([math]::Round($script:Started.Elapsed.TotalSeconds, 2)) s")
  $lines.Add("Counts: passed=$($counts['passed']) failed=$($counts['failed']) not-run=$($counts['not-run']) blocked=$($counts['blocked'])")
  foreach ($row in $script:Rows) {
    $lines.Add(("[{0}] {1} {2} - {3}" -f $row.status, $row.id, $row.name, $row.detail))
  }
  $lines.Add("JSON: $jsonPath")
  $textPath = Join-Path $OutputDir ("acceptance-{0}.txt" -f $stamp)
  [System.IO.File]::WriteAllText($textPath, ($lines -join "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
  Write-Host ''
  Write-Host ("Report: {0}" -f $jsonPath)
  Write-Host ("Summary: {0}" -f $textPath)
  Write-Host ("passed={0} failed={1} not-run={2} blocked={3}" -f $counts['passed'], $counts['failed'], $counts['not-run'], $counts['blocked'])
  return $jsonPath
}

if (Test-Path -LiteralPath $OutDir) { Remove-Item -LiteralPath $OutDir -Recurse -Force -ErrorAction SilentlyContinue }

# S0 environment sample: records the machine, volumes and optional candidate build without changing anything.
Invoke-Step -Id 'S0' -Name 'environment and candidate build inventory' -Action {
  $vols = Get-Volumes
  $part = ($vols | ForEach-Object { "{0} free {1} MB of {2} MB" -f $_.deviceId, [math]::Round($_.freeBytes / 1MB), [math]::Round($_.totalBytes / 1MB) }) -join '; '
  if (-not $Build) { return "no -Build given; volumes: $part" }
  if (-not (Test-Path -LiteralPath $Build)) { throw "candidate build not found: $Build" }
  $hash = Get-Sha256 $Build
  return "build sha256=$hash; volumes: $part"
}

# S1-S4 unit and syntax samples from the source tree (same checks the dev loop runs).
Invoke-Step -Id 'S1' -Name 'batch queue and resume tests' -Action {
  Invoke-NodeCheck -Script 'plugins/film/server/batches.test.mjs' -NodeArgs @('--test')
}
Invoke-Step -Id 'S2' -Name 'speech ranges, speed mapping and retake grouping tests' -Action {
  Invoke-NodeCheck -Script 'plugins/cut/src/lib/speech-ranges.test.ts' -NodeArgs @('--test')
}
Invoke-Step -Id 'S3' -Name 'speech cut on chosen tracks tests' -Action {
  Invoke-NodeCheck -Script 'plugins/film/src/lib/timeline-edit.test.ts' -NodeArgs @('--test')
}
Invoke-Step -Id 'S4' -Name 'film server syntax check' -Action {
  Invoke-NodeCheck -Script 'plugins/film/server.mjs' -NodeArgs @('--check')
}

# A1-A7 desktop acceptance samples: recorded so the report always has the full table shape.
# They need the candidate installer and a UI driver on a separate Windows test account (v1.8.0).
$pending = @(
  @{ id = 'A1'; name = '30 projects saved, interrupted at each stage, resumed once' },
  @{ id = 'A2'; name = 'cancel one, fail two, retry only the failed' },
  @{ id = 'A3'; name = 'unchanged batch skips, each change or damaged output only redoes what it affects' },
  @{ id = 'A4'; name = 'mixed frame rates and tight volumes: report the right drive and move' },
  @{ id = 'A5'; name = 'multi-clip speech: 1.2x, locked track, three retakes, duplicated source reference' },
  @{ id = 'A6'; name = 'edited words, real silence, wrong script, opposites, emphasis, unfinished gesture, later edit, one undo' },
  @{ id = 'A7'; name = 'queued A then edited to B: delivery matches A; B exports to its own file' }
)
foreach ($p in $pending) {
  Add-Result -Id $p.id -Name $p.name -Status 'not-run' -Detail 'desktop UI driver and candidate installer are part of v1.8.0 acceptance'
}

$json = Write-Report -OutputDir $OutDir
$report = Get-Content -LiteralPath $json -Raw -Encoding UTF8 | ConvertFrom-Json
if ([int]$report.summary.failed -gt 0) { exit 1 }
exit 0
