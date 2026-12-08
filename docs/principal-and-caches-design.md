# Design: per-person execution, and what has to be keyed by person

This follows `docs/archive/hosted-identity-spike.md`, which found that Snowflake's
restricted caller's rights lets a hosted service run each person's queries under
their own identity. The risk it identified is inside Gridline: several caches and
stores assume one identity, so switching the connection alone would serve one
person's results to another. This note lists every such place, says what was
done now, and orders the rest.

## The rule

Anything computed under a person's Snowflake privileges must be reachable only
by that person, unless it is provably identical for everyone. "Provably
identical" is a high bar: row-access and masking policies, secondary roles and
object grants can all change a result, and Gridline cannot see them. So the
default is **key by person**, and sharing across people is an explicit, later
optimization that needs a policy-equivalence check.

## Done in this change (behavior unchanged for local and managed deployments)

- A `Principal` (`internal/server/principal.go`): the verified identifier of the person a request
  runs as. Local runs and today's managed deployments resolve every request to
  one `localPrincipal`, so nothing a user sees changes.
- An `identityResolver` on the application, called by the middleware for every
  request, with a 401 (and no hint about why) when identification fails. The
  resolved principal travels in the request context; code without a request
  (background work, tests) runs as the local principal.
- **Query sessions** record their owner. Reading, cancelling and closing a
  session works only for that owner. Anyone else gets the same answer as for an
  unknown session, so a session id reveals nothing, and another person's delete
  does not remove the owner's session.
- **Aggregate and pivot cache keys** include the principal.
- Tests that fail if either protection is removed (checked by temporarily
  removing each): session ownership across status, pages, cancel and delete, the
  401 path, per-person cache keys, and a counting provider showing Snowflake is
  asked once per person while repeats by the same person hit the cache.

At the time, no resolver other than the local one existed. (The hosted one came
later; see below.)

## Done next: a provider per person (`internal/server/providers.go`)

