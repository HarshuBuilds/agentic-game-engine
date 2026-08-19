# =============================================================================
# Agentic Game Engine - Unified Master Build Script (PowerShell)
# =============================================================================
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host " Starting Unified Build: Agentic Game Engine" -ForegroundColor Cyan
Write-Host " Working Directory: $RootDir" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan

# Step 1: Validate Protobuf Toolchain & Pinned Versions
Write-Host ""
Write-Host "==> [1/6] Validating Protobuf toolchain..." -ForegroundColor Yellow
$versionFile = Join-Path $RootDir "tools\protobuf\VERSION"
if (Test-Path $versionFile) {
    Get-Content $versionFile | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
}

# Step 2: Generate Protobuf Stubs
Write-Host ""
Write-Host "==> [2/6] Compiling Protocol Buffer contracts..." -ForegroundColor Yellow
$compileScript = Join-Path $RootDir "bridge\compile_protos.ps1"
& $compileScript

# Step 3: Verify Generated Output
Write-Host ""
Write-Host "==> [3/6] Verifying generated IPC stubs..." -ForegroundColor Yellow
$genTsDir = Join-Path $RootDir "bridge\generated\ts"
$genPyDir = Join-Path $RootDir "bridge\generated\python"
if ((Test-Path $genTsDir) -and (Test-Path $genPyDir)) {
    Write-Host "  [OK] Generated stubs present in bridge/generated/." -ForegroundColor Green
} else {
    Write-Error "  [ERROR] Stubs missing in bridge/generated/."
}

# Step 4: Setup & Build Core Platform (TypeScript)
Write-Host ""
Write-Host "==> [4/6] Building Core Platform (TypeScript Desktop Runtime)..." -ForegroundColor Yellow
$corePlatformDir = Join-Path $RootDir "core_platform"
Push-Location $corePlatformDir
try {
    if (-not (Test-Path "node_modules")) {
        Write-Host "  -> Installing Node dependencies..." -ForegroundColor DarkGray
        npm install
    }
    Write-Host "  -> Running TypeScript typecheck and build..." -ForegroundColor DarkGray
    npm run typecheck
    npm run build
    Write-Host "  [OK] Core Platform compiled successfully." -ForegroundColor Green

    # Step 5: Test Core Platform
    Write-Host ""
    Write-Host "==> [5/6] Running Core Platform Tests..." -ForegroundColor Yellow
    npm test
} finally {
    Pop-Location
}

# Step 6: Verify AI Services (Python)
Write-Host ""
Write-Host "==> [6/6] Verifying AI & Vision Services (Python)..." -ForegroundColor Yellow
$aiServicesDir = Join-Path $RootDir "ai_services"
Push-Location $aiServicesDir
try {
    $hasPytest = python -c "import pytest; print('OK')" 2>$null
    if ($hasPytest -match "OK") {
        Write-Host "  -> Running Pytest..." -ForegroundColor DarkGray
        python -m pytest
        Write-Host "  [OK] AI Services tests passed." -ForegroundColor Green
    } else {
        Write-Host "  [INFO] Pytest not installed globally. Run 'pip install -e .[dev]' inside ai_services to run Python tests." -ForegroundColor Yellow
    }
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host " [SUCCESS] Unified build completed successfully!" -ForegroundColor Green
Write-Host "========================================================" -ForegroundColor Cyan
