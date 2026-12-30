# Schedules and a shared audit log on a hosted deployment

What a hosted deployment with caller identity (`GRIDLINE_IDENTITY=caller`)
keeps about what its people do, and how it runs and emails their scheduled
exports with nobody's computer on. Setting it up is in `spcs-deployment.md`.

# The audit log

## What is recorded

`GRIDLINE_AUDIT_TABLE` names a table of Gridline's own. It is off unless set,
and refused at startup without caller identity, because an event must name a
verified person. Each event has its time (UTC), the person as Snowflake named
them, what was done, the workbook, schedule or file it was done to, the table,
the columns (by key; a calculated one by its name, *Pay copy (calculated)*), how
restricted columns are used, the people or addresses it went to, the row count,
the Snowflake query ID and how it ended.

Recorded: a column restricted or its restriction lifted; an export asked for,
finished, and each download of a large export; a workbook shared or no longer
shared, opened by somebody it is shared with, deleted and restored; a schedule
made, changed, paused, resumed and deleted, each run (*Due every day at 07:30* or *Run now*), to whom it was sent,
and a run that waits for its owner; an email refused because an address is
outside the allowed domains, when a schedule is saved or a run would send it;
the log itself taken as a file; and the server starting with its settings, which
change only by starting it again.

A changed schedule says from what to what: its name, time, recipients, and, for
what it exports, the table, format, columns, fields, values and filtered columns
that were added or are gone. A new message, a changed search, a filter's other
value and a changed formula are said to have changed, without their text.

Never recorded: cell values, the values filters or searches compare with (a
filtered column is named, its value is not), headings and formulas, message
bodies, credentials. The names of schedules, their sheets, workbooks, files and
calculated columns are recorded as people typed them.

Opening a shared workbook is recorded once for each person in five minutes, as
the page reads it more than once. The owner opening their own is not recorded.

## Restricted columns that leave

A schedule, a run or an export that uses a restricted column says how, a line
for each: *PAY: its own values are in the file*, *PAY: Pay copy is built from it*
(through other calculated columns too), or that the rows are filtered, sorted or
matched by it. It also says when the person was asked and chose to send it, and
when a column was left in a schedule as it was restricted. **Uses restricted
columns** in the Audit log lists only these events, and the pauses and resumes
of a schedule that uses one: those send nothing, but say what is held back or
let go again.

The server works out how a column is used from the fields and formulas of the
request it carries out. It has the browser's word for two things: which columns
are restricted, and that the person was asked. Restrictions are made in the
workbook, so the browser reports them, with each export and when they are made,
with the workbook they are in; the server looks up its name. One not saved on
the server is said to be so, and one lifted by somebody it is shared with is
said to be lifted only in their own view.
They are a help against sharing a column by mistake, not access control:
Snowflake's masking and row access policies are what decides who can read what.

## Who reads it

File › Audit log lists events newest first, a page at a time, filtered by
person, action, table, dates and use of restricted columns. The people in `GRIDLINE_AUDIT_REVIEWERS`
(Snowflake user names with commas between them; a name in double quotes keeps
its case) see everybody's. Anyone else sees only their own: the server adds
that condition to the query whatever the browser asks for.

**Save as CSV** gives the events that match the filters as a file, the newest
10,000 of them; it says when there are more. Taking it is itself recorded, with
the filters used, and refused when that cannot be written. Text that begins as a
formula does is kept as text.

A reviewer can **pause** somebody else's schedule from its newest event. That is
all: they cannot see what it holds beyond the log, change it, run it or resume
it. The pause is recorded, the owner's list says who paused it, and Run now is
refused until the owner resumes it.

The owner can still make another schedule. When one sends a table to an address
that a schedule paused by a reviewer sent it to, whether it is new, gains the
address or gains a sheet, the owner is shown who paused which schedule and why,
and asked before it is saved. It is not blocked. If they go on, the event names
the paused schedule, its ID and the reason, so the reviewer finds it. Put in
place of what a schedule sent (**Update**), the same is logged without the
question. A paused schedule that was deleted or had the address taken out is no
longer compared.

The log is append-only through Gridline: the service role needs only `SELECT`
and `INSERT`, and there is no way to change or delete an event in the app. How
long events are kept is the operator's decision, with a role of their own.

## When it cannot be written

An action that shows data to someone, lets it out or removes something is
written first, and **refused** when that fails, with a message that it was not
done: asking for an export, lifting a restriction, sharing a workbook with
someone new, deleting or restoring a workbook, making, changing, resuming or
deleting a schedule, and sending a scheduled file. If the action itself then fails,
a second event says that it did not happen. A server that cannot write its
start does not start.

What only holds data back is **never refused** for the log's sake: restricting
a column, ending a share and pausing a schedule. Neither is opening a workbook
somebody shares with you, nor how something ended (an export that
finished). When such an event cannot be written, the server logs an error with
the whole event, keeps up to 1,000 of them in memory and tries again every 30
seconds; each has an ID, so a second try never makes two. Reviewers see in the
Audit log since when it could not be written and how many events wait. If the
server stops before then, those events are only in its log.

