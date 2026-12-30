### Fixed

- On a hosted server that runs each person's queries as themselves, the browser
  keeps each person's workbook, typed cells, recent tables and settings apart.
  Whoever signed in next on the same browser used to see the last person's open
  workbook, and coming back left it no longer saving to the server. A workbook
  an earlier version kept in the browser is opened only when the person says it
  is theirs.
- When somebody else has signed in in another tab, a page left open says so
  instead of saying its workbook is no longer on the server.
