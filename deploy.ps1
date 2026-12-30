<#
.SYNOPSIS
    Local Windows build, secret-gate verification, and SCP static deployment script for ai-frontier-hub.

.DESCRIPTION
    1. Builds the pure-static Vite bundle locally in web/dist/ (never builds on VPS).
    2. Runs scripts/check_secrets.py --path web/dist to guarantee zero leaked keys in build artifacts.
    3. Uploads static assets via SCP to the remote static directory without touching Caddy/Nginx/firewall configs.
    4. Protects VPS cron-generated data/*.json by default unless -IncludeData is explicitly passed.
    5. Optionally updates /usr/local/bin/sync-ai-feed.sh (converting to LF + secret scan) when -UpdateSyncScript is passed.

.EXAMPLE
    .\deploy.ps1 -Target "user@your-vps-host" -RemotePath "/var/www/ai-frontier-hub"

.EXAMPLE
    .\deploy.ps1 -Target "user@your-vps-host" -RemotePath "/var/www/ai-frontier-hub" -IncludeData

.EXAMPLE
    .\deploy.ps1 -UpdateSyncScript
#>

[CmdletBinding()]
param(
    [string]$Target = "",
    [string]$RemotePath = "",
    [int]$Port = 22,
    [string]$SshKey = "",
    [switch]$IncludeData,
    [switch]$SkipBuild,
    [switch]$UpdateSyncScript
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$WebDir = Join-Path $RepoRoot "web"
$DistDir = Join-Path $WebDir "dist"
$SecretScanner = Join-Path $RepoRoot "scripts\check_secrets.py"
$LocalSyncScript = Join-Path $RepoRoot "scripts\vps_sync_data.sh"
$RemoteSyncScriptPath = "/usr/local/bin/sync-ai-feed.sh"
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
    Write-Host '  (Add -IncludeData on initial deployment to upload initial data/*.json)' -ForegroundColor Gray
    Write-Host '  (Add -UpdateSyncScript to also update /usr/local/bin/sync-ai-feed.sh on VPS)' -ForegroundColor Gray
    exit 0
}

Write-Host "==> [3/3] Deploying static files to ${Target}:${RemotePath} via SCP..." -ForegroundColor Cyan
$ScpBaseArgs = @("-P", "$Port")
$SshBaseArgs = @("-p", "$Port")
if ($SshKey) {
    $ScpBaseArgs += @("-i", $SshKey)
    $SshBaseArgs += @("-i", $SshKey)
}

$ScpDirArgs = $ScpBaseArgs + @("-r")

if ($IncludeData) {
    Write-Host "    Mode: Full upload (including data/data.json and data/daily_skills.json)" -ForegroundColor Yellow
    $ItemsToUpload = Get-ChildItem -Path $DistDir -Force | ForEach-Object { $_.FullName }
    & scp @ScpDirArgs @ItemsToUpload "${Target}:${RemotePath}/"
}
else {
    Write-Host "    Mode: Safe UI upload (preserving remote cron data/*.json)" -ForegroundColor Green
    $ItemsToUpload = Get-ChildItem -Path $DistDir -Force | Where-Object { $_.Name -ne "data" } | ForEach-Object { $_.FullName }
    & scp @ScpDirArgs @ItemsToUpload "${Target}:${RemotePath}/"
}

if ($LASTEXITCODE -ne 0) {
    throw "SCP upload failed with exit code $LASTEXITCODE."
}

if ($UpdateSyncScript) {
    Write-Host "==> [Optional] Updating remote VPS sync script (${RemoteSyncScriptPath})..." -ForegroundColor Cyan
    if (-not (Test-Path $LocalSyncScript)) {
        throw "Sync script not found: $LocalSyncScript"
    }

    # Normalize to LF line endings in a temp file and pass through the Hard Security Gate
    $RawContent = [System.IO.File]::ReadAllText($LocalSyncScript)
    $LfContent = $RawContent.Replace("`r`n", "`n").Replace("`r", "`n")
    $TempLfPath = Join-Path ([System.IO.Path]::GetTempPath()) ("sync-ai-feed-" + [Guid]::NewGuid().ToString("N") + ".sh")

    try {
        $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($TempLfPath, $LfContent, $Utf8NoBom)

        python $SecretScanner --path $TempLfPath
        if ($LASTEXITCODE -ne 0) {
            throw "Security Gate BLOCKED sync script upload! Secret detected in scripts/vps_sync_data.sh."
        }

        & scp @ScpBaseArgs $TempLfPath "${Target}:${RemoteSyncScriptPath}"
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to upload sync script to ${Target}:${RemoteSyncScriptPath} (exit code $LASTEXITCODE)."
        }

        & ssh @SshBaseArgs $Target "chmod +x ${RemoteSyncScriptPath}"
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to chmod +x ${RemoteSyncScriptPath} via SSH (exit code $LASTEXITCODE)."
        }

        Write-Host "    Updated and marked executable: ${RemoteSyncScriptPath} (LF normalized)" -ForegroundColor Green
    }
    finally {
        if (Test-Path $TempLfPath) {
            Remove-Item -Path $TempLfPath -Force -ErrorAction SilentlyContinue
        }
    }
}

Write-Host "==> Deployment completed cleanly." -ForegroundColor Green
