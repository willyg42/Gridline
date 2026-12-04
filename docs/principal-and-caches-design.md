# Design: per-person execution, and what has to be keyed by person

This follows `docs/hosted-identity-spike.md`, which found that Snowflake's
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

- A `Principal` (`principal.go`): the verified identifier of the person a request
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

## Still keyed to one identity (not yet changed)

| Where | What it holds | Risk with several people | Change |
| --- | --- | --- | --- |
| `SnowflakeProvider.db` (`snowflake.go`) | The connection pool, from one identity. | Every query runs as that identity. | A connection source per person: a connector that reads the current request's caller token, pooled per person with a short idle lifetime. |
| `SnowflakeProvider.catalogs`, `scopedProviders`, `columns` | Source lists and column metadata discovered once. | One person's view of what exists (including masked or hidden objects) is shown to everyone. | Discover per person, or cache per person. |
| Exact counts (`exact_counts.go`, a Snowflake cache table) | A full-table count, shared. | Ignores row policies, so it tells a restricted person how large the hidden data is. | Count per person (or per verified role set); keep the shared count only for sources known to have no row policy. |
| Background work (counts, prefetch, later exports) | Runs outside a request. | A caller token lasts 120 seconds by default. | Decide per job type: open the connection while the token is valid and keep it; raise the validity; or run only policy-free work as the service. |
| Distinct-value suggestions (`distinct_values.go`) | Not cached today. | None now. | Keep uncached, or key by person if cached later. |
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
2. Add the connection source and the hosted resolver behind a setting that is off
   by default, with a fake Snowflake in tests for the token handling.
3. Make source discovery and column metadata per person.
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
