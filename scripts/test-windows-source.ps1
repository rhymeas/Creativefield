# Only for a disposable runner. No models, GPU or previously configured CreativeField required.
$ErrorActionPreference = "Stop"
if ($env:GITHUB_ACTIONS -ne "true" -or $env:RUNNER_ENVIRONMENT -ne "github-hosted") {
  throw "Run this check in the Windows rehearsal workflow."
}
function Wait-ForEndpoint($process, $uri, $seconds, $pattern, $log) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($watch.Elapsed.TotalSeconds -lt $seconds -and !$process.HasExited) {
    try {
      $reply = Invoke-WebRequest -UseBasicParsing -TimeoutSec 4 -Uri $uri
      if ($reply.StatusCode -eq 200 -and $reply.Content -match $pattern) {
        Write-Host ("PASS {0} after {1}s" -f $uri, [int]$watch.Elapsed.TotalSeconds)
        return
      }
    } catch { }
    Start-Sleep -Seconds 2
  }
  Get-Content "$log.out", "$log.err" -Tail 30 -ErrorAction SilentlyContinue
  throw "No valid answer at $uri"
}
if ((Test-Path node_modules) -or (Test-Path dist) -or (Test-Path .comfyfield)) { throw "Not a fresh source tree" }
$env:COMFYFIELD_NO_BROWSER = '1'
$log = Join-Path $env:RUNNER_TEMP source
$app = Start-Process -FilePath $env:ComSpec -ArgumentList '/d /s /c ""%CD%\Start CreativeField.bat""' -WindowStyle Hidden -PassThru -RedirectStandardOutput "$log.out" -RedirectStandardError "$log.err"
Wait-ForEndpoint $app 'http://127.0.0.1:8787/api/v1/health' 720 '"status"\s*:\s*"ready"' $log
if (!(Test-Path dist/index.html)) { throw "Missing first build" }

# The runner has no NVIDIA card. Exercise the actual editor installation and HTTP routes in CPU mode.
$engine = Get-Content engine/engine-manifest.json -Raw | ConvertFrom-Json
$root = Join-Path $env:RUNNER_TEMP "Connected ComfyUI"
git init -q "$root"
git -C "$root" fetch --depth 1 $engine.comfyui.repo $engine.comfyui.commit
if ($LASTEXITCODE) { throw "ComfyUI download failed" }
git -C "$root" checkout -q --detach FETCH_HEAD
if ($LASTEXITCODE) { throw "ComfyUI checkout failed" }
$python = Join-Path $env:RUNNER_TEMP 'film-env\Scripts\python.exe'
py "-$($engine.python)" -m venv (Split-Path (Split-Path $python))
if ($LASTEXITCODE) { throw "Python environment failed" }
& $python -m pip install --quiet --no-cache-dir torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cpu
if ($LASTEXITCODE) { throw "CPU torch install failed" }
& $python -m pip install --quiet --no-cache-dir -r "$root/requirements.txt"
if ($LASTEXITCODE) { throw "ComfyUI dependencies failed" }
foreach ($attempt in 1..2) {
  node --import tsx scripts/install-film-studio.ts "$root" "$python"
  if ($LASTEXITCODE) { throw "Film Studio placement $attempt failed" }
}
$log = Join-Path $env:RUNNER_TEMP worker
$worker = Start-Process -FilePath $python -ArgumentList 'main.py --cpu --port 8188' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput "$log.out" -RedirectStandardError "$log.err"
Wait-ForEndpoint $worker 'http://127.0.0.1:8188/h3take/api/projects' 240 '^\s*[\[{]' $log
Wait-ForEndpoint $worker 'http://127.0.0.1:8188/h3take/editor' 30 '<html' $log
