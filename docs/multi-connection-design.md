# Several connections side by side

Status: steps 1 to 4 are built (server and browser). A table on a closed
connection says "not signed in"; selecting the notice opens the Connect dialog
with the account, user and role filled in, and signing in reads the table
again. Direct and large staged exports follow the connection (below). Step 5
(a second desktop window) is blocked by the window toolkit; see below.

## What works today

A local Gridline process holds **one** Snowflake connection (a
`connectionManager`). The browser signs in at runtime; signing in again
replaces it, and the replacement resets every query session, exact-count cache
and aggregate cache, because they all belong to the old connection. A workbook
can already hold several connected tables, but they are all tables of that one
connection. Opening a second browser tab shares the same connection and the
same server state. Hosted (per-person) and managed deployments each have one
connection per person or per process, chosen by the operator.

## What people want

Two things, which are different amounts of work:

1. **Two windows on one connection.** Another window to look at a second table
   or the same table sorted differently.
2. **Two connections at once.** One table from one account or role next to a
   table from another, in the same workbook or in separate windows.

## Decisions

- **Windows are free; connections are not.** A second window (a browser tab,
  or a second desktop window) already works on the shared connection, and each
  keeps its own worksheet state. The one gap is that a second window does not
  see the first window's unsaved workbook; that is a workbook question, not a
  connection one, and is left alone.
- **A connection is named in each request, not stored globally.** The server
  keeps a small registry of open connections for the local person, each with an
  opaque id. Every request that reaches Snowflake carries the id of the
  connection it uses in a header (`X-Gridline-Connection`); without it the
  request uses the primary connection, so older clients and tabs still work.
- **Query sessions, exact counts and aggregates belong to a connection.**
  Signing in again to the *same* connection id still resets them. Adding a
  *second* connection resets nothing.
- **A connected table in a workbook remembers its connection** by a non-secret
  label (account, user, role, warehouse), never by credentials. Opening the
  workbook on another day shows each table's connection as "not signed in" and
  asks to sign in to that account; it does not guess one.
- **Hosted and managed deployments stay single-connection.** The connection
  there is the operator's or the caller's identity; letting a browser open more
  would bypass both. The registry only exists in local-first mode.
- **Secrets stay where they are.** The registry holds the same in-memory
  credentials the manager holds now. Nothing about a connection is written to
  the profile file except what "Remember" already writes, per connection.

## Order of work

1. **Registry in the server.** `connectionManager` becomes a map of id →
   {provider, info}, with the first one the primary. `GET /api/v1/connections`
   lists them (labels only); `POST` adds one; `DELETE /api/v1/connections/{id}`
   closes one and releases its sessions. Requests read the header, and an
   unknown id is a plain 404 ("that connection was closed"). The single
   `/api/v1/connection` endpoint keeps working on the primary.
2. **Per-connection state.** Query sessions, count caches and aggregate caches
   record the connection id they were made on, and are released with it.
3. **Browser: choose the connection per connected table.** The source picker
   and "Connect" dialog gain "Add connection"; each connected table stores its
   connection label and sends the id with its requests. The status bar shows the
   connection of the active table.
4. **Reconnect on open.** A table whose connection is not open says so and
   offers to sign in; filling it in reuses the Connect dialog with the account
   prefilled.
5. **Second desktop window.** Not built, and not possible with the current
   window toolkit (Wails v2.17): one process has one window, and the page is
   served to that window by an in-process asset handler, not on a network
   port, so there is no address a second window or the browser could open. A
   second process would not share the first one's connections, which is the
   whole point. Options when it is wanted: move to a toolkit release that has
   multiple windows, or have the desktop build also listen on loopback with the
   access token so a browser tab can be opened on the same server (a browser tab
   already works on a server run from the command line). Neither is started.
   Until then a second window means running the server and opening the browser.

## What the browser does now (step 3)

- **Connect to Snowflake** has "Add as another connection" once signed in (never
  in a hosted deployment). It posts to `/api/v1/connections`, keeps the page and
  the main connection as they are, remembers the connection only when "Remember"
  is ticked (see below), and refuses a
  connection whose name (user, account, role) is already open. Open added
  connections are listed with a Close button.
- A connected table remembers its connection by a non-secret label (`user @
  account · role`); an empty label is the main connection. The "Choose data for
  this worksheet" screen shows a Connection choice once there is more than one.
- Every request that reaches Snowflake goes through `scopedFetch`
  (`web/app/connection-scope.js`), which adds the `X-Gridline-Connection` header
  from the active table's label. A label that is not open fails the request
  before it is sent, so a table is never read from the wrong account. Starting an
  export is among the scoped requests, so the server's refusal applies.
- Pivot and drill-through worksheets copy the connection of their source table.

## Remembering an added connection

Ticking "Remember this connection" while adding saves it as a profile, the same
way the main sign-in does: non-secret settings in `connections.json`, secrets in
the operating-system credential store. The default name is `user@account` plus
the role, so one account added in two roles is two entries. It is not the
last-used profile, so it is never reopened by itself at start-up. It shows in the
saved-connections list; picking it and "Add as another connection" signs in with
the stored secrets. When a worksheet's connection is closed and a saved
connection matches its label (user, account and role), the sign-in dialog opens
with that saved connection already chosen. If the save fails (no credential
store, a bad name) the connection stays open and the dialog says it was not
remembered.

## What the server does now (steps 1 and 2)

- `GET/POST /api/v1/connections` list and add connections beside the primary one
  (at most 3); `DELETE /api/v1/connections/{id}` closes one. An added connection
  is saved to the profile file only when asked (`remember`), and never changes
  the primary or the last-used profile.
- A request with `X-Gridline-Connection: <id>` runs on that connection; an
  unknown or closed id is a 404, never the primary. Managed and per-person
  deployments refuse the header and the endpoints.
- Query sessions and the aggregate cache are keyed by the person and the
  connection, so the same table name on two connections never shares a page or a
  result (counts live in each connection's own provider). Closing a connection
  stops its running pages. Shutdown closes every connection.
- A direct export ticket records the added connection it was made on, and the
  download (a plain link with no header) runs on that connection; if it has been
  closed the download is a 404, never the primary connection.
- A large staged export job records its connection too. Checking, downloading,
  cancelling and the expiry sweep all use the job's own connection, whatever the
  later request carries. If that connection was closed the job is listed as last
  stored, checking or removing it answers 404 "that connection was closed", and
  its files stay in that identity's stage until the connection is added again
  (the sweep tries again each round); they also expire with the stage's own limits.

## Not decided

- Whether a worksheet may combine columns from two connections. It cannot:
  every table is a separate query, and a join across accounts is not possible in
  Snowflake. Calculated columns stay within one table.
- How many connections to allow. A small fixed limit (for example 4) keeps the
  number of pools bounded; the number is a guess.
- Whether signing out of the primary closes the others. Likely not.

## Risks

- A request that forgets its header silently uses the primary connection and
  could show data from the wrong account. The header must be set in one place in
  the browser's request code, and the response should say which connection
  answered, so the status bar can show it.
- Every cache key that is not already per-connection must become so; a missed
  one is a data leak between accounts. Step 2 includes an audit and a test that
  the same source name on two connections never shares a page or a count.
