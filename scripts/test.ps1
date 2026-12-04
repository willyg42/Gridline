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
    # Optional analyzers: install once with
    #   go install honnef.co/go/tools/cmd/staticcheck@latest
    #   go install golang.org/x/vuln/cmd/govulncheck@latest
    $localBin = Join-Path $projectRoot '.gopath\bin'
    if (Test-Path -LiteralPath $localBin) { $env:PATH = "$localBin;$env:PATH" }
    if (Get-Command staticcheck -ErrorAction SilentlyContinue) {
        staticcheck ./...
        if ($LASTEXITCODE -ne 0) { throw "staticcheck reported problems" }
    } else {
        Write-Host "staticcheck not installed; skipping (see the comment above to install)."
    }
    if (Get-Command govulncheck -ErrorAction SilentlyContinue) {
        govulncheck ./...
        if ($LASTEXITCODE -ne 0) { throw "govulncheck found vulnerabilities" }
    } else {
        Write-Host "govulncheck not installed; skipping (see the comment above to install)."
    }
    foreach ($script in Get-ChildItem web -Recurse -Filter *.js) {
        node --check $script.FullName
        if ($LASTEXITCODE -ne 0) { throw "JavaScript syntax check failed for $($script.Name)" }
    }
    $jsTests = Get-ChildItem web -Recurse -Filter *.test.js | ForEach-Object { $_.FullName }
    node --test --test-isolation=none @jsTests
    if ($LASTEXITCODE -ne 0) { throw "JavaScript tests failed with exit code $LASTEXITCODE" }
    node --test scripts/check-secrets.test.mjs
    if ($LASTEXITCODE -ne 0) { throw "Secret scanner tests failed with exit code $LASTEXITCODE" }
    node scripts/check-secrets.mjs
    if ($LASTEXITCODE -ne 0) { throw "Secret scan found credentials or account details" }
    node --check scripts/smoke.mjs
    if ($LASTEXITCODE -ne 0) { throw "Smoke test script has a syntax error" }
    # Drives the real UI in headless Edge or Chrome; skips itself when neither is installed.
    node scripts/smoke.mjs
    if ($LASTEXITCODE -ne 0) { throw "Browser smoke test failed with exit code $LASTEXITCODE" }
    Write-Host "All checks passed."
}
finally {
    Pop-Location
}
