# Design: workbooks saved on the server

Step 30 of `docs/improvement-plan.md`: in a hosted deployment, people save
workbooks on the server, autosave to them, share them read-only and go back to
earlier versions. This note says what is stored, who may do what, and how the
work is split into changes.

## Where this applies

Server workbooks need to know who each person is, so they are only offered
when every request carries a verified identity: a hosted deployment with
`GRIDLINE_IDENTITY=caller` and `GRIDLINE_WORKBOOK_TABLE` set. Everywhere else
nothing changes:

- **Local runs** keep the browser copy and `.gridline` files. There is one
  person, and files already give them backup and sharing.
- **Managed deployments without caller identity** run every request as the
  deployment, so the server cannot tell one person's workbooks from another's.
  Turning the setting on there is refused at startup.

`GET /api/v1/connection` reports whether server workbooks are available, and the
File menu shows the server items only when they are.

## What is stored

A workbook's content is exactly what a `.gridline` file holds today: the
serialized workbook (definitions, layouts, formulas, typed cells, formats,
charts). It never holds query results, session ids or credentials. The server
treats the content as an opaque JSON document:

- It checks that the body is JSON with the workbook envelope (`format`, a
  positive `version` and a `workbook` object; the browser refuses versions newer
  than it knows), and that it is at most 8 MB (a Snowflake text value holds 16 MB;
  a larger workbook can still be saved to a file).
- It does not run anything from it. Opening a workbook rebuilds each table's
  query definition in the browser, and every page, count and export request is
  validated and run as the person who opened it, exactly as now.

Three tables, written by the service's own connection like the other state
tables (`TIMESTAMP_NTZ` holding UTC). `GRIDLINE_WORKBOOK_TABLE` names the first;
the others are beside it with `_VERSIONS` and `_SHARES` added to its name:

```sql
CREATE TABLE IF NOT EXISTS GRIDLINE_APP.APP.WORKBOOKS (
  WORKBOOK_ID VARCHAR NOT NULL,
  OWNER VARCHAR NOT NULL,
  NAME VARCHAR NOT NULL,
  REVISION NUMBER NOT NULL,          -- increases on every save, for conflict checks
  CONTENT VARCHAR NOT NULL,          -- the current workbook, as JSON
  CREATED_AT TIMESTAMP_NTZ NOT NULL,
  UPDATED_AT TIMESTAMP_NTZ NOT NULL,
  UPDATED_BY VARCHAR NOT NULL,
  VERSIONED_AT TIMESTAMP_NTZ NOT NULL, -- when the newest history entry was recorded
  DELETED_AT TIMESTAMP_NTZ          -- set while the workbook is in the trash
);

CREATE TABLE IF NOT EXISTS GRIDLINE_APP.APP.WORKBOOKS_VERSIONS (
  WORKBOOK_ID VARCHAR NOT NULL,
  VERSION_ID VARCHAR NOT NULL,
  REVISION NUMBER NOT NULL,          -- the workbook revision this copy was taken from
  SAVED_AT TIMESTAMP_NTZ NOT NULL,
  SAVED_BY VARCHAR NOT NULL,
  KIND VARCHAR NOT NULL,             -- 'autosave', 'save' or 'restore'
  CONTENT VARCHAR NOT NULL
);

CREATE TABLE IF NOT EXISTS GRIDLINE_APP.APP.WORKBOOKS_SHARES ( -- added with sharing
  WORKBOOK_ID VARCHAR NOT NULL,
  PERSON VARCHAR NOT NULL,           -- a Snowflake user name, as CURRENT_USER() returns it
  GRANTED_AT TIMESTAMP_NTZ NOT NULL
);
```

The content holds filter values and anything a person typed, so the tables are
readable only by the service role and its operators, like the session and count
tables. An operator can name a table in a schema with its own retention and
backup.

## Who may do what

The person comes from the verified identity, never from the request. Every
call loads the workbook and checks the caller's role first; a workbook the
caller may not see looks exactly like one that does not exist (404).

| Action | Owner | Shared with them | Anyone else |
| --- | --- | --- | --- |
| Open, list, see versions | yes | yes | 404 |
| Save, rename, restore a version | yes | no (403) | 404 |
| Share, stop sharing, delete | yes | no (403) | 404 |
| Save a copy as their own | yes | yes | 404 |

- **Sharing is read-only and by name.** The owner adds Snowflake user names (at
  most 50 per workbook). The server cannot check that a name exists without
  extra privileges, so a mistyped name simply never matches anyone. Names are
  compared without regard to case, as Snowflake compares unquoted user names.
- **A shared workbook never widens what a viewer can query.** The viewer's
  grid runs every query as the viewer, so row access and masking policies apply
  to them. What the owner typed or pasted into cells is the owner's content and
  is shown as saved, the same as sending a file; the share dialog says so.
- **Viewers can explore.** Sorting, filtering and pivoting in a shared workbook
  work as usual but are not saved; a bar says "View only" and offers Save a
  copy.
- Ownership does not move in the first version. Save a copy covers handing a
  workbook to someone else.

## Saving, autosave and conflicts

