# Snowpark Container Services deployment

This deployment runs the application as a single Snowpark Container Services service. Snowflake hosts the web endpoint and supplies a rotating OAuth token to the container, so no private key is copied into the image or service specification.

## Current boundaries

- The service runs exactly one instance because query sessions and workbook caches are process-local. Horizontal scaling waits for the durable session work in `PLANS.md`.
- The deployment role publishes and operates the service. A separate runtime role creates and owns the service because Snowflake does not support transferring service ownership; its access is limited to the query warehouse and governed data.
- Workbooks still live in each browser (IndexedDB) or in files people save. This deployment does not add workbook sharing or application-level identity.
- The public service endpoint uses Snowflake's endpoint authentication and authorization. Grant the service's endpoint role only to pilot users' Snowflake roles.

## Prerequisites

Install these on the machine that builds and deploys the application:

1. Snowflake CLI (`snow`) with the Snowpark Container Services commands.
2. Docker Desktop with Linux containers enabled.
3. A Snowflake role able to create the pilot objects, or an administrator who can run `deploy/spcs/bootstrap.sql` after reviewing its names, sizing, and grants.

The image must target `linux/amd64`; the deployment script sets that platform explicitly.

## Configure CLI authentication

Create a named Snowflake CLI connection that opens the organization's browser-based sign-in:

```powershell
snow connection add -n gridline --authenticator EXTERNALBROWSER
snow connection test -c gridline
```

The CLI connection is used only for deployment. Runtime queries use the OAuth token Snowflake mounts inside the service.

An existing encrypted key-pair connection is also supported. Configure it with `SNOWFLAKE_JWT` and the private-key file, then provide its passphrase only through the process-scoped `PRIVATE_KEY_PASSPHRASE` environment variable while deployment commands run. Never store that passphrase in the Snowflake CLI connection file.

## Bootstrap the pilot objects

Review `deploy/spcs/bootstrap.sql` and `deploy/spcs/grant-data-access.sql` first. They create an application database and schema, durable exact-count cache table, image repository, X-Small query warehouse, single-node compute pool, deployment role, runtime role, and the governed `MY_DATABASE.MY_SCHEMA` read grants. These are billable Snowflake resources when running.

Run the bootstrap with an appropriately privileged connection:

```powershell
snow sql -c gridline --role ACCOUNTADMIN -f deploy/spcs/bootstrap.sql
snow sql -c gridline --role ACCOUNTADMIN -f deploy/spcs/grant-data-access.sql
```

`SNOWPARK_APP_DEPLOYER` receives image publishing, service operation, compute-pool operation, and endpoint-binding privileges. `GRIDLINE_APP_ROLE` receives only the runtime image, compute, warehouse, and governed-data privileges. `GRIDLINE_PILOT_USER` receives only enough access to resolve and open the application endpoint. Grant the deployment role only to authorized operators and grant the pilot role separately to approved users.

## Build, push, and deploy

The deployment script tests the CLI connection, signs Docker into Snowflake's registry, builds an AMD64 image, pushes it, renders the service specification outside Git, and creates or updates the service:

```powershell
.\scripts\deploy-spcs.ps1 `
  -Connection gridline `
  -DataDatabase MY_DATABASE `
  -DataSchema MY_SCHEMA `
  -QueryWarehouse GRIDLINE_QUERY_WH `
  -InitializeServiceOwnership
```

Pass `-Bootstrap` only when the connection is authorized to create all pilot objects and you intentionally want the script to create billable compute resources.

Snowflake does not support transferring service ownership. `-InitializeServiceOwnership` therefore performs a one-time sequence: temporarily grant service-creation and endpoint-binding privileges to `GRIDLINE_APP_ROLE`, create the service under that role, grant operational and endpoint service roles to `SNOWPARK_APP_DEPLOYER`, grant endpoint access to `GRIDLINE_PILOT_USER`, and revoke the temporary creation grants. The running service always uses the least-privileged runtime owner role.

Use `-InitializeServiceOwnership` only for the first creation. Subsequent deployments omit it and upgrade the existing service through the deployer's `OPERATE` privilege.
Instance counts and query warehouse are owner-only service properties. The first creation fixes them at one instance and `GRIDLINE_QUERY_WH`; routine deployer upgrades intentionally do not mutate those properties.

The hosted specification uses asynchronous exact counts. `GRIDLINE_APP.APP.SOURCE_COUNTS` stores only source identifiers, count state, leases, exact totals, timestamps, and sanitized failures; it stores no source rows. One worker per service instance executes counts with a 30-minute timeout, and ready results are reused for 24 hours. The worksheet remains interactive while a count is queued or running.

The rendered specification and SQL are written under `.runtime/`, which Git ignores. They contain object names and the image URL, but no credentials.

## Observe and open the service

```powershell
.\scripts\spcs-status.ps1 -Connection gridline
snow spcs service logs GRIDLINE_APP.APP.GRIDLINE -c gridline --role SNOWPARK_APP_DEPLOYER --container-name gridline --instance-id 0
```

The endpoint list returns the application URL after the service is ready. Grant the generated service endpoint role to the Snowflake roles that should open it. Keep the compute pool and warehouse auto-suspend settings enabled when the pilot is idle.

For example, after choosing an existing pilot user role:

```sql
GRANT SERVICE ROLE GRIDLINE_APP.APP.GRIDLINE!ALL_ENDPOINTS_USAGE TO ROLE PILOT_USER_ROLE;
```

## Remove pilot compute

Suspending the compute pool stops service compute while retaining the objects and image:

```powershell
snow sql -c gridline --role SNOWPARK_APP_DEPLOYER -q "ALTER COMPUTE POOL GRIDLINE_POOL SUSPEND"
```

The same operation in SQL is:

```sql
ALTER COMPUTE POOL GRIDLINE_POOL SUSPEND;
```

This is the emergency pilot shutdown command when credit use must stop. The query warehouse is configured to auto-suspend separately. Redeploying or resuming the compute pool starts service compute again.

Dropping the service, compute pool, warehouse, image repository, or role is intentionally not automated because those actions are destructive and should follow the team's Snowflake change process.
