param(
    [string]$Connection = "gridline",
    [string]$Role = "SNOWPARK_APP_DEPLOYER"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$snowCommand = (Get-Command "snow" -ErrorAction SilentlyContinue).Source
if (-not $snowCommand) {
    $localSnow = Join-Path $root ".runtime\snow-cli\Scripts\snow.exe"
    if (Test-Path -LiteralPath $localSnow) { $snowCommand = $localSnow }
}
if (-not $snowCommand) { throw "snow is required but was not found." }
$connectionArguments = @("-c", $Connection, "--role", $Role, "--database", "GRIDLINE_APP", "--schema", "APP", "--warehouse", "GRIDLINE_QUERY_WH")
& $snowCommand spcs service list-containers GRIDLINE_APP.APP.GRIDLINE @connectionArguments
& $snowCommand spcs service list-endpoints GRIDLINE_APP.APP.GRIDLINE @connectionArguments
