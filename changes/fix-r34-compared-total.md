### Fixed

- A pivot that keeps its Top N (or filters rows by a value) and is compared with
  another table showed that table's total, and its Other row, for the rows kept
  only, under the label "Total of all rows". A Top 3 of six regions showed about
  half of the target. They now cover every row, on screen, in files and in
  emails. If you sent such a pivot, send it again: schedules are right from
  their next run.
- A scheduled Top N compared with another table finds its rows at each run. It
  kept those of the day it was made, so a region new to the top had no target.
