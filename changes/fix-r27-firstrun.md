### Added

- Date filters have **Last N weeks** and **Last N months** beside Last N days, on a sheet, in a pivot and so in a schedule, worked out again at every run. Weeks and months are whole ones before this one, as Last week and Last month are, and the filter says which dates it covers today.
- A pivot left empty by a relative date (*Last month* on data that ended in October) offers the latest month that has data, in one click.
- The schedule form says when a date filter uses fixed dates, so every run would cover the same ones, and suggests a filter that moves on.
- The chart settings say when data labels do not fit, and what to change.

### Changed

- **Last N days** covers N days ending today, counting today; it used to cover one day more.
- The chart picture in a scheduled email has smooth lettering and is sharp on dense screens. Long names are written whole, over several lines or slanted, instead of cut ("Northea…"); the chart's data labels are drawn when it shows them, and the legend says *(right axis)* as the app does. Schedules made before this version show data labels once updated with **Use this pivot**.
- File › **Scheduled exports and emails…** is the new name of Scheduled exports…, since a schedule can also email its file.
- The Account box of the connection form says where to find the account in a web address such as `app.snowflake.com/myorg/account123`, and the form links to **Help › Words used here**.

### Fixed

- **Update** in the Pivot panel applies a filter that was filled in but not added; one that is not complete says what is missing beside it.
- The pivot filter's **Add** button keeps its size and place whichever condition is chosen.
- Side-by-side bars, such as two months by region or a Top 10 with Other, show their data labels: the bars widen to hold them, or every second label sits a line higher.
- Editing a Last N days filter keeps its number.
- **Add this pivot** and other row buttons in the scheduled exports list look unavailable when they are.
- The Account and User boxes of the connection form line up.