# Schedules the server runs

`GRIDLINE_SCHEDULE_TABLE` names the table schedules are kept in. It is off
unless set, and refused at startup without caller identity and a mail server
(`GRIDLINE_MAIL_HOST`): without the first a run would read as the service, and
without the second it would have nowhere to send its file.

## Whose access a run has

A schedule belongs to the person who made it. Nobody else sees it, changes it
or runs it, reviewers included, but a reviewer of the audit log can pause it. Its queries run as that person, with the roles,
grants, row access and masking policies they have at the time of the run, never
as the service and never as anyone else. Recipients get what the owner could
read then, and choosing them is the owner's act, recorded in the audit log.

Snowflake gives a service a person's identity only while that person is there:
the token in each request lasts about two minutes. So when an owner uses
Gridline, the server opens three connections as them, checks on each that
Snowflake says it is them, and keeps those open for their schedules. They are
opened afresh at most once an hour while the person is there, and closed when
their last active schedule is paused or deleted. The limits follow from that,
and the app says them where a schedule is made:

- After the server restarts, or when Snowflake ends the connections, schedules
  **wait until their owner opens Gridline once**. The list says *Waiting for
  ANA to open Gridline*, and the audit log has it, so a reviewer can see it. A
  run missed while waiting then happens once.
- An owner who has not come for 35 days is waited for in the same way.
- An owner who lost access to the table gets a failed run that says why, and
  no rows. There is no falling back to another identity.
- With several instances, the one the owner's requests reached runs it.

### Telling the owner

So that a schedule does not stop without anyone noticing, the server emails its
owner through the operator's mail server:

- **Seven days before** the 35 days are up, once for each absence: open Gridline
  by that day and the schedules go on.
- **When a run waits**, once: a restart or ended connections cannot be foreseen.
  Schedules that wait while another of the owner's already does are not told of
  again.

Neither message holds data. Both go to the address the owner gives in the form
(*Email me here if it has to wait*), or to their sign-in name where that is an
address; it must be of an allowed domain. With no address nothing is sent, and
the schedule says so. The schedule shows what was last sent and until when it
reads as its owner, and the audit log records each message. To tell an instance
apart from an absence, the day of the owner's last visit is written on their
schedules, at most daily. Nothing about how access is kept changes: no
credentials are stored, and an email renews nothing.

So this is not a scheduler for a service nobody visits. A deployment that must
send every morning whoever has left needs a service identity with its own
governed access, which Gridline does not offer because it could show a person
more than they may read.

## Sending once

Instances share the table. A due run is claimed with a lease of five minutes,
renewed while it runs. Just before the message goes out the row is marked as
sending, and only if the schedule is still as it was claimed: one changed,
paused or deleted meanwhile is not sent. An instance that stops before that
mark leaves the run to be done again; one that stops after it leaves a message
that may or may not have arrived, so the run is recorded as *may have arrived*
and **not sent again**. A file is sent at most once for each time. Instances
compare their own clocks, which must agree to within a minute or so.

## What else holds

- Files are written to a folder made for the run and removed after it. They are
  only emailed, so a schedule needs at least one recipient. The container needs
  room for one file for each run at once (three).
- Times are in the time zone of the browser the schedule was made in, shown
  beside them.
- 20 schedules a person, 1,000 in all, and 100 people whose access is kept.
  The row limit, the 20 MB attachment limit, restrictions, records and run
  history are those of a local run.
- When the schedule table cannot be read or written, changes are refused and
  nothing is sent.
- A deleted schedule's runs are kept 90 days. Once an hour an instance looks
  for schedules that wait and removes what is too old; this and each owner's
  changes use the service's warehouse for a moment.

## Email

The operator's environment sets the mail server; the browser chooses only
recipients and a message. The app shows the sender and the allowed domains,
never the server's name, user or password. `GRIDLINE_MAIL_ALLOWED_DOMAINS` is
checked when a schedule is saved and again when it sends.

# Looking at it without Snowflake

`GRIDLINE_DEMO_HOSTED=on` with `APP_DATA_MODE=demo` shows a hosted deployment
on demo data. A list in the header chooses which of three made-up people to be;
Carla reviews the audit log. The log, the
schedules and the workbooks are files in the
*Gridline/Hosted demo* folder of the user configuration folder. Because anyone
can choose who to be, it is refused with real data and on any address but this
computer's own. Schedules are offered there when `GRIDLINE_MAIL_HOST` and
`GRIDLINE_MAIL_FROM` name a mail server; use a test one on this computer.

# Not verified on a live account

Tested against a scripted database and the demo only:

- the audit table's inserts and filtered reads on Snowflake, and that `SELECT`
  and `INSERT` are enough;
- the schedule table's claims and updates, and that two instances never both
  win a claim on Snowflake;
- that a connection opened with a caller token goes on working for days, with
  the driver keeping its session alive, and follows changes to the person's
  roles and policies as they happen;
- that Snowflake ends such a connection when the person is disabled;
- email from a container, through an external access integration;
- caller identity itself (see `principal-and-caches-design.md`).
