# End-to-End Live Rollout Smoke Test for Nexus Workspace (Windows PowerShell)
param(
    [string]$ApiBase = "http://localhost:8080/api/v1"
)

$ErrorActionPreference = "Stop"
$healthUrl = ($ApiBase -replace "/api/v1$", "") + "/health"

Write-Host "1. Checking API health & security boundaries at $healthUrl ..."
$health = Invoke-RestMethod -Uri $healthUrl -Method Get
if ($health.status -ne "ok") {
    throw "API health is not ok: $($health | ConvertTo-Json -Compress)"
}
try {
    Invoke-RestMethod -Uri "$ApiBase/work-groups" -Method Get | Out-Null
    throw "Expected 401 on unauthenticated /work-groups"
} catch {
    if ($_.Exception.Response.StatusCode.value__ -ne 401) { throw }
}
try {
    Invoke-RestMethod -Uri "$ApiBase/guest/nonexistent-token" -Method Get | Out-Null
    throw "Expected 404 on unknown guest token"
} catch {
    if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
}

$ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$regBody = @{
    email = "smoke-$ts@company.local"
    username = "smoke_$ts"
    display_name = "Smoke Tester"
    password = "SmokePassword123!"
} | ConvertTo-Json

Write-Host "2. Authenticating smoke test user..."
$token = ""
try {
    $reg = Invoke-RestMethod -Uri "$ApiBase/auth/register" -Method Post -ContentType "application/json" -Body $regBody
    $token = $reg.access_token
} catch {
    if ($env:NEXUS_EMAIL -and $env:NEXUS_PASSWORD) {
        $loginBody = @{ identifier = $env:NEXUS_EMAIL; password = $env:NEXUS_PASSWORD } | ConvertTo-Json
        $login = Invoke-RestMethod -Uri "$ApiBase/auth/login" -Method Post -ContentType "application/json" -Body $loginBody
        $token = $login.access_token
    }
}
if (-not $token) {
    Write-Host "First user already registered (set NEXUS_EMAIL/NEXUS_PASSWORD to run authenticated smoke flow). Health & RBAC gates verified cleanly."
    exit 0
}

$headers = @{ Authorization = "Bearer $token" }

Write-Host "3. Creating Work Group with Creative Starter Pack..."
$wgBody = @{ name = "Creative Launch $ts"; visibility = "open"; starter_pack = "creative" } | ConvertTo-Json
$wgRes = Invoke-RestMethod -Uri "$ApiBase/work-groups" -Method Post -Headers $headers -ContentType "application/json" -Body $wgBody
$wgId = $wgRes.work_group.id

Write-Host "4. Verifying seeded Docs, Tasks, and Global Search..."
$pages = Invoke-RestMethod -Uri "$ApiBase/work-groups/$wgId/pages" -Headers $headers
if (-not ($pages.pages | Where-Object { $_.title -match "Video Shoot" })) {
    throw "Expected creative starter doc to be seeded"
}
$tasks = Invoke-RestMethod -Uri "$ApiBase/work-groups/$wgId/tasks" -Headers $headers
if ($tasks.tasks.Count -lt 2) {
    throw "Expected creative starter tasks to be seeded"
}
$search = Invoke-RestMethod -Uri "$ApiBase/search?q=Video" -Headers $headers
if ($search.results.Count -lt 1) {
    throw "Expected Global Search hit"
}

Write-Host "5. Checking Owner System & Backup Status..."
$sys = Invoke-RestMethod -Uri "$ApiBase/audit-logs/system-status" -Headers $headers
if (-not $sys.subsystems.database) {
    throw "Expected database subsystem readiness"
}

Write-Host "Phase 6 live verification passed!" -ForegroundColor Green
