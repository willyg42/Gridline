# Sets up and runs the live Snowflake development tests without any secret or
# account detail entering the repository.
#
#   scripts\devtest.ps1 init -Account myorg-myaccount   make keys, write private settings and SQL
#   scripts\devtest.ps1 test                            run the live tests, then scan for leaks
#   scripts\devtest.ps1 scan                            scan the repository for the private values
#   scripts\devtest.ps1 where                           print the private folder
#
# Everything private lives in $HOME\.gridline-dev (or $env:GRIDLINE_DEV_HOME), which
# must be outside the repository. See devtest\README.md.
param(
    [Parameter(Position = 0)][ValidateSet('init', 'test', 'scan', 'where')][string]$Command = 'where',
    [string]$Account
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$localGo = Join-Path $projectRoot '.runtime\go\bin'
if (Test-Path -LiteralPath $localGo) { $env:PATH = "$localGo;$env:PATH" }

$privateRoot = if ($env:GRIDLINE_DEV_HOME) { $env:GRIDLINE_DEV_HOME } else { Join-Path $HOME '.gridline-dev' }
$privateRoot = [System.IO.Path]::GetFullPath($privateRoot)
$repoFull = [System.IO.Path]::GetFullPath($projectRoot).TrimEnd('\') + '\'
if (($privateRoot.TrimEnd('\') + '\').StartsWith($repoFull, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'The private folder must be outside the repository.'
}
$settingsFile = Join-Path $privateRoot 'live.env'

function Protect-Private([string]$path) {
    # Only the current user may read these files.
    & icacls $path /inheritance:r /grant:r "$($env:USERNAME):(F)" | Out-Null
}

function Read-Settings {
    if (-not (Test-Path -LiteralPath $settingsFile)) { throw "No private settings yet. Run: scripts\devtest.ps1 init -Account <account>" }
    foreach ($line in Get-Content -LiteralPath $settingsFile) {
        if ($line -match '^\s*([A-Z_]+)=(.*)$') { Set-Item -Path "Env:$($Matches[1])" -Value $Matches[2] }
    }
}

function New-Key([string]$name) {
    $key = Join-Path $privateRoot "$name.p8"
    if (-not (Test-Path -LiteralPath $key) -or (Get-Item -LiteralPath $key).Length -eq 0) {
        # openssl reports progress on stderr, which Windows PowerShell treats as an error.
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        & openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out $key 2>&1 | Out-Null
        $status = $LASTEXITCODE
        $ErrorActionPreference = $previous
        if ($status -ne 0 -or (Get-Item -LiteralPath $key).Length -eq 0) { throw 'openssl could not make a key (it ships with Git for Windows).' }
        Protect-Private $key
    }
    $public = & openssl pkey -in $key -pubout
    return (($public | Where-Object { $_ -notmatch '^-----' }) -join '')
}

switch ($Command) {
    'where' { Write-Host $privateRoot }
    'init' {
        if (-not $Account) { throw 'Pass -Account with the account identifier, for example organization-account.' }
        if ($Account -match '://|snowflakecomputing') { throw 'Use the account identifier only, not a URL.' }
        New-Item -ItemType Directory -Force -Path $privateRoot | Out-Null
        Protect-Private $privateRoot
        $ana = New-Key 'ana'
        $ben = New-Key 'ben'
        $settings = @(
            "GRIDLINE_LIVE_ACCOUNT=$Account",
            "GRIDLINE_LIVE_ANA_KEY_FILE=$(Join-Path $privateRoot 'ana.p8')",
            "GRIDLINE_LIVE_BEN_KEY_FILE=$(Join-Path $privateRoot 'ben.p8')"
        )
        Set-Content -LiteralPath $settingsFile -Value $settings -Encoding ascii
        Protect-Private $settingsFile
        $rendered = (Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'devtest\setup.sql')).Replace('{{ANA_PUBLIC_KEY}}', $ana).Replace('{{BEN_PUBLIC_KEY}}', $ben)
        $renderedFile = Join-Path $privateRoot 'setup.rendered.sql'
        Set-Content -LiteralPath $renderedFile -Value $rendered -Encoding utf8
        Protect-Private $renderedFile
        Write-Host "Private settings, keys and the rendered setup script are in:`n  $privateRoot"
        Write-Host 'Run setup.rendered.sql in a Snowflake worksheet as ACCOUNTADMIN. It contains public keys only.'
    }
    'scan' {
        Push-Location $projectRoot
        try {
            node scripts/check-secrets.mjs --values $settingsFile
            if ($LASTEXITCODE -ne 0) { throw 'The repository contains private values.' }
        } finally { Pop-Location }
    }
    'test' {
        Read-Settings
        Push-Location $projectRoot
        try {
            go test -tags live -run 'TestLive' -count=1 -v ./internal/server
            $failed = $LASTEXITCODE
            node scripts/check-secrets.mjs --values $settingsFile
            if ($LASTEXITCODE -ne 0) { throw 'The repository contains private values.' }
            if ($failed -ne 0) { throw 'Live tests failed.' }
        } finally { Pop-Location }
    }
}
