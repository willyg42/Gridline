# Deep jumps in sorted results

Status: design, with the real-account check of option 2 done (below). The honest
message with Cancel (option 1) is built; option 2 is not. Written 2026-12-20
after timing real jumps on the 5,000,000-row test table
(`GRIDLINE_TEST.DATA.ORDERS_BIG`, X-Small warehouse).

## The problem

Jumping to a row far into a **sorted** result takes 7 to 16 seconds the first
time. Browsing without a sort does not: row 2,500,000 loads in about 2.5 s.

## What was measured

Each row is one page read through `GET /query-sessions/{id}/pages?row=N`, run
once from a cold session. Snowflake's own result cache makes a repeat of the
exact same query fast (about 0.4 s), so only first runs count.

| Sort | Row | Time | Note |
| --- | --- | --- | --- |
| none | 2,500,000 | 2.5 s | plain offset, no ordering to compute |
| REGION | 1,000,000 | 7.5 s | |
| ORDER_ID (unique) | 2,500,000 | 6.8 s | no tie-break term needed |
| NET_SALES | 2,500,000 | 11.7 s | ties settled by a hash of every column |
| REGION | 3,500,000 | 13.1 s | already read from the far end of the sort |
| REGION | 2,500,000 | 0.4 s | Snowflake result cache hit (an earlier identical query) |

## Why

Snowflake has to sort the whole result before it can return any offset, so the
cost is a full sort of every row with all projected columns, not a function of
how far the jump goes. Reading a page from the far end (already implemented in
`planReversedPage`) saves the cost of skipping rows but not the sort, which is
why 3,500,000 is not faster than 1,000,000. Each new jump with a different
offset is a new query and sorts again; only an identical repeat is cached.

## Options

1. **Say so, and make it cancellable (small).** Keep the cost, but show an
   honest message ("Sorting 5,000,000 rows in Snowflake; this can take about
   15 s"), keep Cancel visible, and keep the grid usable meanwhile. Cheap, and
   it needs no new server state, but every sorted jump still pays the sort.

2. **Sort once, page many times (recommended).** When a sorted query is first
   opened, or on the first deep jump, run the ordered query once asynchronously
   (as staged exports already do) and keep only its Snowflake query id on the
   query session. Later jumps and page reads then read
   `TABLE(RESULT_SCAN('<query id>'))` by position with an ordinary
   `LIMIT/OFFSET`, which skips the sort entirely. Nothing is held in the browser
   or this process beyond the id; the sorted result lives in Snowflake's result
   cache (24 hours, same user and role) and is released with the session.
   - Matches the principle of reusable Snowflake results and the pattern in
     `docs/staged-exports-design.md`; it never loads the result into this
     process.
   - Checked on the real account (see "Real-account check" below): a plain
     `RESULT_SCAN` does **not** keep the order, so the saved query must carry a
     row number (`ROW_NUMBER() OVER (ORDER BY ...)`) and pages are read by
     `WHERE row_number > m AND row_number <= m + n`.
   - Falls back to today's query when the id has expired or the scan fails, so
     a failure costs time, not correctness.
   - The first sorted jump still waits for one sort. After that, every jump in
     the same sorted view is fast.

3. **Seek by value for keyed sources (later).** With an operator-verified
   stable key, jump by comparing against a sampled sort-key value and the key
   instead of an offset. Fast, but approximate for "go to row N", and only for
   sources with a verified key. Not for the keyless default.

4. **Lighter sort (probably small gain).** Sort a narrow projection (sort
   columns plus row identity) and fetch the page columns after. Keyless sources
   have no row identity, so this needs the hash of all columns twice and may
   not beat option 2.

## Real-account check (2026-12-20)

A read-only probe on the 5,000,000-row table, sorted by REGION then ORDER_ID
(a unique key, so the correct order is known), with the query run once and its
rows never fetched:

- **Plain `RESULT_SCAN ... LIMIT/OFFSET` returns rows in the wrong order.** The
  page at offset 2,499,999 started at a different row than the direct ordered
  query (`ORD-0003800223` against `ORD-0004995689`), and the first page did not
  start at the lowest key. Pages repeated identically between reads, so the
  saved result is stable, just not in sort order.
- **A saved result with a row number is correct.** With
  `SELECT ROW_NUMBER() OVER (ORDER BY ...) AS GL_RN, * ... ORDER BY GL_RN` run
  once, reading `WHERE GL_RN > m AND GL_RN <= m + 100 ORDER BY GL_RN` returned
  exactly the same 100 rows, in the same order, as the direct ordered query at
  offsets 0, 1,000,000, 2,499,999 and 4,999,900.
- **Speed.** Creating the numbered result took about 3 s here (the table was
  warm from the earlier run; a cold sort has taken 7 to 13 s). Every page read
  from it then took about 1.1 s at any depth. The direct query took anywhere
  from 0.15 s (result cache hit) to 11 s.

So option 2 is sound, as long as the row number is part of the saved query and
every page is read by that number, never by position.

## Recommendation

Option 1 is done. Build option 2 behind the existing offset path, with the row
number in the saved query.
Leave option 3 until an operator has a verified key and asks for it.

## Open questions

- Warehouse cost: option 2 runs one full sort per sorted view instead of one
  per jump, which is normally cheaper, but the first read gets slightly more
  expensive if the person never jumps. Run it only on the first deep jump
  (offset past the shallow-offset threshold), not on every sort.
- Interaction with as-of reads (time travel): the result would be pinned to the
  as-of time already used by the session.
- Session cleanup: the stored query id must be dropped when the session
  expires, is cancelled or is evicted (see the lifecycle rule in `AGENTS.md`).
