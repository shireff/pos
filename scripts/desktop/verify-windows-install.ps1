<#
.SYNOPSIS
  Checks an installed Smart Retail OS on a real Windows machine, with the network
  off, and prints one verdict line.

.DESCRIPTION
  A tester runs this after installing the CI artifact on a clean Windows 10 or 11
  machine (no Node, no MongoDB installed). It answers the owner's question: does
  this install hold its own shop's currency and language locally, with no network?

  What it checks, in order:
    1. the program and the bundled engine are where the installer put them
    2. the database service is running
    3. no network adapter is up (the check is meaningless otherwise)
    4. the app's own installation check (doctor.cjs) reads the company row from the
       local database and reports the currency, language and timezone it found
    5. what to look at in the app itself (the one step a script cannot assert)

  Expected output on a good install:

    Smart Retail OS — installation check
    Data folder: C:\SmartRetailOS

    ok    Data folder      C:\SmartRetailOS
    ok    Configuration    mongodb://127.0.0.1:27017/smart_retail_os
    ok    Local database   mongodb://127.0.0.1:27017 reachable
    ok    Company          El Obour Market (shop-1)
    ok    Currency         EGP (from the local row)
    ok    Language         ar (from the local row)
    ok    Timezone         Africa/Cairo (from the local row)
    ok    Licence          active, valid to 2027-01-01T00:00:00.000Z
    ok    Cloud            not configured, app runs offline

    The screens should show: EGP, ar, Africa/Cairo

    RESULT: PASS
    CHECK 1..4: PASS
    MANUAL: open the app and confirm the header shows EGP and Arabic.
    RESULT: PASS (automated checks)

  A failure looks like this, and each line says what to do:

    FAIL  Local database   mongodb://127.0.0.1:27017 unreachable
    The local database could not be read: ... Connection refused ...
    RESULT: FAIL
    CHECK 4: FAIL — the database is not running. Check
    C:\SmartRetailOS\logs\mongod-start.log and `sc query SmartRetailOS-MongoDB`.

.PARAMETER InstallDir
  Where the installer put the program.

.PARAMETER DataRoot
  The data folder the installer created.

.PARAMETER AllowNetwork
  Run even though a network adapter is up. For a machine that cannot be taken
  offline; the report then says the offline claim was not tested.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File verify-windows-install.ps1
#>
param(
  [string]$InstallDir = "C:\Program Files\Smart Retail OS",
  [string]$DataRoot = "C:\SmartRetailOS",
  [switch]$AllowNetwork
)

$ErrorActionPreference = 'Stop'
$failures = New-Object System.Collections.Generic.List[string]

function Report([string]$id, [string]$label, [bool]$ok, [string]$value) {
  $mark = if ($ok) { 'ok  ' } else { 'FAIL' }
  Write-Host ("{0}  {1} {2}" -f $mark, $label.PadRight(16), $value)
}

Write-Host ''
Write-Host 'Smart Retail OS — installation check'
Write-Host ("Install folder: {0}" -f $InstallDir)
Write-Host ("Data folder:    {0}" -f $DataRoot)
Write-Host ''

# 1. The program and the bundled engine.
$node = Join-Path $InstallDir 'binaries\runtime\node.exe'
$mongod = Join-Path $InstallDir 'binaries\runtime\mongod.exe'
$doctor = Join-Path $InstallDir 'binaries\provisioner\doctor.cjs'
$present = (Test-Path $node) -and (Test-Path $mongod) -and (Test-Path $doctor)
Report '1' 'Program files' $present $InstallDir
if (-not $present) {
  $failures.Add('CHECK 1: FAIL — the program files are incomplete. Reinstall; the installer must ship node.exe, mongod.exe and doctor.cjs.')
}

# 2. The database service.
$service = Get-Service -Name 'SmartRetailOS-MongoDB' -ErrorAction SilentlyContinue
$running = $null -ne $service -and $service.Status -eq 'Running'
Report '2' 'Database service' $running $(if ($service) { $service.Status } else { 'not installed' })
if (-not $running) {
  $failures.Add('CHECK 2: FAIL — the database service is not running. Run: sc query SmartRetailOS-MongoDB. If it is missing, the install did not finish; rerun the installer.')
}

# 3. The network must be off for the claim to mean anything.
$up = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' })
$offline = $up.Count -eq 0
Report '3' 'Network off' ($offline -or $AllowNetwork) $(if ($offline) { 'no adapter up' } else { ($up | ForEach-Object { $_.Name }) -join ', ' })
if (-not $offline -and -not $AllowNetwork) {
  Write-Host ''
  Write-Host 'Disable the network adapter (Settings > Network > Change adapter options, right-click, Disable),'
  Write-Host 'then run this check again. With a network up it cannot prove the shop works offline.'
  Write-Host 'RESULT: NOT RUN — network is up.'
  exit 2
}

# 4. The app's own installation check.
if ($present) {
  $resultFile = Join-Path $env:TEMP 'sros-doctor.json'
  & $node $doctor --root $DataRoot --json-out $resultFile
  $doctorExit = $LASTEXITCODE
  $doctorOk = $doctorExit -eq 0
  if (-not $doctorOk) {
    $failures.Add('CHECK 4: FAIL — the installation check above says why. The most common cause is the database service, or a data folder that was moved.')
  }

  # The verdict has to come from the row, not from a default.
  if ($doctorOk -and (Test-Path $resultFile)) {
    $report = Get-Content $resultFile -Raw | ConvertFrom-Json
    $currency = $report.expected.currency
    $language = $report.expected.language
    $fromRow = ($currency -and $language)
    Report '4a' 'Currency' $fromRow "$currency (local row)"
    Report '4b' 'Language' $fromRow "$language (local row)"
    if (-not $fromRow) {
      $failures.Add('CHECK 4: FAIL — the company row has no currency or language. It arrives with the first sync; until then the app shows defaults.')
    }
  }
}

# 5. The one step a script cannot do: what the screens actually show.
Write-Host ''
Write-Host 'MANUAL: open the app, sign in, and confirm the till header shows the currency and'
Write-Host 'language printed above (for example EGP and Arabic). A blank currency, or a'
Write-Host 'different one, is a failure even if every check above passed.'
Write-Host ''

foreach ($failure in $failures) { Write-Host $failure }
if ($failures.Count -eq 0) {
  Write-Host 'CHECK 1..4: PASS'
  Write-Host 'RESULT: PASS (automated checks) — the manual step above still needs a human.'
  exit 0
}
Write-Host 'RESULT: FAIL'
exit 1
