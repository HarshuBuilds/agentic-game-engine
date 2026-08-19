# ==============================================================================
# Agentic Game Engine - IPC Protobuf Compilation Script (Windows PowerShell)
# ==============================================================================

$ErrorActionPreference = "Continue"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

$ProtoSrc = ".\proto\agent_engine.proto"
$OutCpp = ".\generated\cpp"
$OutPy = ".\generated\python"
$OutTs = ".\generated\ts"

New-Item -ItemType Directory -Force -Path $OutCpp, $OutPy, $OutTs | Out-Null

Write-Host ">>> Compiling Protobufs from $ProtoSrc..." -ForegroundColor Cyan

# 1. Python Target
try {
    $hasGrpcTools = python -c "import grpc_tools.protoc" 2>$null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "  [Python] Generating gRPC code..." -ForegroundColor Green
        python -m grpc_tools.protoc -I.\proto --python_out=$OutPy --grpc_python_out=$OutPy $ProtoSrc
    } else {
        Write-Host "  [Python] Note: grpc_tools not detected in host python (run: pip install grpcio-tools)" -ForegroundColor Yellow
    }
} catch {
    Write-Warning "Python gRPC generation skipped."
}

# 2. C++ Target
if (Get-Command protoc -ErrorAction SilentlyContinue) {
    Write-Host "  [C++] Generating C++ code with protoc..." -ForegroundColor Green
    protoc -I.\proto --cpp_out=$OutCpp $ProtoSrc
} else {
    Write-Host "  [C++] Skipped: protoc not found in PATH." -ForegroundColor Yellow
}

# 3. TypeScript Target
Write-Host "  [TypeScript] Note: Core platform uses dynamic proto loading via @grpc/proto-loader." -ForegroundColor Gray
Write-Host "Protobuf compilation process finished." -ForegroundColor Cyan
