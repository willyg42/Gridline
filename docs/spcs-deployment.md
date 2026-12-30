# Snowpark Container Services deployment

This deployment runs the application as a single Snowpark Container Services service. Snowflake hosts the web endpoint and supplies a rotating OAuth token to the container, so no private key is copied into the image or service specification.

## Current boundaries

- The service runs exactly one instance. Query sessions and export download tickets can be shared through `GRIDLINE_SESSION_TABLE` and `GRIDLINE_EXPORT_TABLE` (both tables are created by `bootstrap.sql`), which is what more instances need; this has not yet been run on a real account, and export limits stay per instance (see `docs/shared-state-design.md`).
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

## Run queries as each person (experimental, off by default)

By default every query runs as the service's owner role, so everyone who opens
the endpoint sees what that role sees. Setting `GRIDLINE_IDENTITY=caller` makes
Gridline run each person's queries under their own Snowflake identity instead,
so their roles, row access policies and masking policies apply. This has been
tested only against a fake Snowflake; run the probe in `spikes/callers-rights/`
and the two-person check in `docs/principal-and-caches-design.md` before relying
on it.

It needs:

- `capabilities.securityContext.executeAsCaller: true` in the service
  specification, so Snowflake's ingress adds the caller token to each request.
- `SNOWFLAKE_AUTH_MODE: spcs_oauth` (the default in the template).
- Any count mode. With `async` (the template's setting) the count table stays
  Gridline's own and is written by the service, but each count runs as the
  person and its row is keyed by their user name and the table, so people
  never see each other's counts. Anyone who can read that table can see which
  people counted which tables and the totals they got.
- Caller grants to the service owner role on everything people should reach,
  for example `GRANT CALLER USAGE ON WAREHOUSE ...`, `GRANT CALLER USAGE ON
  DATABASE ...`, `GRANT CALLER USAGE ON SCHEMA ...` and `GRANT CALLER SELECT ON
  TABLE ...`. A query succeeds only when both the person and these grants allow
  it.

Queries run with each person's default role (and secondary roles if their user
has `DEFAULT_SECONDARY_ROLES = ('ALL')`); the role cannot be changed from
Gridline.

How a person is identified: Gridline logs in with the caller token and asks
Snowflake `SELECT CURRENT_USER()`. That answer is the identity. The
`Sf-Context-Current-User` header must agree with it or the request is refused,
and a request without both headers (one that did not come through Snowflake's
ingress) is refused with 401. Each token is checked once a minute at most. Each
person gets their own connection pool, column metadata and counts; new
connections use the token from their most recent request. A person idle for 45
minutes is disconnected and their query sessions are closed. The health check
used by the readiness probe answers without an identity.

What the browser remembers (the workbook that is open, its typed cells, recent
tables and the like) is kept apart by that identity, so a person who signs in
on a browser somebody else used does not see theirs. It is not encrypted:
somebody with access to the computer's own user account can still read it from
the browser's files, so shared computers should have an account for each person
or clear the browser's data. Without `GRIDLINE_IDENTITY=caller` Gridline does
not know who is there, and everybody on one browser shares its copy.

Background counts outlive the caller token (120 seconds by default), so the
connection a count runs on is opened while the person's request is still in
progress, with that request's token, and held until the count finishes.
Snowflake documents that an open connection keeps working after the token
that opened it expires; the probe should confirm this for counts longer than
two minutes. Each person may have two counts queued or running, and four run
at once across everyone.

### A shared audit log

With caller identity on, set `GRIDLINE_RULES_TABLE` (for example
`GRIDLINE_APP.APP.TABLE_RULES`, created by `deploy/spcs/bootstrap.sql`) and
`GRIDLINE_STEWARDS` (a comma-separated list of Snowflake user names) together to
let those people restrict a column of a table for everyone who reads it through
Gridline. Nobody else can set or lift a rule. It does not change anything in
Snowflake; use masking policies there to protect data everywhere.

