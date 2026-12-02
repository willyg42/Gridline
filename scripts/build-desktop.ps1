# Builds the native-window version of Gridline into dist\gridline-desktop.exe.
# Requires Go and the WebView2 runtime (included with Windows 11).
$projectRoot = Split-Path -Parent $PSScriptRoot
$env:GOPATH = Join-Path $projectRoot '.gopath'
$env:GOCACHE = Join-Path $projectRoot '.gocache'
$env:GOENV = 'off'
$env:GOTELEMETRY = 'off'

Push-Location $projectRoot
try {
    New-Item -ItemType Directory -Force dist | Out-Null
    go build -trimpath -tags "desktop,production" -ldflags "-s -w -H=windowsgui" -o dist\gridline-desktop.exe .
    if ($LASTEXITCODE -ne 0) { throw "Desktop build failed with exit code $LASTEXITCODE" }
    Write-Host "Built dist\gridline-desktop.exe"
}
finally {
    Pop-Location
}
