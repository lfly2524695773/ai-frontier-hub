<#
.SYNOPSIS
    Local Windows build, secret-gate verification, and SCP static deployment script for ai-frontier-hub.

.DESCRIPTION
    1. Builds the pure-static Vite bundle locally in web/dist/ (never builds on VPS).
    2. Runs scripts/check_secrets.py --path web/dist to guarantee zero leaked keys in build artifacts.
    3. Packages static assets into a single .tar.gz archive locally, uploads via SCP, and extracts on remote while cleaning stale assets/ without touching Caddy/Nginx/firewall configs.
    4. Protects VPS cron-generated data/*.json by default unless -IncludeData is explicitly passed.
    5. Optionally updates /usr/local/bin/vps_sync_data.sh (converting to LF + secret scan) when -UpdateSyncScript is passed.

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
    [switch]$UpdateSyncScript,
    [string]$RemoteSyncScriptPath = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$WebDir = Join-Path $RepoRoot "web"
$DistDir = Join-Path $WebDir "dist"
$SecretScanner = Join-Path $RepoRoot "scripts\check_secrets.py"
$LocalSyncScript = Join-Path $RepoRoot "scripts\vps_sync_data.sh"
$DefaultRemoteSyncScriptPath = "/usr/local/bin/vps_sync_data.sh"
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
            elseif ($k -eq "DEPLOY_SYNC_SCRIPT_PATH" -and -not $RemoteSyncScriptPath) { $RemoteSyncScriptPath = $v }
        }
    }
}

if (-not $RemoteSyncScriptPath) {
    $RemoteSyncScriptPath = $DefaultRemoteSyncScriptPath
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
    Write-Host "  (Add -UpdateSyncScript to also update ${RemoteSyncScriptPath} on VPS)" -ForegroundColor Gray
    exit 0
}

$CleanRemotePath = $RemotePath.Trim().TrimEnd("/")
if ([string]::IsNullOrWhiteSpace($CleanRemotePath) -or $CleanRemotePath -eq "/" -or $CleanRemotePath -match "[\r\n]") {
    throw "Unsafe or invalid -RemotePath: '$RemotePath' (must be non-empty, single-line, and not '/')."
}

Write-Host "==> [3/3] Packaging and deploying static bundle to ${Target}:${CleanRemotePath}..." -ForegroundColor Cyan
$ScpBaseArgs = @("-P", "$Port")
$SshBaseArgs = @("-p", "$Port")
if ($SshKey) {
    $ScpBaseArgs += @("-i", $SshKey)
    $SshBaseArgs += @("-i", $SshKey)
}

if (-not (Get-Command "tar.exe" -ErrorAction SilentlyContinue)) {
    throw "Required Windows tool 'tar.exe' not found in PATH."
}

$DeployGuid = [Guid]::NewGuid().ToString("N")
$TarFileName = "ai-frontier-deploy-${DeployGuid}.tar.gz"
$TempTarPath = Join-Path ([System.IO.Path]::GetTempPath()) $TarFileName
$RemoteTempTar = "/tmp/${TarFileName}"

try {
    if ($IncludeData) {
        Write-Host "    Mode: Full archive (including data/data.json and data/daily_skills.json)" -ForegroundColor Yellow
        & tar.exe -czf $TempTarPath -C $DistDir .
    }
    else {
        Write-Host "    Mode: Safe UI archive (excluding data/ to preserve remote cron data/*.json)" -ForegroundColor Green
        & tar.exe -czf $TempTarPath --exclude=data -C $DistDir .
    }

    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $TempTarPath)) {
        throw "Failed to create deployment archive with tar.exe (exit code $LASTEXITCODE)."
    }

    $ArchiveSizeKb = [Math]::Round((Get-Item $TempTarPath).Length / 1KB, 1)
    Write-Host "    Uploading single archive (${ArchiveSizeKb} KB) via SCP..." -ForegroundColor Gray
    & scp @ScpBaseArgs $TempTarPath "${Target}:${RemoteTempTar}"
    if ($LASTEXITCODE -ne 0) {
        throw "SCP archive upload failed with exit code $LASTEXITCODE."
    }

    Write-Host "    Extracting archive on remote and cleaning stale assets/..." -ForegroundColor Gray
    # Single-line POSIX sh command using only single quotes so Windows PowerShell 5.1 does not strip double quotes
    $EscapedRemotePath = $CleanRemotePath.Replace("'", "'\''")
    $RemoteCmd = "set -eu; trap 'rm -f $RemoteTempTar' EXIT; test -n '$EscapedRemotePath' && test '$EscapedRemotePath' != '/'; mkdir -p '$EscapedRemotePath'; tar -tzf $RemoteTempTar >/dev/null; rm -rf '$EscapedRemotePath/assets'; tar --no-same-owner -xzf $RemoteTempTar -C '$EscapedRemotePath'"

    & ssh @SshBaseArgs $Target $RemoteCmd
    if ($LASTEXITCODE -ne 0) {
        throw "Remote extraction failed with exit code $LASTEXITCODE."
    }
}
finally {
    if (Test-Path $TempTarPath) {
        Remove-Item -Path $TempTarPath -Force -ErrorAction SilentlyContinue
    }
}

if ($UpdateSyncScript) {
    $CleanRemoteSyncScriptPath = $RemoteSyncScriptPath.Trim()
    if ([string]::IsNullOrWhiteSpace($CleanRemoteSyncScriptPath) -or -not $CleanRemoteSyncScriptPath.StartsWith("/") -or $CleanRemoteSyncScriptPath -match "[\r\n]") {
        throw "Unsafe or invalid -RemoteSyncScriptPath: '$RemoteSyncScriptPath' (must be a single-line absolute POSIX path)."
    }

    Write-Host "==> [Optional] Updating remote VPS sync script (${CleanRemoteSyncScriptPath})..." -ForegroundColor Cyan
    if (-not (Test-Path $LocalSyncScript)) {
        throw "Sync script not found: $LocalSyncScript"
    }

    # Normalize to LF line endings in a temp file and pass through the Hard Security Gate
    $RawContent = [System.IO.File]::ReadAllText($LocalSyncScript)
    $LfContent = $RawContent.Replace("`r`n", "`n").Replace("`r", "`n")
    $TempLfPath = Join-Path ([System.IO.Path]::GetTempPath()) ("vps_sync_data-" + [Guid]::NewGuid().ToString("N") + ".sh")

    try {
        $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($TempLfPath, $LfContent, $Utf8NoBom)

        python $SecretScanner --path $TempLfPath
        if ($LASTEXITCODE -ne 0) {
            throw "Security Gate BLOCKED sync script upload! Secret detected in scripts/vps_sync_data.sh."
        }

        & scp @ScpBaseArgs $TempLfPath "${Target}:${CleanRemoteSyncScriptPath}"
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to upload sync script to ${Target}:${CleanRemoteSyncScriptPath} (exit code $LASTEXITCODE)."
        }

        $EscapedSyncScriptPath = $CleanRemoteSyncScriptPath.Replace("'", "'\''")
        & ssh @SshBaseArgs $Target "chmod +x '$EscapedSyncScriptPath'"
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to chmod +x ${CleanRemoteSyncScriptPath} via SSH (exit code $LASTEXITCODE)."
        }

        Write-Host "    Updated and marked executable: ${CleanRemoteSyncScriptPath} (LF normalized)" -ForegroundColor Green
    }
    finally {
        if (Test-Path $TempLfPath) {
            Remove-Item -Path $TempLfPath -Force -ErrorAction SilentlyContinue
        }
    }
}

Write-Host "==> Deployment completed cleanly." -ForegroundColor Green
