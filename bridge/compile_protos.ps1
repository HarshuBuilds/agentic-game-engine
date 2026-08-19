# =============================================================================
# Agentic Game Engine - Protocol Buffer Compiler Script (PowerShell)
# Pinned versions documented in tools/protobuf/VERSION
# =============================================================================
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $ScriptDir
$ProtoDir = Join-Path $ScriptDir "proto"
$GenDir = Join-Path $ScriptDir "generated"

$GenTS = Join-Path $GenDir "ts"
$GenPY = Join-Path $GenDir "python"
$GenCPP = Join-Path $GenDir "cpp"

New-Item -ItemType Directory -Force -Path $GenTS | Out-Null
New-Item -ItemType Directory -Force -Path $GenPY | Out-Null
New-Item -ItemType Directory -Force -Path $GenCPP | Out-Null

Write-Host "==> Compiling Protocol Buffers from $ProtoDir..." -ForegroundColor Cyan

# 1. Generate Python Stubs
try {
    $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($pythonCmd) {
        $hasGrpcTools = python -c "import grpc_tools.protoc; print('OK')" 2>$null
        if ($hasGrpcTools -match "OK") {
            Write-Host "  -> Compiling Python stubs via grpc_tools.protoc..." -ForegroundColor Green
            $protoFiles = Get-ChildItem -Path $ProtoDir -Filter *.proto | ForEach-Object { $_.FullName }
            python -m grpc_tools.protoc `
                "-I=$ProtoDir" `
                "--python_out=$GenPY" `
                "--grpc_python_out=$GenPY" `
                @protoFiles
            
            $initPy = Join-Path $GenPY "__init__.py"
            if (-not (Test-Path $initPy)) {
                New-Item -ItemType File -Path $initPy -Force | Out-Null
            }
            Write-Host "  [OK] Python stubs generated." -ForegroundColor Green
        } else {
            Write-Host "  [INFO] python grpc_tools not installed. Using committed python stubs." -ForegroundColor Yellow
        }
    }
} catch {
    Write-Host "  [WARN] Python proto generation skipped: $_" -ForegroundColor Yellow
}

# 2. Generate TypeScript Stubs
$tsProtoPlugin = Join-Path $RootDir "core_platform\node_modules\.bin\protoc-gen-ts_proto.cmd"
$protocCmd = Get-Command protoc -ErrorAction SilentlyContinue

if ($protocCmd -and (Test-Path $tsProtoPlugin)) {
    try {
        Write-Host "  -> Compiling TypeScript stubs via ts-proto..." -ForegroundColor Green
        $protoFiles = Get-ChildItem -Path $ProtoDir -Filter *.proto | ForEach-Object { $_.FullName }
        & protoc `
            "--plugin=protoc-gen-ts_proto=$tsProtoPlugin" `
            "--ts_proto_out=$GenTS" `
            "--ts_proto_opt=outputServices=grpc-js,env=node,esModuleInterop=true" `
            "-I=$ProtoDir" `
            @protoFiles
        Write-Host "  [OK] TypeScript stubs generated." -ForegroundColor Green
    } catch {
        Write-Host "  [WARN] TypeScript proto generation skipped: $_" -ForegroundColor Yellow
    }
} else {
    Write-Host "  [INFO] Standard TypeScript interfaces maintained in generated/ts." -ForegroundColor DarkGray
}

# 3. Generate C++ Stubs
if ($protocCmd) {
    try {
        Write-Host "  -> Compiling C++ stubs..." -ForegroundColor Green
        $protoFiles = Get-ChildItem -Path $ProtoDir -Filter *.proto | ForEach-Object { $_.FullName }
        & protoc `
            "-I=$ProtoDir" `
            "--cpp_out=$GenCPP" `
            @protoFiles
        Write-Host "  [OK] C++ stubs generated." -ForegroundColor Green
    } catch {
        Write-Host "  [WARN] C++ proto generation skipped: $_" -ForegroundColor Yellow
    }
} else {
    Write-Host "  [INFO] Standard C++ headers maintained in generated/cpp." -ForegroundColor DarkGray
}

Write-Host "==> Protocol Buffer generation complete." -ForegroundColor Cyan
