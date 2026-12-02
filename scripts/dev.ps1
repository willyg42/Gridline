# Runs Gridline for development: the frontend is served straight from web\ so
# edits to JavaScript, CSS, and HTML show up on a browser refresh with no
# rebuild. Go changes still need a restart (press Ctrl+C, then run this again).
$projectRoot = Split-Path -Parent $PSScriptRoot
$env:GOPATH = Join-Path $projectRoot '.gopath'
$env:GOCACHE = Join-Path $projectRoot '.gocache'
$env:GOENV = 'off'
$env:GOTELEMETRY = 'off'
$env:GRIDLINE_WEB_DIR = Join-Path $projectRoot 'web'

$localGo = Join-Path $projectRoot '.runtime\go\bin'
if (Test-Path -LiteralPath $localGo) { $env:PATH = "$localGo;$env:PATH" }

Push-Location $projectRoot
try {
    go run .
    if ($LASTEXITCODE -ne 0) { throw "Application exited with code $LASTEXITCODE" }
}
finally {
    Pop-Location
}
