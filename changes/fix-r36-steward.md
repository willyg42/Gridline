### Fixed

- A pivot by month, quarter or year compared with a monthly table (targets) left out the target of a month that a date filter starts or ends inside, but kept that month's sales, so attainment was overstated. The month's Sum or Count is now shared by the days the filter covers, as a pivot by week or day already does: in the rows, subtotals, column totals, grand total, shares, files and emails. The line above the pivot, the email and the file's record name the months. An average or a distinct count, which cannot be shared, is blank there.
- A pivot by week compared with a monthly table takes only the days a date filter covers of the week the filter starts or ends inside.
