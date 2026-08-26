# Fetches the bundled Godot 4.3 editor binary into core_platform/resources/godot/
# Run once after cloning, or as part of build_all. Keeps the 127 MB exe out of git (GitHub 100 MB limit).
param()
$ErrorActionPreference = "Stop"
$dir = Join-Path $PSScriptRoot "..\core_platform\resources\godot" | Resolve-Path -ErrorAction SilentlyContinue
if (-not $dir) { $dir = New-Item -ItemType Directory -Force -Path "$PSScriptRoot\..\core_platform\resources\godot" }
$exe = Join-Path $dir "Godot_v4.3-stable_win64.exe"
if (Test-Path $exe) { Write-Host "Godot already present: $exe" -ForegroundColor Green; exit 0 }
$zip = Join-Path $dir "godot.zip"
$uri = "https://github.com/godotengine/godot/releases/download/4.3-stable/Godot_v4.3-stable_win64.exe.zip"
Write-Host "Downloading Godot 4.3 from $uri ..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $uri -OutFile $zip -UseBasicParsing
Expand-Archive -Force $zip $dir
Remove-Item $zip -Force
Write-Host "Godot ready at $exe" -ForegroundColor Green
