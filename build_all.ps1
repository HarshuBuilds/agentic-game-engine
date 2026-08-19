# ==============================================================================
# Agentic Game Engine - Unified Build Script (Windows PowerShell)
# ==============================================================================

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

Write-Host "========================================================" -ForegroundColor Cyan
Write-Host " Starting Unified Build: Agentic Game Engine" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan

# Step 1: Compile IPC Protobuf Definitions
Write-Host "`n>>> [1/4] Compiling IPC Protobuf Definitions..." -ForegroundColor Yellow
if (Test-Path ".\bridge\compile_protos.ps1") {
    & ".\bridge\compile_protos.ps1"
} else {
    Write-Warning "bridge/compile_protos.ps1 not found. Skipping."
}

# Step 2: Build Core Platform (TypeScript)
Write-Host "`n>>> [2/4] Building Core Platform (TypeScript)..." -ForegroundColor Yellow
if (Test-Path ".\core_platform") {
    Push-Location ".\core_platform"
    if (Get-Command npm -ErrorAction SilentlyContinue) {
        Write-Host "Running npm install & build..."
        npm install
        npm run build
    } else {
        Write-Warning "npm not found on PATH."
    }
    Pop-Location
}

# Step 3: Setup AI Runtime (Python)
Write-Host "`n>>> [3/4] Initializing AI Runtime (Python)..." -ForegroundColor Yellow
if (Test-Path ".\agent_runtime") {
    Push-Location ".\agent_runtime"
    if (Get-Command poetry -ErrorAction SilentlyContinue) {
        poetry install
    } elseif (Get-Command python -ErrorAction SilentlyContinue) {
        python -m pip install -e .
    } else {
        Write-Warning "Python not found on PATH."
    }
    Pop-Location
}

# Step 4: Engine Submodule Check
Write-Host "`n>>> [4/4] Verifying Engine & Submodule Status..." -ForegroundColor Yellow
if (Test-Path ".\engine\SConstruct") {
    Write-Host "Godot engine submodule detected. To compile Godot engine for Windows:" -ForegroundColor Green
    Write-Host "  cd engine; scons platform=windows target=editor"
} else {
    Write-Host "Note: Engine submodule not yet initialized. Run 'git submodule update --init --recursive' when ready." -ForegroundColor Gray
}

Write-Host "`n========================================================" -ForegroundColor Cyan
Write-Host " Build Preparation Complete!" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
