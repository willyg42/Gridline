param(
    [string]$Connection = "gridline",
    [Parameter(Mandatory = $true)][string]$DataDatabase,
    [string]$DataSchema = "",
    [string]$QueryWarehouse = "GRIDLINE_QUERY_WH",
    [string]$Role = "SNOWPARK_APP_DEPLOYER",
    [string]$RuntimeRole = "GRIDLINE_APP_ROLE",
    [string]$AccessRole = "GRIDLINE_PILOT_USER",
    [string]$BootstrapRole = "ACCOUNTADMIN",
    [string]$ImageTag = "latest",
    [switch]$Bootstrap,
    [switch]$InitializeServiceOwnership
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

foreach ($identifier in @($DataDatabase, $QueryWarehouse, $Role, $RuntimeRole, $AccessRole, $BootstrapRole)) {
    if ($identifier -notmatch '^[A-Za-z_][A-Za-z0-9_$]*$') {
        throw "Database, warehouse, and role parameters must be unquoted Snowflake identifiers. Invalid value: $identifier"
    }
}
if ($DataSchema -and $DataSchema -notmatch '^[A-Za-z_][A-Za-z0-9_$]*$') {
    throw "Schema must be blank or an unquoted Snowflake identifier. Invalid value: $DataSchema"
}

$snowCommand = (Get-Command "snow" -ErrorAction SilentlyContinue).Source
if (-not $snowCommand) {
    $localSnow = Join-Path $root ".runtime\snow-cli\Scripts\snow.exe"
    if (Test-Path -LiteralPath $localSnow) { $snowCommand = $localSnow }
}
$dockerCommand = (Get-Command "docker" -ErrorAction SilentlyContinue).Source
if (-not $dockerCommand) {
    $desktopDocker = Join-Path $env:LOCALAPPDATA "Programs\DockerDesktop\resources\bin\docker.exe"
    if (Test-Path -LiteralPath $desktopDocker) { $dockerCommand = $desktopDocker }
}
if (-not $snowCommand) { throw "snow is required but was not found. See docs/spcs-deployment.md." }
if (-not $dockerCommand) { throw "docker is required but was not found. See docs/spcs-deployment.md." }

$deploymentConnection = @("-c", $Connection, "--role", $Role, "--database", "GRIDLINE_APP", "--schema", "APP", "--warehouse", $QueryWarehouse)

& $snowCommand sql @deploymentConnection -q "SELECT CURRENT_ROLE(), CURRENT_DATABASE(), CURRENT_SCHEMA(), CURRENT_WAREHOUSE();"
if ($LASTEXITCODE -ne 0) { throw "Snowflake deployment connection test failed." }

if ($Bootstrap) {
    Write-Host "Running the account bootstrap. This creates billable compute resources."
    & $snowCommand sql -c $Connection --role $BootstrapRole -f deploy/spcs/bootstrap.sql
    if ($LASTEXITCODE -ne 0) { throw "Snowflake bootstrap failed." }
    & $snowCommand sql -c $Connection --role $BootstrapRole -f deploy/spcs/grant-data-access.sql
    if ($LASTEXITCODE -ne 0) { throw "Governed data grants failed." }
}

& $snowCommand spcs image-registry login @deploymentConnection
if ($LASTEXITCODE -ne 0) { throw "Image registry login failed." }

$repositoryUrl = (& $snowCommand spcs image-repository url GRIDLINE_APP.APP.GRIDLINE_IMAGES @deploymentConnection | Select-Object -Last 1).Trim()
if (-not $repositoryUrl) { throw "Image repository URL was empty." }
$imageUrl = "$repositoryUrl/gridline:$ImageTag"

& $dockerCommand build --platform linux/amd64 --tag $imageUrl .
if ($LASTEXITCODE -ne 0) { throw "Container image build failed." }
& $dockerCommand push $imageUrl
if ($LASTEXITCODE -ne 0) { throw "Container image push failed." }

$spec = Get-Content deploy/spcs/service.template.yaml -Raw
$spec = $spec.Replace("__IMAGE_URL__", $imageUrl)
$spec = $spec.Replace("__DATA_DATABASE__", $DataDatabase)
$spec = $spec.Replace("__DATA_SCHEMA__", $DataSchema)
$spec = $spec.Replace("__QUERY_WAREHOUSE__", $QueryWarehouse)
$runtimeDirectory = Join-Path $root ".runtime"
New-Item -ItemType Directory -Force -Path $runtimeDirectory | Out-Null
$specPath = Join-Path $runtimeDirectory "spcs-service.yaml"
[System.IO.File]::WriteAllText($specPath, $spec)

if ($InitializeServiceOwnership) {
    $initializeSql = "GRANT CREATE SERVICE ON SCHEMA GRIDLINE_APP.APP TO ROLE $RuntimeRole; GRANT BIND SERVICE ENDPOINT ON ACCOUNT TO ROLE $RuntimeRole;"
    & $snowCommand sql -c $Connection --role $BootstrapRole -q $initializeSql
    if ($LASTEXITCODE -ne 0) { throw "Runtime service-creation grants failed." }
}
$serviceCreationRole = if ($InitializeServiceOwnership) { $RuntimeRole } else { $Role }
$serviceCreationConnection = @("-c", $Connection, "--role", $serviceCreationRole, "--database", "GRIDLINE_APP", "--schema", "APP", "--warehouse", $QueryWarehouse)
try {
    & $snowCommand spcs service create GRIDLINE_APP.APP.GRIDLINE @serviceCreationConnection --compute-pool GRIDLINE_POOL --spec-path $specPath --min-instances 1 --max-instances 1 --query-warehouse $QueryWarehouse --if-not-exists
    if ($LASTEXITCODE -ne 0) { throw "Service creation failed." }
    if ($InitializeServiceOwnership) {
        $operatorSql = "GRANT USAGE, OPERATE, MONITOR ON SERVICE GRIDLINE_APP.APP.GRIDLINE TO ROLE $Role; GRANT SERVICE ROLE GRIDLINE_APP.APP.GRIDLINE!ALL_ENDPOINTS_USAGE TO ROLE $Role; GRANT SERVICE ROLE GRIDLINE_APP.APP.GRIDLINE!ALL_ENDPOINTS_USAGE TO ROLE $AccessRole;"
        & $snowCommand sql -c $Connection --role $BootstrapRole -q $operatorSql
        if ($LASTEXITCODE -ne 0) { throw "Service operator and endpoint grants failed." }
    }
}
finally {
    if ($InitializeServiceOwnership) {
        $cleanupSql = "REVOKE CREATE SERVICE ON SCHEMA GRIDLINE_APP.APP FROM ROLE $RuntimeRole; REVOKE BIND SERVICE ENDPOINT ON ACCOUNT FROM ROLE $RuntimeRole;"
        & $snowCommand sql -c $Connection --role $BootstrapRole -q $cleanupSql
        if ($LASTEXITCODE -ne 0) { throw "Runtime service-creation grant cleanup failed." }
    }
}
& $snowCommand spcs service upgrade GRIDLINE_APP.APP.GRIDLINE @deploymentConnection --spec-path $specPath
if ($LASTEXITCODE -ne 0) { throw "Service upgrade failed." }

& $snowCommand spcs service list-containers GRIDLINE_APP.APP.GRIDLINE @deploymentConnection
& $snowCommand spcs service list-endpoints GRIDLINE_APP.APP.GRIDLINE @deploymentConnection
