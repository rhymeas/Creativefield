<#
  Update check for Windows: proves that an installed older CreativeField updates itself to a new release, as a
  user would see it. Used after every release on GitHub's fresh Windows machine (.github/workflows/install-check.yml).
  Writes one PASS or FAIL line with timings to <ResultFolder>\update.log (and to the console).

  Steps and limits:
    old        the previous release is installed and started by test-clean-install.ps1 (it says ready), and a
               project is made in it
    download   the running app finds the new version by itself and downloads it into its update folder
               (%LOCALAPPDATA%\<name>-updater\pending), at most 10 minutes
    close      the window is closed as a user would; the app stops and installs the update on its way out
    new        the installed CreativeField.exe carries the new version, at most 5 minutes
    answer     the updated app starts and says ready, at most 5 minutes
    data       the project made before the update is still there (test-update-project.ps1)
#>
param(
  [Parameter(Mandatory = $true)][string]$OldInstallerFolder,
  [Parameter(Mandatory = $true)][string]$NewVersion,
  [Parameter(Mandatory = $true)][string]$ResultFolder,
  [int]$DownloadLimitSeconds = 600,
  [int]$InstallLimitSeconds = 300,
  [int]$StartLimitSeconds = 300,
  [string]$StagedFolder = ""
)
$ErrorActionPreference = "Stop"
$NewVersion = $NewVersion.TrimStart("v")
New-Item -ItemType Directory -Force -Path $ResultFolder | Out-Null
$log = Join-Path $ResultFolder "update.log"
function Write-Log([string]$text) { $line = "{0:s} {1}" -f (Get-Date), $text; Add-Content -Path $log -Value $line; Write-Host $line }
function Finish([string]$verdict, [string]$detail) { Write-Log "$verdict $detail"; if ($verdict -eq "FAIL") { exit 1 } else { exit 0 } }
function Wait-Until([scriptblock]$test, [int]$limitSeconds) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($watch.Elapsed.TotalSeconds -lt $limitSeconds) { $value = & $test; if ($value) { return $value }; Start-Sleep -Seconds 3 }
  return $null
}
# Windows reports four parts (0.5.3.0); a release tag has three, a beta or rc adds a suffix. Numbers compare.
function Get-Numbers([string]$version) { return [regex]::Match($version, '^\d+\.\d+\.\d+').Value }
function Get-ExeVersion([string]$path) { if (-not (Test-Path $path)) { return "" }; return Get-Numbers (Get-Item $path).VersionInfo.ProductVersion }
# The app's own update folder: %LOCALAPPDATA%\<name>-updater\pending. A wildcard inside a -Path returns the folder
# itself, not its files, so each folder is listed on its own. The update is complete once update-info.json is there.
function Get-Downloaded {
  foreach ($folder in Get-ChildItem -Path $env:LOCALAPPDATA -Directory -Filter "*-updater" -ErrorAction SilentlyContinue) {
    $pending = Join-Path $folder.FullName "pending"
    $file = Get-ChildItem -Path $pending -File -Filter "*$NewVersion*.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($file -and (Test-Path (Join-Path $pending "update-info.json"))) { return $file }
  }
  return $null
}
function Get-Ready {
  # A new minor version first asks about the earlier settings; nothing starts until it is answered.
  try { [void](& (Join-Path $PSScriptRoot "test-press-carry-over.ps1")) } catch { Write-Log "could not press the settings question: $($_.Exception.Message)" }
  foreach ($port in 8787..8797) {
    try {
      $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port/api/v1/health" -UseBasicParsing -TimeoutSec 3
      if ($response.StatusCode -eq 200 -and $response.Content -match '"status":"ready"') { return "http://127.0.0.1:$port" }
    } catch { }
  }
  return $null
}

