### Changed

- A scheduled report sheet can now hold list formulas (`UNIQUE`, `SORT`, `SORTBY`, `FILTER`, `TAKE`, `CHOOSECOLS` and spilled references such as `C1#`), `MEDIAN`, `PERCENTILE`, `QUARTILE`, `LARGE` and `SMALL`, a pivot's values and `GETPIVOTDATA`. Each run works them out again over all rows, with column restrictions and small-group hiding applied.