Saving follows the desktop app's file binding. Save to server (and Open from
server) binds the window to that workbook, the title shows its name, and from
then on changes autosave two seconds after the last edit, as the desktop window
already does for files. The browser copy in IndexedDB is kept as now, with the
workbook id beside it, so a reload reopens the same server workbook.

Every save sends the revision it started from. The server writes only if that
is still the current revision (`UPDATE ... WHERE REVISION = ?`, then checks one
row changed) and returns the new revision. Otherwise it returns 409 with who
saved last and when, and nothing is overwritten. The window stops autosaving
and offers:

- **Reload**, which opens the newer copy (the person's unsaved changes are lost,
  so it asks first), or
- **Save a copy**, which saves their version as a new workbook.

The same check covers one person with two windows open.

## Version history

The workbook row holds the current content; the versions table holds earlier
copies:

- An explicit Save (Ctrl+S) always records a version.
- Autosaves record a version only when the last recorded one is more than ten
  minutes old, so history stays readable after an afternoon of edits.
- Restoring a version saves its content as the current workbook (a new revision
  and a `restore` entry), so restoring can itself be undone. If the current
  workbook holds autosaves not yet in the history, they are recorded first, as
  an `autosave` entry, so nothing is lost.
- Each workbook keeps its newest 100 versions; older ones are deleted when a new
  one is recorded.

The history list shows when, who and the kind of each version, and marks the
one the window has open. Picking a version offers Restore (owner only) and Save
as a copy, which makes it a new workbook of the person's own.

## Delete and the trash

Deleting moves a workbook to the trash (sets `DELETED_AT`): it leaves the owner's
list and everyone's shared list, and the owner can restore it for 30 days. The
five-minute sweep each instance already runs deletes workbooks (with their
versions and shares) that have been in the trash longer than that.

## API

All under `/api/v1/workbooks`, JSON in and out, versioned with the rest of the
API.

| Request | Does |
| --- | --- |
| `GET /api/v1/workbooks` | The caller's workbooks and those shared with them: id, name, owner, role, updated time. Sorted by last update. |
| `POST /api/v1/workbooks` | Create from `{name, content}`; returns the summary (id, name, revision, ...). A person may have 500 workbooks. |
| `GET /api/v1/workbooks/{id}` | `{id, name, owner, role, revision, updatedAt, updatedBy, content}`. |
| `PUT /api/v1/workbooks/{id}` | Save `{baseRevision, content, name?, kind}`; 409 on a conflict. |
| `DELETE /api/v1/workbooks/{id}` | Move to the trash. |
| `GET /api/v1/workbooks/trash` and `POST /api/v1/workbooks/{id}/restore` | List and restore trashed workbooks. |
| `GET /api/v1/workbooks/{id}/versions` | Version list without content. |
| `GET /api/v1/workbooks/{id}/versions/{version}` | One version's content. |
| `POST /api/v1/workbooks/{id}/versions/{version}/restore` | Restore a version (owner only, with `baseRevision`). |
| `GET` and `PUT /api/v1/workbooks/{id}/shares` | The list of people it is shared with; the owner replaces it. |

Workbook and version ids are random and opaque, and like session ids they are
not credentials: the role check above runs on every request.

## Code layout

- `internal/model/workbooks.go`: the record types and a
  `WorkbookRepository` interface, with errors for not found, conflict and
  capacity.
- `internal/server/workbooks.go`: the handlers and role checks, plus an
  in-memory repository used by tests and development runs.
- `internal/snowflake/workbook_repository.go`: the three tables, opened with the
  same state-table helpers as sessions and export tickets.
- `web/app/server-workbooks.js`: the File menu items, the open dialog, binding,
  autosave, the conflict and view-only bars, history and sharing dialogs.

## Changes, in order

1. **Repository and API.** *(Done.)* Model, in-memory and Snowflake
   repositories, create, open, list, save with conflict checks, delete to trash
   and the sweep. Tests with two people and two server instances sharing one
   repository, and the Snowflake statements against a fake. Each change runs in
   one Snowflake transaction, and a save updates the row only while it is still
   at the base revision.
2. **Open and save in the browser.** *(Done.)* File menu items, the open dialog,
   binding and autosave, the conflict bar. Autosave skips a workbook that has not
   changed since the last save, so loading a table does not create a revision
   that other windows would see as a conflict. Deleting from the open dialog
   waits for the trash list (change 4), so nothing can be deleted without a way
   back.
3. **Sharing.** *(Done.)* The share dialog, the shared list, view-only mode,
   Save a copy. Only the owner sees the list of people (viewers get 403). A
   viewer's window never autosaves, and on reload it takes the owner's newer
   copy, since nothing a viewer changes is kept.
4. **History and the trash.** *(Done.)* The versions list, restore and save as
   a copy; Delete in the open dialog and the trash list with Restore.

Each change is tested with fakes and merged on its own. Trying it with two
people against a real account waits for the step 28 checks, which need that
account.

## Not covered

Editing together (more than one editor), moving ownership, sharing with roles
or groups, comments, and named versions. Cross-worksheet references can build
on the stable workbook id later.
