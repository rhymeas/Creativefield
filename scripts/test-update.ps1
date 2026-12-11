<#
  Update check for Windows: proves that an installed older CreativeField updates itself to a new release, as a
  user would see it. Used after every release on GitHub's fresh Windows machine (.github/workflows/install-check.yml).
  Writes one PASS or FAIL line with timings to <ResultFolder>\update.log (and to the console).

  Steps and limits:
    old        the previous release is installed and started by test-clean-install.ps1 (it says ready)
    download   the running app finds the new version by itself and downloads it into its update folder
               (%LOCALAPPDATA%\<name>-updater\pending), at most 10 minutes
    close      the window is closed as a user would; the app stops and installs the update on its way out
    new        the installed CreativeField.exe carries the new version, at most 5 minutes
    answer     the updated app starts and says ready, at most 5 minutes
#>
param(
  [Parameter(Mandatory = $true)][string]$OldInstallerFolder,
  [Parameter(Mandatory = $true)][string]$NewVersion,
  [Parameter(Mandatory = $true)][string]$ResultFolder,
  [int]$DownloadLimitSeconds = 600,
  [int]$InstallLimitSeconds = 300,
  [int]$StartLimitSeconds = 300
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
function Get-Ready {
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
  $oldVersion = (Get-Item $exe).VersionInfo.ProductVersion
  Write-Log "old version running: $oldVersion"
  if ($oldVersion -eq $NewVersion) { Finish "FAIL" "the old installer already is $NewVersion; nothing to update from" }

  $watch = [Diagnostics.Stopwatch]::StartNew()
  $pending = Wait-Until { Get-ChildItem -Path "$env:LOCALAPPDATA\*-updater\pending" -Filter "*$NewVersion*.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 } $DownloadLimitSeconds
  if (-not $pending) { Finish "FAIL" "the app did not download $NewVersion within $DownloadLimitSeconds s (update folder: $(@(Get-ChildItem "$env:LOCALAPPDATA\*-updater" -Recurse -ErrorAction SilentlyContinue | ForEach-Object Name) -join ', '))" }
  # electron-updater writes the file under a temporary name and renames it when the checksum is right.
  Start-Sleep -Seconds 5
  Write-Log ("downloaded by the app: {0} ({1:N0} MB) after {2}s" -f $pending.Name, ($pending.Length / 1MB), [int]$watch.Elapsed.TotalSeconds)

  $watch.Restart()
  Get-Process -Name "CreativeField" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }
  $closed = Wait-Until { -not (Get-Process -Name "CreativeField" -ErrorAction SilentlyContinue) } 90
  if (-not $closed) { Finish "FAIL" "the app was still running 90 s after its window was closed" }
  Write-Log "closed after $([int]$watch.Elapsed.TotalSeconds)s"

  $watch.Restart()
  $updated = Wait-Until { (Test-Path $exe) -and ((Get-Item $exe).VersionInfo.ProductVersion -eq $NewVersion) -and -not (Get-Process | Where-Object { $_.ProcessName -like "CreativeField-Setup*" }) } $InstallLimitSeconds
  if (-not $updated) { Finish "FAIL" "after closing, CreativeField.exe is still $((Get-Item $exe -ErrorAction SilentlyContinue).VersionInfo.ProductVersion), expected $NewVersion" }
  Write-Log "installed $NewVersion after $([int]$watch.Elapsed.TotalSeconds)s"

  $watch.Restart()
  if (-not (Get-Process -Name "CreativeField" -ErrorAction SilentlyContinue)) { Start-Process -FilePath $exe | Out-Null }
  $answered = Wait-Until { Get-Ready } $StartLimitSeconds
  if (-not $answered) { Finish "FAIL" "the updated app did not say ready within $StartLimitSeconds s" }
  Finish "PASS" "$oldVersion updated itself to $NewVersion and answers at $answered (first answer $([int]$watch.Elapsed.TotalSeconds)s)"
} catch {
  Finish "FAIL" "unexpected error: $($_.Exception.Message)"
}