With caller identity on, set `GRIDLINE_AUDIT_TABLE` (for example
`GRIDLINE_APP.APP.AUDIT_LOG`, created by `bootstrap.sql`) to keep one audit log
of everybody's exports, restrictions, shares and deletions, and
`GRIDLINE_AUDIT_REVIEWERS` to the Snowflake user names of the people who may
read all of it, take it as a file and pause a schedule they find there (`ANA,
BEN, "Carla Diaz"`). Anyone else sees their own events.
The service role needs `SELECT` and `INSERT` on the table and nothing more; do
not give it `UPDATE` or `DELETE`. When the table cannot be written, the service
does not start, and exports and other actions that let data out are refused
until it can. What is recorded and how failures are handled is in
`hosted-schedules-and-audit.md`. It has been tested only against a fake
Snowflake.

### Schedules and email

With caller identity on, the service can run scheduled exports itself and email
the files. A schedule runs as the person who made it and, after a restart, waits
until they open Gridline once: read `hosted-schedules-and-audit.md` before
promising anyone a daily email. It has been tested only against a fake
Snowflake.

| Variable | Meaning |
| --- | --- |
| `GRIDLINE_SCHEDULE_TABLE` | The table schedules are kept in, for example `GRIDLINE_APP.APP.SCHEDULES` (created by `bootstrap.sql`). The service role needs `SELECT`, `INSERT`, `UPDATE` and `DELETE` on it. |
| `GRIDLINE_MAIL_HOST` | The mail server. Required with the table. |
| `GRIDLINE_MAIL_FROM` | The address files are sent from. Required. |
| `GRIDLINE_MAIL_SECURITY` | `starttls` (default) or `tls`. `none` only for a mail server on the same host. |
| `GRIDLINE_MAIL_PORT` | Default 587, or 465 with `tls`. See the port limit below. |
| `GRIDLINE_MAIL_USER` | The sign-in, if the server asks for one. |
| `GRIDLINE_MAIL_PASSWORD_FILE` | A file with its password, read at each sending, so a changed secret is used at once. |
| `GRIDLINE_MAIL_PASSWORD` | The password itself, where a file cannot be mounted. Not both. |
| `GRIDLINE_MAIL_ALLOWED_DOMAINS` | Domains files may be sent to, with commas between them. Anyone may be emailed when it is empty, so set it. |

A container reaches nothing outside Snowflake until an administrator allows it.
Snowflake accepts only network rules for ports 22, 80, 443 and 1024 and above
for these services, so **the usual mail ports 25, 465 and 587 are refused**. Use
a mail server that also listens on a high port with STARTTLS or TLS (2525 is
common), or ask Snowflake to allow the port.

```sql
CREATE NETWORK RULE GRIDLINE_APP.APP.MAIL_EGRESS
  MODE = EGRESS TYPE = HOST_PORT VALUE_LIST = ('smtp.example.com:2525');
CREATE EXTERNAL ACCESS INTEGRATION GRIDLINE_MAIL
  ALLOWED_NETWORK_RULES = (GRIDLINE_APP.APP.MAIL_EGRESS) ENABLED = TRUE;
GRANT USAGE ON INTEGRATION GRIDLINE_MAIL TO ROLE GRIDLINE_APP_ROLE;
-- Make the secret GRIDLINE_APP.APP.MAIL_LOGIN (TYPE = PASSWORD) by hand, not in a file.
GRANT READ ON SECRET GRIDLINE_APP.APP.MAIL_LOGIN TO ROLE GRIDLINE_APP_ROLE;
ALTER SERVICE GRIDLINE_APP.APP.GRIDLINE SET EXTERNAL_ACCESS_INTEGRATIONS = (GRIDLINE_MAIL);
```

In the service specification, mount the secret as files beside `env`, and set
`GRIDLINE_MAIL_PASSWORD_FILE: /usr/local/mail/password`:

```yaml
      secrets:
        - snowflakeSecret: GRIDLINE_APP.APP.MAIL_LOGIN
          directoryPath: /usr/local/mail
```

Files are written to the container's temporary folder while they are sent.
Suspending the service or its compute pool stops the schedules.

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