try {
  & (Join-Path $PSScriptRoot "test-clean-install.ps1") -InstallerFolder $OldInstallerFolder -ResultFolder $ResultFolder
  if ($LASTEXITCODE -ne 0) { Finish "FAIL" "the previous release did not install and start (see clean-install.log)" }
  $exe = @("$env:LOCALAPPDATA\Programs\CreativeField\CreativeField.exe", "$env:ProgramFiles\CreativeField\CreativeField.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  $oldVersion = Get-ExeVersion $exe
  Write-Log "old version running: $oldVersion"
  $newNumbers = Get-Numbers $NewVersion
  if ($oldVersion -eq $newNumbers) { Finish "FAIL" "the old installer already is $NewVersion; nothing to update from" }

  $old = Wait-Until { Get-Ready } $StartLimitSeconds
  if (-not $old) { Finish "FAIL" "the previous release did not answer" }
  & (Join-Path $PSScriptRoot "test-update-project.ps1") -Action create -BaseUrl $old -ResultFolder $ResultFolder

  # Before publication there is no public feed for this version. Install the exact staged
  # installer over the running baseline after a graceful close. Keep the real updater test below.
  if ($StagedFolder) {
    $candidate = Join-Path $StagedFolder "CreativeField-Setup-$NewVersion.exe"
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { Finish "FAIL" "staged installer missing" }
    if ([version]$newNumbers -le [version]$oldVersion) { Finish "FAIL" "expected a newer staged version" }
  } else {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $pending = Wait-Until { Get-Downloaded } $DownloadLimitSeconds
    if (-not $pending) { Finish "FAIL" "the app did not download $NewVersion within $DownloadLimitSeconds s (update folder: $(@(Get-ChildItem "$env:LOCALAPPDATA\*-updater" -Recurse -ErrorAction SilentlyContinue | ForEach-Object Name) -join ', '))" }
    Write-Log ("downloaded by the app: {0} ({1:N0} MB) after {2}s" -f $pending.Name, ($pending.Length / 1MB), [int]$watch.Elapsed.TotalSeconds)
  }

  $watch = [Diagnostics.Stopwatch]::StartNew()
  Get-Process -Name "CreativeField" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }
  $closed = Wait-Until { -not (Get-Process -Name "CreativeField" -ErrorAction SilentlyContinue) } 90
  if (-not $closed) { Finish "FAIL" "the app was still running 90 s after its window was closed" }
  Write-Log "closed after $([int]$watch.Elapsed.TotalSeconds)s"
  if ($StagedFolder) {
    & (Join-Path $PSScriptRoot "test-clean-install.ps1") -InstallerFolder $StagedFolder -ResultFolder $ResultFolder
    if ($LASTEXITCODE -ne 0 -or (Get-ExeVersion $exe) -ne $newNumbers) {
      Finish "FAIL" "staged upgrade failed or incorrect executable version"
    }
    $new = Wait-Until { Get-Ready } $StartLimitSeconds
    if (-not $new) { Finish "FAIL" "the updated app did not say ready within $StartLimitSeconds s" }
    & (Join-Path $PSScriptRoot "test-update-project.ps1") -Action check -BaseUrl $new -ResultFolder $ResultFolder
    Finish "PASS" "installed staged $NewVersion over $oldVersion, started and kept the project"
  }

  $watch.Restart()
  $updated = Wait-Until { ((Get-ExeVersion $exe) -eq $newNumbers) -and -not (Get-Process | Where-Object { $_.ProcessName -like "CreativeField-Setup*" -or $_.ProcessName -eq "installer" }) } $InstallLimitSeconds
  if (-not $updated) { Finish "FAIL" "after closing, CreativeField.exe is still $(Get-ExeVersion $exe), expected $NewVersion" }
  Write-Log "installed $NewVersion after $([int]$watch.Elapsed.TotalSeconds)s"

  $watch.Restart()
  if (-not (Get-Process -Name "CreativeField" -ErrorAction SilentlyContinue)) { Start-Process -FilePath $exe | Out-Null }
  $answered = Wait-Until { Get-Ready } $StartLimitSeconds
  if (-not $answered) { Finish "FAIL" "the updated app did not say ready within $StartLimitSeconds s" }
  & (Join-Path $PSScriptRoot "test-update-project.ps1") -Action check -BaseUrl $answered -ResultFolder $ResultFolder
  Finish "PASS" "$oldVersion updated itself to $NewVersion and answers at $answered (first answer $([int]$watch.Elapsed.TotalSeconds)s)"
} catch {
  Finish "FAIL" "unexpected error: $($_.Exception.Message)"
}
