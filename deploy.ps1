<#
.SYNOPSIS
    Local Windows build, secret-gate verification, and SCP static deployment script for ai-frontier-hub.

.DESCRIPTION
    1. Builds the pure-static Vite bundle locally in web/dist/ (never builds on VPS).
    2. Runs scripts/check_secrets.py --path web/dist to guarantee zero leaked keys in build artifacts.
    3. Uploads static assets via SCP to the remote static directory without touching Caddy/Nginx/firewall configs.
    4. Protects VPS cron-generated data/data.json by default unless -IncludeData is explicitly passed.

.EXAMPLE
    .\deploy.ps1 -Target "user@your-vps-host" -RemotePath "/var/www/ai-frontier-hub"

.EXAMPLE
    .\deploy.ps1 -Target "user@your-vps-host" -RemotePath "/var/www/ai-frontier-hub" -IncludeData
#>

[CmdletBinding()]
param(
    [string]$Target = "",
    [string]$RemotePath = "",
    [int]$Port = 22,
    [string]$SshKey = "",
    [switch]$IncludeData,
    [switch]$SkipBuild
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$WebDir = Join-Path $RepoRoot "web"
$DistDir = Join-Path $WebDir "dist"
$SecretScanner = Join-Path $RepoRoot "scripts\check_secrets.py"
$LocalDeployEnv = Join-Path $RepoRoot ".env.deploy"

# Optional: load local gitignored .env.deploy defaults if CLI params are omitted
if (Test-Path $LocalDeployEnv) {
    Get-Content $LocalDeployEnv | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $kv = $line.Split("=", 2)
            $k = $kv[0].Trim()
            $v = $kv[1].Trim().Trim('"').Trim("'")
            if ($k -eq "DEPLOY_TARGET" -and -not $Target) { $Target = $v }
            elseif ($k -eq "DEPLOY_REMOTE_PATH" -and -not $RemotePath) { $RemotePath = $v }
            elseif ($k -eq "DEPLOY_SSH_PORT" -and $Port -eq 22 -and $v) { $Port = [int]$v }
            elseif ($k -eq "DEPLOY_SSH_KEY" -and -not $SshKey) { $SshKey = $v }
        }
    }
}

Write-Host "==> [1/3] Building static frontend locally (web/dist)..." -ForegroundColor Cyan
if (-not $SkipBuild) {
    Push-Location $WebDir
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) {
            throw "Frontend build failed with exit code $LASTEXITCODE."
        }
    }
    finally {
        Pop-Location
    }
}

if (-not (Test-Path $DistDir)) {
    throw "Build directory not found: $DistDir"
}

Write-Host "==> [2/3] Scanning build artifacts for secrets (Hard Security Gate)..." -ForegroundColor Cyan
python $SecretScanner --path $DistDir
if ($LASTEXITCODE -ne 0) {
    throw "Security Gate BLOCKED deployment! Secret detected in web/dist."
}

if (-not $Target -or -not $RemotePath) {
    Write-Host ""
    Write-Host "Build and security scan succeeded, but -Target / -RemotePath were not provided." -ForegroundColor Yellow
    Write-Host "Pass parameters directly or create a local gitignored .env.deploy file:" -ForegroundColor Yellow
    Write-Host '  .\deploy.ps1 -Target "user@your-vps-host" -RemotePath "/var/www/ai-frontier-hub"' -ForegroundColor Gray
    Write-Host '  (Add -IncludeData on initial deployment to upload initial data/data.json)' -ForegroundColor Gray
    exit 0
}

Write-Host "==> [3/3] Deploying static files to ${Target}:${RemotePath} via SCP..." -ForegroundColor Cyan
$ScpArgs = @("-P", "$Port", "-r")
if ($SshKey) {
    $ScpArgs += @("-i", $SshKey)
}

if ($IncludeData) {
    Write-Host "    Mode: Full upload (including data/data.json)" -ForegroundColor Yellow
    $ItemsToUpload = Get-ChildItem -Path $DistDir -Force | ForEach-Object { $_.FullName }
    & scp @ScpArgs @ItemsToUpload "${Target}:${RemotePath}/"
}
else {
    Write-Host "    Mode: Safe UI upload (preserving remote cron data/data.json)" -ForegroundColor Green
    $ItemsToUpload = Get-ChildItem -Path $DistDir -Force | Where-Object { $_.Name -ne "data" } | ForEach-Object { $_.FullName }
    & scp @ScpArgs @ItemsToUpload "${Target}:${RemotePath}/"
}

if ($LASTEXITCODE -ne 0) {
    throw "SCP upload failed with exit code $LASTEXITCODE."
}

Write-Host "==> Deployment completed cleanly." -ForegroundColor Green
