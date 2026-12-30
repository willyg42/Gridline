# Design: state shared between server instances

Step 29 of `docs/improvement-plan.md`: let more than one Gridline instance serve
one hosted deployment. This note lists the state each instance keeps, says
which of it must be shared and how, and what stays local on purpose.

## What a query session really is

Every data provider today answers pages from the session's query definition:
no provider opens a warehouse-side session or holds a result set
(`OpenQuerySession` was never implemented). A query session is therefore:

- an opaque id, the owner, the validated definition, created and expiry times;
- whether it was cancelled;
- the page requests running right now, so cancel and close can stop them.

The first two are small, immutable apart from the cancel flag, and can live in
a shared table. The third is a set of `context.CancelFunc`s and can only live in
the instance running the request.

So a session is stored as a record, and any instance can serve its pages by
running the definition with the requester's own provider (their own identity in
caller mode). The provider-session indirection is removed: an unused adapter is
not kept for a hypothetical provider.

## Decisions

| State | Where it lives | Why |
| --- | --- | --- |
| Query-session records | A `model.QuerySessionRepository`: in memory by default; a Snowflake table when `GRIDLINE_SESSION_TABLE` is set (managed or caller mode). | Any instance can serve any page, cancel or close. |
| Running page requests | Local to the instance, keyed by session id. | Cancel functions cannot be shared. Cancel and close mark the record, stop local requests at once, and other instances refuse further pages; a page already running elsewhere finishes. |
| Aggregate and pivot cache | Stays local (five minutes, keyed by person and definition). | A miss only costs a query, and Snowflake's own result cache is shared and policy-aware. Storing governed results in a Gridline table would let anyone who can read that table see them. |
| Export download tickets | A `model.ExportTicketRepository`: in memory by default; a Snowflake table when `GRIDLINE_EXPORT_TABLE` is set. | Tickets live two minutes and are used once, but the download can reach another instance. |
| Per-person providers and connection pools | Local. | Connections cannot be shared; each instance opens its own for the person. |
| Exact counts (`async`) | Already in a shared table. | Done earlier. |
| Running-export and concurrency limits | Local, so they are per instance. | Global limits come with the concurrency work listed under "Before multi-user production". |

## The session table

```sql
CREATE TABLE IF NOT EXISTS GRIDLINE_APP.APP.QUERY_SESSIONS (
  SESSION_ID VARCHAR NOT NULL,
  OWNER VARCHAR NOT NULL,
  DEFINITION VARCHAR NOT NULL,      -- the validated query definition, as JSON
  CREATED_AT TIMESTAMP_NTZ NOT NULL, -- UTC
  EXPIRES_AT TIMESTAMP_NTZ NOT NULL,
  CANCELLED_AT TIMESTAMP_NTZ
);
```

- Written by the service's own connection, which touches no governed data.
  Definitions can hold filter values a person typed, so the table is readable
  only by the service role and its operators, like the count table.
- Ownership is checked on every read, cancel and close, exactly as now: someone
  else's id looks like an unknown one, and deletes and cancels include the owner
  in their `WHERE` clause.
- Reads go through a short local cache (two seconds) because every page needs
  the record; a cancel on another instance is therefore seen within two
  seconds. A cancel or close on this instance updates its cache at once.
- Each instance deletes expired rows every five minutes, so cleanup does not
  depend on any one instance staying up.
- The 256-session bound applies to the in-memory store, which gives up a
  person's oldest session for their new one when it is full. The table relies on the
  30-minute expiry and the sweep.

## The export ticket table

```sql
CREATE TABLE IF NOT EXISTS GRIDLINE_APP.APP.EXPORT_TICKETS (
  TICKET_ID VARCHAR NOT NULL,
  OWNER VARCHAR NOT NULL,
  DEFINITION VARCHAR NOT NULL,      -- what to export, file name, format, row limit
  EXPIRES_AT TIMESTAMP_NTZ NOT NULL -- UTC
);
```

- Taking a ticket reads the owner's unexpired row and then deletes it; only the
  request whose delete removed the row gets the ticket, so two instances cannot
  both use one ticket.
- The 256-ticket bound applies to the in-memory store; each instance sweeps
  expired rows every five minutes.
- The limit of one running export per person and four overall is still per
  instance.

## Lifecycle changes

- Closing an idle person's provider (caller mode) no longer deletes their
  sessions: a session is a definition, and the next page opens a new provider.
  It still stops that person's requests running in this instance.
- Switching connections in local mode still forgets every session.

## Status

Built: the repository interface (`internal/model/query_sessions.go`), the in-memory
store, the local running-page registry and read cache (`internal/server/session_store.go`),
and the Snowflake table (`internal/snowflake/session_repository.go`), turned on by
`GRIDLINE_SESSION_TABLE`. Export tickets follow the same pattern
(`internal/model/export_tickets.go`, `internal/snowflake/ticket_repository.go`),
turned on by `GRIDLINE_EXPORT_TABLE`. Tested with two in-process instances
sharing one repository (pages, cancel, a download from the other instance) and
with a fake Snowflake. Both tables are in `deploy/spcs/bootstrap.sql`; the
service template sets neither, because it runs one instance.

## Not covered

Running two instances against a real account (needs the account) and global
concurrency limits.
