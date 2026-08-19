# =============================================================================
# Agentic Game Engine - Upstream Submodule Synchronization Script (PowerShell)
# =============================================================================
$ErrorActionPreference = "Continue"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir

Write-Host "==> Synchronizing upstream submodules in $RootDir..." -ForegroundColor Cyan

# 1. Sync Godot Engine
$engineDir = Join-Path $RootDir "engine"
if (Test-Path $engineDir) {
    Write-Host "  -> Syncing engine/ (Godot Engine)..." -ForegroundColor Yellow
    Push-Location $engineDir
    try {
        git fetch upstream
        git checkout upstream-tracking 2>$null
        if ($LASTEXITCODE -ne 0) {
            git checkout -b upstream-tracking upstream/master
        }
        git merge upstream/master
        Write-Host "  [OK] engine/ sync step complete." -ForegroundColor Green
    } catch {
        Write-Host "  [INFO] Upstream remote or branch not yet initialized for engine/." -ForegroundColor DarkGray
    } finally {
        Pop-Location
    }
}

# 2. Sync OpenCode IDE
$ideDir = Join-Path $RootDir "ide"
if (Test-Path $ideDir) {
    Write-Host "  -> Syncing ide/ (OpenCode)..." -ForegroundColor Yellow
    Push-Location $ideDir
    try {
        git fetch upstream
        git checkout upstream-tracking 2>$null
        if ($LASTEXITCODE -ne 0) {
            git checkout -b upstream-tracking upstream/main
        }
        git merge upstream/main
        Write-Host "  [OK] ide/ sync step complete." -ForegroundColor Green
    } catch {
        Write-Host "  [INFO] Upstream remote or branch not yet initialized for ide/." -ForegroundColor DarkGray
    } finally {
        Pop-Location
    }
}

Write-Host "==> Upstream synchronization complete." -ForegroundColor Cyan
