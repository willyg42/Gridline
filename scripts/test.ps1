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
    # Skip local caches inside the project, judged by the path below the project
    # root so a checkout that itself sits under a .runtime folder is still checked.
    $goFiles = Get-ChildItem -Recurse -Filter *.go |
        Where-Object { $_.FullName.Substring($projectRoot.Length) -notmatch '\\\.(gopath|gocache|runtime)\\' } |
        ForEach-Object FullName
    if (-not $goFiles) { throw "No Go files found to check" }
    $unformatted = gofmt -l $goFiles
    if ($unformatted) { throw "gofmt would change: $unformatted" }
    go vet ./...
    if ($LASTEXITCODE -ne 0) { throw "Go vet failed with exit code $LASTEXITCODE" }
    go vet -tags "desktop,production" ./...
    if ($LASTEXITCODE -ne 0) { throw "Go vet (desktop build) failed with exit code $LASTEXITCODE" }
    go test ./...
    if ($LASTEXITCODE -ne 0) { throw "Go tests failed with exit code $LASTEXITCODE" }
    # The same analyzers CI runs, at the same versions (go run fetches them into
    # the project's module cache on first use, so they need no separate install).
    go run honnef.co/go/tools/cmd/staticcheck@latest ./...
    if ($LASTEXITCODE -ne 0) { throw "staticcheck reported problems" }
    # govulncheck reads the online vulnerability database; set
    # GRIDLINE_SKIP_VULNCHECK=1 to skip it when working offline.
    if ($env:GRIDLINE_SKIP_VULNCHECK -eq '1') {
        Write-Host "govulncheck skipped (GRIDLINE_SKIP_VULNCHECK=1)."
    } else {
        go run golang.org/x/vuln/cmd/govulncheck@latest ./...
        if ($LASTEXITCODE -ne 0) { throw "govulncheck found vulnerabilities" }
    }
    foreach ($script in Get-ChildItem web -Recurse -Filter *.js) {
        node --check $script.FullName
        if ($LASTEXITCODE -ne 0) { throw "JavaScript syntax check failed for $($script.Name)" }
    }
    $jsTests = Get-ChildItem web -Recurse -Filter *.test.js | ForEach-Object { $_.FullName }
    node --test --test-isolation=none @jsTests
    if ($LASTEXITCODE -ne 0) { throw "JavaScript tests failed with exit code $LASTEXITCODE" }
    node --test scripts/check-secrets.test.mjs scripts/changelog.test.mjs
    if ($LASTEXITCODE -ne 0) { throw "Script tests failed with exit code $LASTEXITCODE" }
    node scripts/changelog.mjs --check
    if ($LASTEXITCODE -ne 0) { throw "A file in changes/ is malformed" }
    node scripts/check-secrets.mjs
    if ($LASTEXITCODE -ne 0) { throw "Secret scan found credentials or account details" }
    foreach ($smokeScript in @(Get-Item scripts/smoke.mjs) + @(Get-ChildItem scripts/smoke -Filter *.mjs)) {
        node --check $smokeScript.FullName
        if ($LASTEXITCODE -ne 0) { throw "Smoke test script $($smokeScript.Name) has a syntax error" }
    }
    # Drives the real UI in headless Edge or Chrome; skips itself when neither is installed.
    node scripts/smoke.mjs
    if ($LASTEXITCODE -ne 0) { throw "Browser smoke test failed with exit code $LASTEXITCODE" }
    # Opens the desktop window for a few seconds, drives it through the demo
    # table and the file bridge, and closes it. Set GRIDLINE_SKIP_DESKTOP=1 to
    # skip it on a machine without a desktop session.
    if ($env:GRIDLINE_SKIP_DESKTOP -eq '1') {
        Write-Host "Desktop self-check skipped (GRIDLINE_SKIP_DESKTOP=1)."
    } elseif ($IsWindows -or $env:OS -eq 'Windows_NT') {
        $desktopExe = Join-Path ([System.IO.Path]::GetTempPath()) 'gridline-desktop-self-test.exe'
        go build -tags "desktop,production" -o $desktopExe .
        if ($LASTEXITCODE -ne 0) { throw "Desktop build failed with exit code $LASTEXITCODE" }
        $env:GRIDLINE_DESKTOP_SELF_TEST = '1'
        $workbookDir = Join-Path ([System.IO.Path]::GetTempPath()) 'gridline-desktop-self-test'
        New-Item -ItemType Directory -Force $workbookDir | Out-Null
        $workbook = Join-Path $workbookDir 'plan.gridline'
        Set-Content -Path $workbook -NoNewline -Value '{"format":"gridline-workbook","version":3,"workbook":{"worksheets":[{"name":"From file","objects":[]}]}}'
        try {
            & $desktopExe | Select-String 'self-check'
            if ($LASTEXITCODE -ne 0) { throw "Desktop self-check failed with exit code $LASTEXITCODE" }
            # Started with a workbook file, the way a double-click starts it.
            & $desktopExe $workbook | Select-String 'self-check'
            if ($LASTEXITCODE -ne 0) { throw "Desktop self-check with a workbook file failed with exit code $LASTEXITCODE" }
        } finally {
            Remove-Item Env:GRIDLINE_DESKTOP_SELF_TEST
            Remove-Item -LiteralPath $workbookDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        Remove-Item -LiteralPath $desktopExe -ErrorAction SilentlyContinue
    }
    Write-Host "All checks passed."
}
finally {
    Pop-Location
}
