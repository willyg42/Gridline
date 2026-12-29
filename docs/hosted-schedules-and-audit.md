# A shared audit log for hosted deployments

What a hosted deployment with caller identity (`GRIDLINE_IDENTITY=caller`, see
`spcs-deployment.md`) keeps about what its people do, who may read it, and what
happens when it cannot be written.

## What is recorded

`GRIDLINE_AUDIT_TABLE` names a table of Gridline's own. It is off unless set,
and refused at startup without caller identity, because an event must name a
verified person. Each event has its time (UTC), the person as Snowflake named
them, what was done, the workbook, schedule or file it was done to, the table,
the columns by key, the people or addresses it went to, the row count, the
Snowflake query ID and how it ended.

Recorded: a column restricted or its restriction lifted; an export asked for,
finished, and each download of a large export; a workbook shared or no longer
shared, deleted and restored; and the server starting with its settings, which
change only by starting it again.

Never recorded: cell values, the values filters or searches compare with (a
filtered column is named, its value is not), typed text, message bodies,
credentials.

Restrictions are made in the workbook, so the browser reports them. They are a
help against sharing a column by mistake, not access control: Snowflake's
masking and row access policies are what decides who can read what.

## Who reads it

File › Audit log lists events newest first, a page at a time, filtered by
person, action, table and dates. The people in `GRIDLINE_AUDIT_REVIEWERS`
(Snowflake user names with commas between them; a name in double quotes keeps
its case) see everybody's. Anyone else sees only their own: the server adds
that condition to the query whatever the browser asks for.

The log is append-only through Gridline: the service role needs only `SELECT`
and `INSERT`, and there is no way to change or delete an event in the app. How
long events are kept is the operator's decision, with a role of their own.

## When it cannot be written

An action that shows data to someone, lets it out or removes something is
written first, and **refused** when that fails, with a message that it was not
done: asking for an export, lifting a restriction, sharing a workbook with
someone new, deleting or restoring a workbook. If the action itself then fails,
a second event says that it did not happen. A server that cannot write its
start does not start.

What only holds data back is **never refused** for the log's sake: restricting
a column and ending a share. Neither is how something ended (an export that
finished). When such an event cannot be written, the server logs an error with
the whole event, keeps up to 1,000 of them in memory and tries again every 30
seconds; each has an ID, so a second try never makes two. Reviewers see in the
Audit log since when it could not be written and how many events wait. If the
server stops before then, those events are only in its log.

## Looking at it without Snowflake

`GRIDLINE_DEMO_HOSTED=on` with `APP_DATA_MODE=demo` shows a hosted deployment
on demo data. A list in the header chooses which of three made-up people to be;
Carla reviews the audit log. The log and the workbooks are files in the
*Gridline/Hosted demo* folder of the user configuration folder. Because anyone
can choose who to be, it is refused with real data and on any address but this
computer's own.

## Not verified on a live account

Tested against a scripted database and the demo only:

- the audit table's inserts and filtered reads on Snowflake, and that `SELECT`
  and `INSERT` are enough;
- caller identity itself (see `principal-and-caches-design.md`).
