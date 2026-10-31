$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
$localCompiler = Join-Path $workspace 'tools\winlibs\mingw64\bin'
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
if (Test-Path $localCompiler) { $env:PATH = "$localCompiler;$env:PATH" }
if (Test-Path $cargoBin) { $env:PATH = "$cargoBin;$env:PATH" }
Push-Location $workspace
try {
    cargo fmt --all -- --check
    if ($LASTEXITCODE -ne 0) { throw 'Formatting failed' }
    cargo clippy --workspace --all-targets --locked -- -D warnings
    if ($LASTEXITCODE -ne 0) { throw 'Clippy failed' }
    cargo test --workspace --locked
    if ($LASTEXITCODE -ne 0) { throw 'Tests failed' }
} finally { Pop-Location }