- `personProviders` gives each verified person their own provider, created on
  first use by a `personConnector` that receives the request context (so a hosted
  connector can read that request's credential). The provider carries that
  person's connection pool, source catalog, column metadata and exact-count
  cache, so none of those is shared.
- Concurrent first requests connect once; a failed connection is not remembered
  and its detail is logged, never sent to the browser; the pool is bounded (64
  people, answered with 503 beyond that); every request by a person keeps their
  provider alive; people idle for 45 minutes (longer than a query session
  lives) are closed together with their query sessions; `Close` releases all.
- Handlers ask `application.providerFor(ctx)`. With no pool configured the
  behavior is the same as before.
- Tested with fakes (separation, single connect, failure, bound, idle eviction,
  session release, mutation-checked) and live: two people through one server
  against a real account, each on their own Snowflake user, with different
  counts, aggregates and masking and no shared cache or session.
## Done after that: the hosted resolver and connector

- `GRIDLINE_IDENTITY=caller` (off by default; needs `APP_DATA_MODE=snowflake`
  and `SNOWFLAKE_AUTH_MODE=spcs_oauth`) starts the server with no shared
  connection. `internal/server/caller_identity.go` is the resolver and
  `internal/snowflake/caller.go` the connection side.
- The resolver follows the plan below: both ingress headers are required, the
  caller token is used to log in and `SELECT CURRENT_USER()` names the person,
  and the user header must agree. A token is checked at most once a minute
  (keyed by its hash; concurrent requests share one check; failures are not
  remembered and their detail is only logged; at most 4,096 checks are held).
- Each person's pool opens every new connection with the service token read
  afresh from its file plus that person's most recent caller token, so the pool
  outlives any one token. A person with no token cannot connect: the service
  token alone is never used. Their token is dropped when their pool is closed.
- `async` exact counts were refused at first; they are now per person (next
  section).
- The readiness probe path answers without an identity.
- Tested with a fake Snowflake (token joining and rotation, header mismatch,
  missing headers, forged tokens, once-a-minute checks, bounds, a provider per
  person with their latest token, eviction). Not yet run in a real service.

## Done after that: per-person background counts

- With caller identity and `SNOWFLAKE_COUNT_MODE=async` there is one shared
  count coordinator (four workers). Its table is written by the service's own
  connection, which touches nothing else. Each row's key is the person's
  quoted user name, a space, then the source; a source identifier never has a
  space outside quotes, so such a key can never be mistaken for a
  single-identity key or another person's.
- **Background-work policy for counts:** the count runs as the person on a
  connection opened during their request (with that request's token) and
  held until it finishes, so it does not depend on a token still being valid
  when the queued job starts. Each person may hold two such counts; a third is
  refused with a message. Closing a person's provider leaves the shared
  workers running.
- Tested (and mutation-checked) with fakes: two people counting the same table
  see their own totals, the count does not log in again after the request, and
  the limit of two.
- Prefetch needs no policy: pages are read within requests. Exports run within
  the download request. Later background jobs should follow the same rule:
  open the connection during the request.

## Still keyed to one identity (not yet changed)

| Where | What it holds | Risk with several people | Change |
| --- | --- | --- | --- |
| `snowflake.Provider.db` (`internal/snowflake/snowflake.go`) | The connection pool, from one identity. | Every query runs as that identity. | **Done**: a provider per person, whose connections use that person's caller token. |
| `SnowflakeProvider.catalogs`, `scopedProviders`, `columns` | Source lists and column metadata discovered once. | One person's view of what exists is shown to everyone. | **Done**: they live on each person's own provider. |
| Exact counts (`internal/snowflake/exact_counts.go`) | A full-table count. | In `exact` mode the count is per provider, so per person. In `async` mode the durable cache table is keyed by source only and would still be shared. | **Done**: `exact` is per provider, so per person; `async` rows are keyed by person in caller mode. |
| Background work (counts, prefetch, later exports) | Runs outside a request. | A caller token lasts 120 seconds by default. | **Decided for counts**: open the connection during the request and keep it. Prefetch and exports run within requests. New background jobs follow the same rule. |
| Distinct-value suggestions (`internal/snowflake/distinct_values.go`) | Not cached today. | None now. | Keep uncached, or key by person if cached later. |
| Browser workbook storage | Per browser. | None for execution. | Becomes a repository keyed by the verified person (see the strategy). |

## The resolver for a hosted deployment

The identity must come from Snowflake, not from a header. The plan, once the
probe has confirmed the caller token works:

1. A request arrives through Snowflake's ingress carrying the caller token.
2. The resolver opens (or reuses) a connection with the combined token and runs
   `SELECT CURRENT_USER()`. That answer is the principal. The
   `Sf-Context-Current-User` header is only checked against it, and a mismatch
   is a refusal.
3. The service refuses to serve requests that did not come through ingress, so a
   caller cannot choose a different identity by reaching the container
   directly.
4. The principal and the connection source travel in the request context. The
   per-person pool lives for a few minutes after last use; closing it releases
   the connections, and a closed or expired session cleans up as today.

Connect cost matters: a new connection per request would be too slow, which is
why the pool is per person and the probe records connect times.

## Order of the remaining work

1. Run the probe and settle the open questions in the spike (default role,
   caller-grant burden, token behaviour).
2. ~~Add the per-person provider pool~~ (done). ~~Add the hosted resolver and
   the connector behind a setting that is off by default, with a fake Snowflake
   in tests for the token handling~~ (done).
3. ~~Make source discovery and column metadata per person~~ (done with the pool).
4. ~~Make exact counts per person, then the background-work policy~~ (done).
5. Add a second deployment test with two people on policy-restricted data and
   assert they see different rows and counts (this needs a real account, so it
   is a manual acceptance step before turning the setting on).

## Rules for anyone adding a cache or store

- If it is derived from a Snowflake query, its key must include the principal.
- If it is shared across people on purpose, the code must say why the result is
  identical for everyone and what would make that false.
- A session, job or export id is not a credential. Always check the owner.
- Never take identity from a request body, query string or unsigned header.
