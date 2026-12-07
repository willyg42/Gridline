# Spike: running hosted queries as the person who opened the app

Question from `docs/default-tool-strategy.md`: in a hosted deployment, can
Gridline run each person's queries under that person's own Snowflake identity,
so that row-access and masking policies apply and a shared workbook can never
widen anyone's access? This spike answers it from Snowflake's documentation and
from a read of Gridline's code, and ships a probe (`spikes/callers-rights/`) to
confirm the open points in a real account.

**Status:** the documentation answer is yes, with real constraints. Nothing
here has been run against a live Snowpark Container Services (SPCS) service
yet. The probe is written, compiles and has unit tests for its token handling;
the table at the end is for recording what it shows.

## Short answer

Snowflake provides a mechanism for exactly this, called *restricted caller's
rights*. A service marked `executeAsCaller` receives, on every request that
arrives through authenticated public ingress, a per-request caller token.
Combining that token with the service's own OAuth token lets the service open a
connection that Snowflake treats as the caller. Two checks then both apply: the
caller's own privileges, and an explicit *caller grant* given to the service's
owner role. Gridline's Go driver already supports passing a token string, so
the connection side is small. The large work is inside Gridline: almost
everything that is cached or stored today assumes one identity.

Recommendation: adopt restricted caller's rights for hosted and
native-application deployments, keep the local-first mode as it is (it already
runs as the person), and do not build an application-level authorization layer
on a shared service identity.

## What the documentation says

Read by a research helper from Snowflake's documentation (the sources are
linked at the end). Items marked *(summary)* were seen only in a model summary
of a long page, not verbatim, and should be re-read before relying on them.

**Identity headers.** After authenticated public ingress Snowflake forwards the
caller's username in `Sf-Context-Current-User` (and the email in
`Sf-Context-Current-User-Email` if email sharing is on). Snowflake overwrites
any client-supplied copies. The page states the username header is not a signed
credential and that the headers alone do not authenticate service-to-service
calls. So it is a lookup key, not proof.

**Caller's rights.** In the service specification,
`capabilities.securityContext.executeAsCaller: true` makes Snowflake add
`Sf-Context-Current-User-Token` to every request. The login token for the
driver is the service token (read from `/snowflake/session/token`), a dot, then
the caller token, with `authenticator=oauth` and the service's `SNOWFLAKE_HOST`.
Without a caller token the service token alone connects as the service. Works
only through network ingress, not service functions.

**Grants.** Caller grants go to the *service owner role*, not the user, for
example `GRANT CALLER USAGE ON DATABASE ...`, `... ON SCHEMA ...`,
`... ON WAREHOUSE ...`, `GRANT CALLER SELECT ON TABLE ...`, plus
`GRANT INHERITED CALLER ...` for bulk grants over all existing objects in a
database or schema. `SHOW CALLER GRANTS` lists them. The docs show `SELECT`
on tables only; views and future objects need checking. The default is that a
service may do nothing on a user's behalf.

**Roles.** The session uses the user's default role (PUBLIC if none), and the
role cannot be switched afterwards. `DEFAULT_SECONDARY_ROLES = ('ALL')` on the
user makes secondary roles apply. The warehouse can still be changed.

**Token lifetime.** The caller token is valid 120 seconds by default; the
`SERVICE_CALLER_TOKEN_VALIDITY_SECS` parameter raises it up to seven days at
account, database, schema or service level (needs the account privilege
`MANAGE SERVICE CALLER ACCESS`). `SYSTEM$GET_SERVICE_CALLER_TOKEN_EXPIRY`
reports a token's expiry. The service OAuth token is refreshed by Snowflake and
lives up to an hour. The docs say the expiry does not affect a connection that
has already succeeded, but not whether a caller session survives past the token
that created it.

**Who can reach an endpoint.** Only Snowflake users in the same account that
created the service, holding a service role (or
`<service>!all_endpoints_usage`) and `USAGE` on the database and schema. Browsers
are redirected to a Snowflake sign-in page. Single sign-on is not mentioned on
the pages read.

**Native applications.** Restricted caller's rights became generally available
for native apps on 2025-08-29. The manifest needs a `restricted_callers_rights`
block, and the consumer's admin grants the privileges the app requests *(summary
of the release note; the pages listing eligible privileges and grant steps were
not read)*.

**Cost and uptime.** Auto-suspension is a preview feature and is not supported
for services with public endpoints, because ingress traffic does not count as
activity. Scaling and `MAX_INSTANCES` behaviour were not covered by the pages
read.

## What it means for Gridline's code

Today `newSnowflakeProvider` builds one `*sql.DB` (up to 8 connections) from a
single identity, and everything above it assumes that identity is the only one.
Making per-person execution safe means changing each of these, not just the
connection:

| Today | Problem under per-person execution | Needed |
| --- | --- | --- |
| One shared `*sql.DB` per provider | Every query runs as one identity. | A connection source per person: a connector that takes the current request's caller token, pooled per person with a short idle lifetime. |
| Query sessions keyed by opaque id | A session id could be replayed by someone else. | Bind each session to the person who created it and check on every use. |
| Five-minute aggregate cache keyed by query definition | A result computed under one person's row policy could be served to another. | Include the person, or a verified policy-equivalence key such as the role set, in every cache key. Never share across people by default. |
| Exact counts computed by one service worker and cached in a Snowflake table | A count over all rows ignores row policies and tells a restricted person how big the hidden table is. | Per-person (or per-role-set) counts, or counts only where the table has no row policy. |
| Background work (counts, prefetch, future exports) | A 120-second caller token cannot outlive a long job. | Run long jobs on a connection opened while the token is valid, or raise the token lifetime for the service, or run only policy-free work as the service. Decide per job type. |
| Distinct-value suggestions, source catalog | Same cache and policy concerns. | Same rule: identity in the key, and catalog discovery under the caller so people only see tables they can read. |
| Workbook storage (browser only) | No owner. | A workbook repository keyed by the verified person. Workbooks hold definitions only, so opening one re-runs it as the viewer. |

