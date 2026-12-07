# Caller's-rights probe

A throwaway service that answers one question empirically: **can a Snowpark
Container Services service run queries as the person who opened it, and what
does that look like?** It is not part of Gridline and is not built into the
release. The reasoning and the documentation it rests on are in
`docs/archive/hosted-identity-spike.md`.

The service has one page. Opening it shows, as JSON:

- which identity headers Snowflake sent (never their values, except the
  username), and how long the caller token is;
- the result of `CURRENT_USER`, `CURRENT_ROLE`, secondary roles and warehouse
  when connecting **as the caller** and, for comparison, **as the service**;
- how long Snowflake says the caller token is valid;
- optionally, a row count of one table under each identity, to compare what
  each can see.

## Deploy

Use a test database and a test compute pool, not production. Build and push
the image the way `docs/spcs-deployment.md` describes, using this directory as
the build context (`go build -o probe ./spikes/callers-rights`). Then, with
placeholder names replaced:

```sql
CREATE SERVICE spike_callers_rights
  IN COMPUTE POOL <test_pool>
  FROM SPECIFICATION $$
spec:
  containers:
    - name: probe
      image: /<db>/<schema>/<repo>/callers-rights:latest
      env:
        SPIKE_WAREHOUSE: <warehouse>
        SPIKE_TABLE: <db>.<schema>.<table_with_a_row_access_policy>
  endpoints:
    - name: probe
      port: 8080
      public: true
capabilities:
  securityContext:
    executeAsCaller: true
$$;
```

The service owner role needs caller grants for whatever the probe touches
(documented form; check the current reference for views and future objects):

```sql
GRANT CALLER USAGE ON WAREHOUSE <warehouse> TO ROLE <service_owner_role>;
GRANT CALLER USAGE ON DATABASE <db> TO ROLE <service_owner_role>;
GRANT CALLER USAGE ON SCHEMA <db>.<schema> TO ROLE <service_owner_role>;
GRANT CALLER SELECT ON TABLE <db>.<schema>.<table> TO ROLE <service_owner_role>;
SHOW CALLER GRANTS TO ROLE <service_owner_role>;
```

Grant a test user a service role on the endpoint, then open the endpoint URL
(`SHOW ENDPOINTS IN SERVICE spike_callers_rights`) in a browser as that user.

## What to record

Run it as at least three people and note the results in
`docs/archive/hosted-identity-spike.md` (section "Results to fill in").

1. **An analyst whose default role can read the table.** `asCaller.currentUser`
   should be that person, not the service user.
2. **A person whose default role cannot read it, but who has a secondary role
   that can.** Does `asCaller.table.count` work with and without
   `ALTER USER ... SET DEFAULT_SECONDARY_ROLES = ('ALL')`? This decides whether
   a role picker is needed.
3. **A person with a row access policy that hides some rows.** Compare
   `asCaller.table.count` with `asService.table.count`. They should differ.
   This is the property that makes shared workbooks safe.
4. **Token lifetime.** Compare `callerTokenExpiry` with the time now. Then leave
   the page open past that time and reload: does a new request carry a fresh
   token, and does an already-open connection keep working?
5. **Sign-in.** Does a user whose account uses single sign-on reach the page
   through their identity provider?
6. **The plain `Sf-Context-Current-User` header.** Confirm it matches
   `asCaller.currentUser`. The documentation says it is not a signed
   credential; the token is what Snowflake validates.
7. **Latency.** `asCaller.connectMillis` against `asService.connectMillis`.
   A connection per request would be too slow if the gap is large.

Remove the service when done: `DROP SERVICE spike_callers_rights;`
