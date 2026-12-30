### Added

- A CSV or TSV of a pivot with partial periods has a last column, **Partial period**, so the file says which months are not whole. Labels and numbers are unchanged.
- Exported files and scheduled emails say which hidden columns were left out. Restricted columns' values are never named.
- On your own computer, the reason given for **Restrict for everyone** is shown beside the rule.
- **SQL** on a blank sheet of formulas lists what they read, with each query ID.

### Changed

- Where a formula reads *hidden* because the pivot hides small groups, its note says that a reference to a pivot cell shows what the pivot shows.

### Fixed

- A pivot value of a partial month keeps a partial mark when pasted, and so does a marked total pasted as values.
- The line under a blank sheet's name saying what its formulas read is no longer cut off.
