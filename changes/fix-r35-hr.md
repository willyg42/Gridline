### Added

- **Show values as** has **% of parent row total** and **% of parent column total**: each value against the subtotal of the group one level above it (a status against its region, a quarter against its year), and the outermost level against the grand total. The parent's total covers every row, also with a Top N, a value filter or the row limit, and files, emails, charts, sorting and colour rules use the same shares.
- What is favourable can be **Neither (headcount)**: a change keeps its sign and its highlight, without green, red, F or U.
- A number's **⋯** in a pivot's field list offers **Add to Rows in bands…**.

### Changed

- The *Highest* and *Lowest* lines of a scheduled email say by which value: *Highest Region by 25th percentile of Net sales: West*, with the other values beside it as that region's own. A chart's description for screen readers names its value too.
- When a restricted column holds a sheet back, the email and the file's Provenance sheet name the sheet that was left out.
- A schedule's card names the restricted column itself, and every sheet that lost it.
- A schedule whose name nobody typed is renamed with **Use this pivot** when it sends something else, and says so first. A name you typed stays.
- The first sheet of a scheduled pack takes the saved view's name, as later sheets do.
- Leaving a sheet out of a schedule now says it is out *until the restriction is lifted and you put it back*, as lifting alone sends nothing again.

### Fixed

- On a small table that updates by itself, the Count of Rows a new pivot starts with gives way to the first value you tick, with **Keep the count** to have it back. A count you chose, or pressed Update to see, stays.
- The messages after lifting a restriction and after **Put it back** name only the columns each schedule really sent.
- Restricting a column writes one *Schedule changed* event for each sheet it changes, not a second one saying that nothing changed.
- On a hosted server the File menu no longer offers **Open log folder**.
