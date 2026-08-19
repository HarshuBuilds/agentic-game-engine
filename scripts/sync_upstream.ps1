# ==============================================================================
# Agentic Game Engine - Upstream Synchronization Script (Windows PowerShell)
# ==============================================================================

$ErrorActionPreference = "Continue"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir

Write-Host "========================================================" -ForegroundColor Cyan
Write-Host " Synchronizing Submodules with Upstream Repositories" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan

function Sync-Submodule {
    param(
        [string]$SubmodulePath,
        [string]$UpstreamUrl,
        [string]$UpstreamBranch
    )

    $targetDir = Join-Path $RootDir $SubmodulePath
    Write-Host "`n>>> Syncing $SubmodulePath..." -ForegroundColor Yellow

    if (-not (Test-Path $targetDir)) {
        Write-Host "Submodule directory $SubmodulePath not found. Initializing..."
        git -C $RootDir submodule update --init --recursive $SubmodulePath
    }

    if (-not (Test-Path $targetDir)) {
        Write-Warning "Could not find or initialize $SubmodulePath. Skipping."
        return
    }

    Push-Location $targetDir

    $remotes = git remote
    if ($remotes -notcontains "upstream") {
        Write-Host "Adding upstream remote ($UpstreamUrl)..."
        git remote add upstream $UpstreamUrl
    }

    Write-Host "Fetching upstream changes..."
    git fetch upstream --tags

    $branches = git branch --list upstream-tracking
    if ($branches) {
        git checkout upstream-tracking
    } else {
        git checkout -b upstream-tracking "upstream/$UpstreamBranch"
    }

    Write-Host "Merging upstream/$UpstreamBranch into upstream-tracking..."
    git merge "upstream/$UpstreamBranch"

    Write-Host "Submodule $SubmodulePath sync complete." -ForegroundColor Green
    Pop-Location
}

# 1. Sync Godot Engine
Sync-Submodule -SubmodulePath "engine" -UpstreamUrl "https://github.com/godotengine/godot.git" -UpstreamBranch "master"

# 2. Sync OpenCode / VSCodium IDE
Sync-Submodule -SubmodulePath "ide" -UpstreamUrl "https://github.com/VSCodium/vscodium.git" -UpstreamBranch "main"

Write-Host "`n========================================================" -ForegroundColor Cyan
Write-Host " Upstream Synchronization Finished." -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
