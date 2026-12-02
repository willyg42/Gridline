# Runs every check that CI runs, so contributions can be verified locally.
$projectRoot = Split-Path -Parent $PSScriptRoot
$env:GOPATH = Join-Path $projectRoot '.gopath'
$env:GOCACHE = Join-Path $projectRoot '.gocache'
$env:GOENV = 'off'
$env:GOTELEMETRY = 'off'

# Prefer a project-local Go toolchain in .runtime\go when there is one.
$localGo = Join-Path $projectRoot '.runtime\go\bin'
if (Test-Path -LiteralPath $localGo) { $env:PATH = "$localGo;$env:PATH" }

Push-Location $projectRoot
try {
    $unformatted = gofmt -l (Get-ChildItem -Filter *.go | ForEach-Object Name)
    if ($unformatted) { throw "gofmt would change: $unformatted" }
    go vet ./...
    if ($LASTEXITCODE -ne 0) { throw "Go vet failed with exit code $LASTEXITCODE" }
    go vet -tags "desktop,production" .
    if ($LASTEXITCODE -ne 0) { throw "Go vet (desktop build) failed with exit code $LASTEXITCODE" }
    go test ./...
    if ($LASTEXITCODE -ne 0) { throw "Go tests failed with exit code $LASTEXITCODE" }
    node --check web/app.js
    if ($LASTEXITCODE -ne 0) { throw "JavaScript syntax check failed with exit code $LASTEXITCODE" }
    $jsTests = Get-ChildItem web -Filter *.test.js | ForEach-Object { "web/$($_.Name)" }
    node --test --test-isolation=none @jsTests
    if ($LASTEXITCODE -ne 0) { throw "JavaScript tests failed with exit code $LASTEXITCODE" }
    Write-Host "All checks passed."
}
finally {
    Pop-Location
}
