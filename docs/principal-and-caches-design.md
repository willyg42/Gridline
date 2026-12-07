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

No resolver other than the local one exists yet. Nothing in this change can be
turned on by an operator.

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
- Not wired to any setting yet. The remaining piece is the connector for hosted
  deployments (reading the caller token), which waits for the probe results.

## Still keyed to one identity (not yet changed)

| Where | What it holds | Risk with several people | Change |
| --- | --- | --- | --- |
| `snowflake.Provider.db` (`internal/snowflake/snowflake.go`) | The connection pool, from one identity. | Every query runs as that identity. | **Done for the pool** (a provider per person). Still needed: the hosted connector that reads the caller token. |
| `SnowflakeProvider.catalogs`, `scopedProviders`, `columns` | Source lists and column metadata discovered once. | One person's view of what exists is shown to everyone. | **Done**: they live on each person's own provider. |
| Exact counts (`internal/snowflake/exact_counts.go`) | A full-table count. | In `exact` mode the count is per provider, so per person. In `async` mode the durable cache table is keyed by source only and would still be shared. | `exact` is per person now. Key the `async` cache table by person before enabling it with several people. |
| Background work (counts, prefetch, later exports) | Runs outside a request. | A caller token lasts 120 seconds by default. | Decide per job type: open the connection while the token is valid and keep it; raise the validity; or run only policy-free work as the service. |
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
2. ~~Add the per-person provider pool~~ (done). Add the hosted resolver and the
   connector behind a setting that is off by default, with a fake Snowflake in
   tests for the token handling.
3. ~~Make source discovery and column metadata per person~~ (done with the pool).
4. Make exact counts per person, then the background-work policy.
5. Add a second deployment test with two people on policy-restricted data and
   assert they see different rows and counts (this needs a real account, so it
   is a manual acceptance step before turning the setting on).

## Rules for anyone adding a cache or store

- If it is derived from a Snowflake query, its key must include the principal.
- If it is shared across people on purpose, the code must say why the result is
  identical for everyone and what would make that false.
- A session, job or export id is not a credential. Always check the owner.
- Never take identity from a request body, query string or unsigned header.
