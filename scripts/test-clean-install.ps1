<#
  Clean-machine install check for Windows: installs CreativeField silently, starts it, waits until the app
  answers on this computer, and writes one PASS or FAIL line with timings to <ResultFolder>\clean-install.log
  (and to the console). Used after every release on GitHub's fresh Windows machine
  (.github/workflows/install-check.yml); also runs in Windows Sandbox or by hand on any clean machine.

  Steps and limits:
    install   CreativeField-Setup-*.exe /S (NSIS silent), at most 5 minutes
    start     the installed CreativeField.exe is started if the installer did not start it
    answer    /api/v1/health says ready on 127.0.0.1:8787 (or the next ports up to 8797), at most 5 minutes
    packs     the installed app carries every own ComfyUI node pack its engine manifest lists (ownNodes), which
              the engine install places into custom_nodes (server/engine/own-packs.ts)
#>
param(
  [Parameter(Mandatory = $true)][string]$InstallerFolder,
  [Parameter(Mandatory = $true)][string]$ResultFolder,
  [int]$InstallLimitSeconds = 300,
  [int]$StartLimitSeconds = 300
)
$ErrorActionPreference = "Stop"
$log = Join-Path $ResultFolder "clean-install.log"
New-Item -ItemType Directory -Force -Path $ResultFolder | Out-Null
function Write-Log([string]$text) { $line = "{0:s} {1}" -f (Get-Date), $text; Add-Content -Path $log -Value $line; Write-Host $line }
function Finish([string]$verdict, [string]$detail, $installSeconds, $startSeconds) {
  Write-Log ("{0} {1} (install {2}s, first answer {3}s)" -f $verdict, $detail, $installSeconds, $startSeconds)
  if ($verdict -eq "FAIL") { exit 1 } else { exit 0 }
}

$installSeconds = "-"; $startSeconds = "-"
try {
  $installer = Get-ChildItem -Path $InstallerFolder -Filter "CreativeField-Setup-*.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $installer) { Finish "FAIL" "no CreativeField-Setup-*.exe in $InstallerFolder" $installSeconds $startSeconds }
  Write-Log "installer: $($installer.Name)"

  $watch = [Diagnostics.Stopwatch]::StartNew()
  $process = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru
  if (-not $process.WaitForExit($InstallLimitSeconds * 1000)) { Finish "FAIL" "installer still running after $InstallLimitSeconds s" ([int]$watch.Elapsed.TotalSeconds) $startSeconds }
  $installSeconds = [int]$watch.Elapsed.TotalSeconds
  if ($process.ExitCode -ne 0) { Finish "FAIL" "installer exit code $($process.ExitCode)" $installSeconds $startSeconds }

  # One-click installs go to the user's program folder; look there first, then in Program Files.
  $exe = @("$env:LOCALAPPDATA\Programs\CreativeField\CreativeField.exe", "$env:ProgramFiles\CreativeField\CreativeField.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $exe) { Finish "FAIL" "CreativeField.exe not found after install" $installSeconds $startSeconds }
  Write-Log "installed: $exe"

  $watch.Restart()
  if (-not (Get-Process -Name "CreativeField" -ErrorAction SilentlyContinue)) { Start-Process -FilePath $exe | Out-Null }

  $answered = $null
  while (-not $answered -and $watch.Elapsed.TotalSeconds -lt $StartLimitSeconds) {
    # A new minor version first asks about the earlier settings; nothing starts until it is answered.
    try { [void](& (Join-Path $PSScriptRoot "test-press-carry-over.ps1")) } catch { Write-Log "could not press the settings question: $($_.Exception.Message)" }
    foreach ($port in 8787..8797) {
      try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port/api/v1/health" -UseBasicParsing -TimeoutSec 3
        if ($response.StatusCode -eq 200 -and $response.Content -match '"status":"ready"') { $answered = "http://127.0.0.1:$port ($($response.Content))"; break }
      } catch { }
    }
    if (-not $answered) { Start-Sleep -Seconds 3 }
  }
  $startSeconds = [int]$watch.Elapsed.TotalSeconds
  if (-not $answered) { Finish "FAIL" "the app did not answer on 127.0.0.1:8787-8797 within $StartLimitSeconds s" $installSeconds $startSeconds }
  # CreativeField's own node packs ship inside the app; the engine install copies them into ComfyUI from here.
  $appFolder = Join-Path (Split-Path $exe -Parent) 'resources\app'
  $manifest = Get-Content (Join-Path $appFolder "engine\engine-manifest.json") -Raw | ConvertFrom-Json
  $packs = @($manifest.ownNodes)
  $absent = @($packs | Where-Object { -not (Test-Path (Join-Path $appFolder (Join-Path $_.path "__init__.py"))) } | ForEach-Object { $_.name })
  if ($packs.Count -lt 7) { Finish "FAIL" "the engine manifest lists $($packs.Count) own node packs, expected 7" $installSeconds $startSeconds }
  if ($absent.Count) { Finish "FAIL" "own node packs missing from the app: $($absent -join ', ')" $installSeconds $startSeconds }
  Write-Log "own node packs: $($packs.Count) shipped ($(@($packs | ForEach-Object { $_.name }) -join ', '))"
  Finish "PASS" "the app answers at $answered" $installSeconds $startSeconds
} catch {
  Finish "FAIL" "unexpected error: $($_.Exception.Message)" $installSeconds $startSeconds
}
