<#
  A person's project survives an update. -Action create makes one project in the running app and remembers its id
  in <ResultFolder>\project.json; -Action check, run against the updated app, fails when that project is gone.
  Used by scripts/test-update.ps1. Checking the built app with data in it follows T3 Code's smoke test
  (MIT, github.com/pingdotgg/t3code, scripts/smoke-desktop-app.ts).
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet("create", "check")][string]$Action,
  [Parameter(Mandatory = $true)][string]$BaseUrl,
  [Parameter(Mandatory = $true)][string]$ResultFolder
)
$ErrorActionPreference = "Stop"
$saved = Join-Path $ResultFolder "project.json"
# The first answer of /auth/me signs the person of this computer in and sets the session cookie.
Invoke-RestMethod -Uri "$BaseUrl/api/v1/auth/me" -SessionVariable session -TimeoutSec 30 | Out-Null
$headers = @{ Origin = $BaseUrl }
$workspace = @(Invoke-RestMethod -Uri "$BaseUrl/api/v1/workspaces" -WebSession $session -TimeoutSec 30)[0].id
$projects = "$BaseUrl/api/v1/workspaces/$workspace/projects"
if ($Action -eq "create") {
  $made = Invoke-RestMethod -Uri $projects -Method Post -WebSession $session -Headers $headers -ContentType "application/json" -Body '{"name":"Made before the update"}' -TimeoutSec 30
  if (-not $made.id) { throw "no project id in the answer" }
  @{ id = $made.id } | ConvertTo-Json | Set-Content -Path $saved -Encoding utf8
  Write-Host "project made: $($made.id)"
} else {
  $wanted = (Get-Content -Path $saved -Raw | ConvertFrom-Json).id
  $found = @(Invoke-RestMethod -Uri $projects -WebSession $session -TimeoutSec 30) | ForEach-Object { $_ } | Where-Object { $_.id -eq $wanted }
  if (-not $found) { throw "the project made before the update is gone: $wanted" }
  Write-Host "project kept: $wanted"
}
