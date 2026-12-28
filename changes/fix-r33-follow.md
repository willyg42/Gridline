### Changed

- On a blank sheet, typing or pasting an amount such as $1,200 or a percentage such as 10% keeps it shown that way. A cell or column with a number format of its own keeps that format.
- A finished pivot keeps the filters it was built with. Filtering its data sheet no longer changes it or marks it out of date, and Update and a reload keep its figures. A line above it says when the data sheet is filtered differently, and **Use Worksheet 1's filters** takes those filters in one step that Ctrl+Z takes back. A new pivot still starts with the data sheet's filters. Pivots in workbooks you already have keep their figures.
- The date filters Last week, Last month, Last quarter and Last year are now called **Last calendar week**, month, quarter and year, so they are not taken for a pivot's latest whole month. What they mean is unchanged.
- After you save a schedule its form folds away, and **Schedule another view…** or **Schedule another pivot…** opens it again.
- Help › Words used here explains key pair, programmatic access token, MFA passcode, single sign-on, STARTTLS, last calendar month and latest whole month.
- The connection form says what happens to your demo sheets when you connect: they are kept, and **Use demo data** brings them back.

### Fixed

- A number or date that does not fit its column shows as ##### instead of cut short, on sheets, in pivots and in print; its tooltip and the formula bar have the whole value. On a blank sheet the column widens for it, unless you have set its width.
- After **Add Aug 2026**, or another offer to widen a date filter, the bar above the pivot no longer goes on advising it.
- Ctrl+Z on a sheet with nothing to undo says which sheet the last change was on, and **Undo it** goes there and undoes it.
- Messages at the bottom right stay inside the grid's frame.