The identity must come from Snowflake, not from the header. The reliable way
is to open the caller session and run `SELECT CURRENT_USER()`; the header is
then only a convenience that must agree with it. The service must also refuse
to serve identity headers from any request that did not come through Snowflake's
ingress (restrict who can reach it directly).

Verified in the vendored driver (`gosnowflake` v2.2.0): `Config` has both `Token`
(a string) and `TokenFilePath`, and rejects setting both, so a per-request
`Token` is supported without a new dependency. Not verified: that the driver
accepts the combined `service.caller` token against a real service.

## Options compared

| | Per-person execution (caller's rights) | One service identity plus our own authorization | Store each person's credentials server-side |
| --- | --- | --- | --- |
| Governance | Snowflake policies apply unchanged. | We would re-implement and keep in sync a copy of the policies, and row policies cannot be reproduced exactly. | Policies apply, but we hold credentials. |
| Security surface | Small: tokens are short lived and never stored. | Large: our authorization becomes the boundary. | Largest: long-lived secrets for every person. |
| Cost to build | Medium: identity threaded through caches and sessions. | Medium, plus permanent upkeep. | High, plus secret management. |
| Admin burden | Caller grants per governed object. | Grants once, but entitlement rules maintained in our app. | Per-person setup. |
| Fits native-app distribution | Yes, supported and generally available. | Yes, but weaker story to security reviewers. | Poor. |

## Risks and open questions

- **Default role.** Many analysts' default role is not the role that can read
  the data. With no role switching in the session, either their default or
  secondary roles must cover it, or the product needs a role choice before the
  session starts. The probe's second scenario tests this; it may decide whether
  this approach is usable without admin work per person.
- **Caller-grant burden.** An admin must grant caller privileges on every
  governed object the app should reach, and the docs show tables only. If views
  or newly created objects cannot be covered by a bulk grant, onboarding cost
  rises. Needs checking.
- **Token lifetime.** At the 120-second default, any operation that outlives a
  request needs a plan (see the table above). Raising it is an admin decision.
- **Compute cost.** A service with a public endpoint is never auto-suspended,
  so its compute pool runs continuously unless an operator suspends it.
- **Sign-in.** Unconfirmed whether single sign-on users reach the endpoint
  through their identity provider.
- **One account only.** Only users of the account that owns the service can
  open it, so sharing across accounts is not possible by link. Cross-account
  sharing, if wanted, is a separate feature.
- **Throughput.** Per-person pools and per-person caches reduce sharing. The
  probe's connect timings show whether connection setup is a problem.

## Results to fill in

Record the probe's output here, one row per person.

| Person and setup | `asCaller.currentUser` | `currentRole` | Secondary roles | Table count (caller vs service) | Token expiry | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Analyst, default role can read | | | | | | |
| Default role cannot read, secondary role can | | | | | | |
| Row access policy hides rows | | | | | | |
| SSO user | | | | | | |

Also record: whether a fresh request after expiry carries a new token; whether
an open connection survives expiry; `connectMillis` for caller and service.

## Decision proposed

Adopt restricted caller's rights as the hosted identity model, subject to the
probe confirming three things: the caller session works with the Go driver, the
default-role limit is workable, and bulk caller grants cover views and new
objects (or the admin burden is acceptable). If the default-role limit proves
unworkable, the fallback is a role selection step before the session, not a
shared-identity authorization layer.

If accepted, the first implementation step is a `Principal` carried in the
request context and a provider interface that returns a connection source for
it, with the cache and session changes above made before any shared workbook
feature ships.

## Sources

- [Working with services](https://docs.snowflake.com/en/developer-guide/snowpark-container-services/working-with-services) (ingress, identity headers, auto-suspension)
- [SQL execution from a service](https://docs.snowflake.com/en/developer-guide/snowpark-container-services/spcs-execute-sql) (caller's rights, token format, grants, role behaviour)
- [Tutorial: a service that uses caller's rights](https://docs.snowflake.com/en/developer-guide/snowpark-container-services/tutorials/advanced/tutorial-7-callers-rights)
- [SYSTEM$GET_SERVICE_CALLER_TOKEN_EXPIRY](https://docs.snowflake.com/en/sql-reference/functions/system_get_service_caller_token_expiry) *(parts summarized)*
- [Native Apps: restricted caller's rights, general availability](https://docs.snowflake.com/en/release-notes/2025/other/2025-08-29-native-apps-rcr-ga) *(partly summarized)*
- [Native App manifest reference](https://docs.snowflake.com/en/developer-guide/native-apps/manifest-reference)

Not read and worth reading before building: the `GRANT CALLER` reference, the
restricted-caller's-rights page, the `SERVICE_CALLER_TOKEN_VALIDITY_SECS`
parameter page, the scaling-services page, and the native-app pages on granting
restricted caller's rights to an executable.
