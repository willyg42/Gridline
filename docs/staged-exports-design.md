# Design: staged exports for very large results

Step 31 of `docs/improvement-plan.md`. Today an export is a query whose rows
the server reads one at a time and writes to the download as it goes
(`internal/server/exports.go`). That works up to a few million rows. Beyond
that, three things break down:

- One Snowflake cursor and one HTTP response stay open for the whole export,
  up to 15 minutes. A dropped connection loses everything.
- The server formats every value itself, on one core, so Parquet and CSV
  output is slow next to what the warehouse can do.
- A deployment can run only a few exports at once, because each holds a
  connection and a request for its whole length.

A staged export has Snowflake write the files (`COPY INTO <location>`). The
server keeps track of the job and serves the finished files. This note says
where the files go, who can read them, how a job runs and ends, and how the
work is split into changes.

## When it is used

Streaming stays the default. It is simpler, starts sooner and needs no
storage. The export dialog offers a staged export only when both of these are
true:

- the deployment has staged exports turned on (`GRIDLINE_EXPORT_STAGED=on`,
  off by default), and
- the person asked for more rows than streaming allows
  (`GRIDLINE_EXPORT_MAX_ROWS`), or for "all rows" while the known row count is
  above that limit.

The dialog then says the file will be prepared in Snowflake and will appear
in the Exports list when it is ready, which is the usual pattern for large
downloads. Excel files are never staged: a worksheet holds about a million
rows, and streaming already covers that.

## Who can read the files

The rule that matters: **a file may only be read by the identity whose query
produced it.** Row access and masking policies were applied for that
identity, so anyone else reading the file would see data they may not be
allowed to see.

A shared named stage cannot keep that rule. Snowflake grants `WRITE` on an
internal stage only together with `READ`, so everyone who can write exports
could also `LIST` and `GET` everyone else's. So files go to a stage only the
running identity can read:

| Run mode | Query runs as | Files go to |
|---|---|---|
| Local | the signed-in person | their user stage, `@~/gridline-exports/<job>/` |
| Hosted, caller identity | the caller | the caller's user stage, `@~/gridline-exports/<job>/` |
| Managed, no caller identity | the deployment | a named stage owned by the deployment (`GRIDLINE_EXPORT_STAGE`) |

The managed case without caller identity already runs every query as the
deployment, so its own stage holds nothing a person could not already export.

**To verify against a real account** (with the step 28 probe):
- a caller's-rights connection can `COPY INTO @~` and `GET` from it;
- the service's own role cannot read a caller's user stage.

If the first fails, staged exports stay off in caller mode. The design does
not fall back to a shared stage.

## How a job runs

1. `POST /api/v1/exports` with `"staged": true` validates the definition
   exactly as today, using the same structured query spec and never SQL from
   the browser. It records a job and returns its opaque id.
2. The server builds the same projection, filters and order as the streaming
   export. It wraps them in `COPY INTO @<stage>/<job>/ FROM (<query>)`, with
   bound parameters, the chosen file format, `HEADER = TRUE`, and the row
   limit as a `LIMIT`. The job id is server-generated hex, so nothing from the
   request reaches the path.
3. The statement is submitted asynchronously on the person's connection. The
   job records the Snowflake query id, so any instance can check status and
   cancel it.
4. When the query finishes, the server lists the files with sizes and marks
   the job ready.
5. `GET /api/v1/exports/{job}/files/{n}` streams one file to the browser,
   reading it from the stage as the same identity. The browser talks only to
   this server; it never receives stage paths or cloud-storage URLs.

Formats map onto Snowflake's own unload formats:

| Gridline format | Unload format |
|---|---|
| CSV | `TYPE = CSV`, quoted fields, `COMPRESSION = NONE` |
| TSV | `TYPE = CSV`, `FIELD_DELIMITER = '\t'` |
| JSON lines | `TYPE = JSON`, one object per row from `OBJECT_CONSTRUCT_KEEP_NULL` |
| Parquet | `TYPE = PARQUET` |

For CSV and TSV, the projection applies the same formula-injection guard as
streaming exports, in SQL: a text value starting with `=`, `+`, `-`, `@`, tab
or carriage return gets a leading `'`. Headers come from column labels, as
they do now.

Snowflake writes one file up to 5 GB (`SINGLE = TRUE`, `MAX_FILE_SIZE`).
Larger results are split into numbered parts, and the Exports list shows one
link per part. Splitting at 5 GB is familiar from other large-file
downloads, and it avoids zipping on the server.

## Lifecycle and limits

The job state lives in a repository like the export tickets. It uses memory
by default, or a Snowflake table beside the ticket table when
`GRIDLINE_EXPORT_TABLE` is set, so it works across instances. Each job
records:

- owner and format
- status: running, ready, failed or cancelled
- query id
- file names and sizes
- the creation and expiry times

Rules:

- **Owner only.** Every job request checks the owner. Another person's job
  answers 404, like workbooks.
- **Limits.** Each person has at most 2 running and 10 kept jobs. A job may
  run for `GRIDLINE_EXPORT_STAGED_MAX_MINUTES`, default 60, enforced with
  `STATEMENT_TIMEOUT_IN_SECONDS` on the statement. The row cap is
  `model.MaxExportRowLimit`.
- **Cancel.** Cancelling a running job runs `SYSTEM$CANCEL_QUERY` and removes
  any files written so far.
- **Expiry.** Files are kept for 24 hours, then removed with `REMOVE`.
- **Cleanup in user stages.** Only that person can remove files from their
  own stage. So cleanup runs as them: when a download finishes, and on their
  next request after expiry. Someone who never comes back leaves files in
  their user stage until an administrator runs the cleanup statement in the
  admin guide. That cost is the price of keeping files private, and it is
  stated in the docs.
- **Named stage.** The sweeper removes expired jobs' files with the
  deployment's own connection.
- **Audit.** Each job writes one audit line, the same as streaming exports:
  person, source, format, rows, bytes, outcome and query id.

## What the person sees

- The export dialog shows "Prepare in Snowflake" when the export qualifies.
- The Exports list lives in the File menu and shows each job with its status
  (Preparing…, Ready, Failed, Expired) and its size when ready.
- Each ready job offers Download (or one link per part) and Remove. Each
  running job offers Cancel.
- The list polls while any job is running and stops when none is. It survives
  a reload because jobs are server-side.

## Changes

1. **Jobs and API.**
   - The model types and the repository, held in memory or in Snowflake.
   - The `COPY INTO` builder for each format.
   - Async submit, status checks, cancel and the sweeper.
   - All of it tested against the fake Snowflake.
2. **Download and cleanup.**
   - Stream files from the stage as the running identity.
   - Remove files after download and on expiry.
3. **Browser.**
   - The "Prepare in Snowflake" choice in the export dialog.
   - The Exports list with progress, cancel, download and remove.
   - User guide updates.
4. **Real account** *(needs the account)*:
   - The stage checks above.
   - One 100-million-row export in each format, timed.
