#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$cp = Join-Path $PSScriptRoot "..\core_platform" | Resolve-Path
Push-Location $cp
try {
  npm ci
  npm run build
  npm run ui:build
  npx tsc -p tsconfig.json --noEmit
  npx vitest run
  npx electron-builder --win nsis portable --config electron-builder.yml
} finally { Pop-Location }
