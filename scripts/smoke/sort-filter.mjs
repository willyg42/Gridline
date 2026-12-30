// Smoke test: sorting, filters and filter groups, and value suggestions.
// Run on its own with: node scripts/smoke/sort-filter.mjs
import { agreeToPivots, assert, billReads, fresh, helpers, runFeature, step } from "./harness.mjs";

export const name = "sort-filter";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("sorts by a column in both directions", async () => {
		const firstThree = "[money(cellText(0, 4)), money(cellText(1, 4)), money(cellText(2, 4))]";
		// The demo rows are generated in an order where net sales rise more steeply
		// than the sort order would, so the first click must visibly change them.
		const unsorted = await page.eval(firstThree);
		await page.eval("sortColumn('Net sales')");
		await page.until(`(() => { const v = ${firstThree}; return v[0] <= v[1] && v[1] <= v[2] && v[1] !== ${unsorted[1]}; })()`, "ascending order");
		const ascending = await page.eval(firstThree);
		await page.eval("sortColumn('Net sales')");
		await page.until(`(() => { const v = ${firstThree}; return v[0] >= v[1] && v[1] >= v[2] && v[0] > ${ascending[2]}; })()`, "descending order");
		// The sort shows as a chip: clicking it reverses the sort, and its × removes it.
		const sortChip = "document.querySelector('#filterChips .sort-chip')";
		await page.until(`!$('filterChips').hidden && ${sortChip}?.textContent.includes('Net sales ↓')`, "a chip for the descending sort");
		await page.eval(`${sortChip}.querySelector('.filter-edit').click(); true`);
		await page.until(`${sortChip}?.textContent.includes('Net sales ↑') && (() => { const v = ${firstThree}; return v[0] <= v[1] && v[1] <= v[2]; })()`, "the chip to reverse the sort");
		// Removing it returns the default order, so later steps see predictable rows.
		await page.eval(`${sortChip}.querySelector('button[title="Remove from the sort"]').click(); true`);
		await page.until("!document.querySelector('#filterChips .sort-chip') && $('filterChips').hidden && cellText(0, 0) === 'ORD-0000000001' && cellText(1, 0) === 'ORD-0000000002'", "the default order to return");
	});

	await step("pressing a heading selects its column; the column's panel sorts it, named for its type", async () => {
		const heading = (key) => `document.querySelector('#gridHead th[data-column-key="${key}"]')`;
		const press = (key, shift = false) => page.eval(`(() => { const label = ${heading(key)}.querySelector('.column-label'); for (const type of ['mousedown', 'mouseup', 'click']) label.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, shiftKey: ${shift} })); return true; })()`);
		await press("region");
		await page.until(`${heading("region")}.classList.contains('header-selected') && /Loaded rows only/.test($('selectionSummary').textContent)`, "the Region column selected");
		await press("net_sales", true);
		await page.until("['region', 'restaurant', 'net_sales'].every((key) => document.querySelector('#gridHead th[data-column-key=\"' + key + '\"]').classList.contains('header-selected'))", "Shift to extend across three columns");
		assert(await page.eval("$('filterChips').hidden && !/[\u2191\u2193]/.test($('gridHead').textContent)"), "pressing a heading does not sort");
		// The panel's buttons name the directions for the column's type.
		await page.eval(`${heading("net_sales")}.querySelector('.column-filter-button').click(); true`);
		await page.until("!$('filterPanel').hidden && $('sortAscendingButton').textContent === 'Smallest to largest' && $('sortDescendingButton').textContent === 'Largest to smallest'", "number wording");
		// An amount's filter starts on Greater than with a value box, not a list of amounts to tick.
		const start = await page.eval("({ operator: $('filterOperator').value, value: !$('filterValue').hidden, type: $('filterValue').type })");
		assert(start.operator === "greater_than" && start.value, `a Net sales filter starts on Greater than: ${JSON.stringify(start)}`);
		await page.eval("$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); true");
		await page.until("$('sortAscendingButton').textContent === 'A to Z'", "text wording when the panel's column changes");
		await page.eval("$('sortDescendingButton').click(); true");
		await page.until("cellText(0, 2) === 'West' && $('sortDescendingButton').getAttribute('aria-pressed') === 'true' && $('sortAscendingButton').getAttribute('aria-pressed') === 'false'", "Z to A, shown as pressed");
		await page.eval("$('closeFilterButton').click(); document.querySelector('#filterChips .sort-chip button[title=\"Remove from the sort\"]').click(); true");
		await page.until("$('filterChips').hidden && cellText(0, 0) === 'ORD-0000000001'", "the default order to return");
	});

	await step("filters by region and clears the filter", async () => {
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Central'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); return true;
		})()`);
		await page.until("$('filterChips').textContent.includes('Central') && dataRows().length > 3 && dataRows().every((tr) => tr.querySelector('td[data-column-key=region]').textContent === 'Central')", "only Central rows");
		// With A1 active and the grid scrolled right, clearing the filter
		// leaves A1 active and brings column A back into view.
		await page.eval("smokePick(0, 0); $('gridWrap').scrollLeft = 400; true");
		await page.eval("$('clearAllFiltersButton').click(); true");
		await page.until("$('cellReference').value === 'A1' && $('gridWrap').scrollLeft === 0", "A1 in view after the filter is cleared");
		await page.until("$('filterChips').textContent.trim() === '' && new Set([...document.querySelectorAll('#gridBody td[data-column-key=region]')].map((td) => td.textContent)).size > 1", "all regions to return");
		await page.eval("$('closeFilterButton').click(); true");
	});

	await step("a filter that matches nothing says so, lists itself, and clears in one click", async () => {
		await page.eval(`(async () => {
			$('filterButton').click(); await wait(200);
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(200);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Atlantis'; fire($('filterValue'), 'input');
			$('applyFilterButton').click(); return true;
		})()`);
		await page.until("!$('noRows').hidden", "the no-rows explanation");
		const view = await page.eval("({ title: $('noRowsTitle').textContent, items: [...$('noRowsItems').children].map((chip) => chip.textContent), clear: !$('noRowsClear').hidden })");
		assert(view.title === "No rows match" && view.items.length === 1 && view.items[0].includes("Atlantis") && view.clear, `it names the filter: ${JSON.stringify(view)}`);
		await page.eval("$('noRowsClear').click(); true");
		await page.until("$('noRows').hidden && $('filterChips').textContent.trim() === '' && dataRows().length > 3", "the rows to return");
		await page.eval("$('closeFilterButton').click(); true");
	});

	await step("ticks years and months of a date column", async () => {
		const rows = "[...document.querySelectorAll('#filterPickList label')]";
		const tick = (name) => page.eval(`${rows}.find((row) => row.querySelector('span').textContent === ${JSON.stringify(name)}).querySelector('input').click(); true`);
		const open = () => page.eval("document.querySelector('#gridHead th[data-column-key=\"business_date\"] .column-filter-button').click(); true");
		await open();
		await page.until(`$('filterOperator').value === 'months' && ${rows}.length === 15 && $('filterValueLabel').hidden`, "13 months under 2 years");
		assert(await page.eval(`${rows}[0].textContent.startsWith('2026') && ${rows}[1].textContent.startsWith('Oct 2026')`), "the latest first");
		await tick("Aug 2026");
		await tick("Sep 2026");
		assert(await page.eval(`${rows}[0].querySelector('input').indeterminate`), "2026 is half ticked");
		await page.eval("$('filterForm').requestSubmit(); true");
		await page.until("/Business date Between 2026-08-01 and 2026-09-30/.test($('filterChips').textContent) && document.querySelectorAll('#filterChips .filter-chip').length === 1", "one condition for two months in a row", 20000);
		await open();
		await page.until(`${rows}.filter((row) => row.querySelector('input').checked).map((row) => row.querySelector('span').textContent).join() === 'Sep 2026,Aug 2026' && $('applyFilterButton').textContent === 'Update filter'`, "the months ticked before");
		await tick("Aug 2026");
		await tick("May 2026");
		await page.eval("$('filterForm').requestSubmit(); true");
		await page.until("document.querySelectorAll('#filterChips .filter-chip').length === 2 && /Any of/.test($('filterChips').textContent)", "either of two months", 20000);
		await page.eval("$('filterChips').querySelector('.filter-group-clear').click(); true");
		await page.until("$('filterChips').hidden && cellText(0, 0) === 'ORD-0000000001'", "every row again", 20000);
	});

	await step("offers operators and inputs that fit each column type", async () => {
		const describe = (column, operator = "equals") => page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(100); }
			$('filterColumn').value = ${JSON.stringify(column)}; fire($('filterColumn'), 'change'); await wait(50);
			$('filterOperator').value = ${JSON.stringify(operator)}; fire($('filterOperator'), 'change'); await wait(50);
			return {
				operators: [...$('filterOperator').options].map((option) => option.value),
				labels: [...$('filterOperator').options].map((option) => option.textContent),
				type: $('filterValue').type, toType: $('filterValueTo').type,
				valueHidden: $('filterValueLabel').hidden, toHidden: $('filterValueToLabel').hidden,
				valueLabel: $('filterValueLabel').firstChild.textContent, hint: $('filterHint').textContent,
				valueRequired: $('filterValue').required, toRequired: $('filterValueTo').required,
			};
		})()`);
		const text = await describe("region");
		for (const operator of ["equals", "contains", "starts_with", "in_list", "is_blank", "is_not_blank"]) assert(text.operators.includes(operator), `text columns should offer ${operator}: ${text.operators}`);
		assert(text.type === "text" && text.toHidden, "a text column uses a text input and no second value");
		const list = await describe("region", "in_list");
		assert(list.type === "search" && /Tick/.test(list.hint) && !list.valueRequired, `a list condition asks for ticks, with a search box: ${list.type} ${list.hint}`);
		const money = await describe("net_sales");
		for (const operator of ["greater_than", "less_than_or_equal", "between", "not_between", "is_blank"]) assert(money.operators.includes(operator), `currency columns should offer ${operator}: ${money.operators}`);
		assert(!money.operators.includes("contains") && money.type === "text", "a currency column takes typed amounts (1,250 or $5) and no text operators");
		const between = await describe("net_sales", "between");
		assert(!between.toHidden && between.toRequired && between.toType === "text", "between shows a required second amount input");
		const blank = await describe("net_sales", "is_blank");
		assert(blank.valueHidden && !blank.valueRequired && blank.toHidden, "is_blank asks for no value");
		const percent = await describe("labor_pct");
		assert(/20\.5%/.test(percent.hint), `a percent column says a percentage can be typed: ${percent.hint}`);
		const date = await describe("business_date");
		for (const operator of ["equals", "after", "between", "today", "this_week", "last_n_days"]) assert(date.operators.includes(operator), `date columns should offer ${operator}: ${date.operators}`);
		assert(date.type === "date" && date.labels[date.operators.indexOf("equals")] === "On", `a date column says On rather than Equals: ${date.labels}`);
		const days = await describe("business_date", "last_n_days");
		assert(days.type === "number" && days.valueLabel === "Days", `last N days takes a number of days: ${days.type} ${days.valueLabel}`);
		const today = await describe("business_date", "today");
		assert(today.valueHidden, "today asks for no value");
		// A column change keeps the chosen condition when the new column also offers it.
		await page.eval(`(async () => { $('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); $('filterOperator').value = 'contains'; fire($('filterOperator'), 'change'); $('filterColumn').value = 'status'; fire($('filterColumn'), 'change'); await wait(50); return true; })()`);
		assert(await page.eval("$('filterOperator').value") === "contains", "the condition should carry over to a column that offers it");
		await page.eval("$('closeFilterButton').click(); true");
	});

	await step("combines conditions in any/all groups, edits and removes chips", async () => {
		const submit = (column, operator, value, { group = "", logic = "", valueTo = "" } = {}) => page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(150); }
			$('filterColumn').value = ${JSON.stringify(column)}; fire($('filterColumn'), 'change'); await wait(80);
			$('filterOperator').value = ${JSON.stringify(operator)}; fire($('filterOperator'), 'change'); await wait(50);
			$('filterValue').value = ${JSON.stringify(value)}; $('filterValueTo').value = ${JSON.stringify(valueTo)};
			${group ? `$('filterGroup').value = ${JSON.stringify(group)}; fire($('filterGroup'), 'change');` : ""}
			${logic ? `$('filterGroupLogic').value = ${JSON.stringify(logic)};` : ""}
			$('filterForm').requestSubmit(); return true;
		})()`);
		const regionsOnScreen = "[...new Set([...document.querySelectorAll('#gridBody td[data-column-key=region]')].map((td) => td.textContent).filter(Boolean))].sort()";
		const regions = await page.eval(regionsOnScreen);
		assert(regions.length >= 3, `the demo data should show at least three regions: ${regions}`);
		const [first, second, third] = regions;
		// The group controls stay out of the way until there is a condition to combine with.
		assert(await page.eval("$('filterChips').hidden && $('filterGroupControls').hidden"), "no group controls before the first condition");
		// Group 1 matches any of two regions.
		await submit("region", "equals", first, { logic: "or" });
		await page.until(`!$('filterChips').textContent.includes('Group') && dataRows().length > 3 && ${regionsOnScreen}.join() === ${JSON.stringify(first)}`, "the first region only");
		assert(await page.eval("(async () => { $('filterButton').click(); await wait(150); const shown = !$('filterGroupControls').hidden; $('closeFilterButton').click(); return shown; })()"), "the group controls appear once a condition exists");
		await submit("region", "equals", second, { logic: "or" });
		await page.until(`${regionsOnScreen}.join() === ${JSON.stringify([first, second].join())} && document.querySelectorAll('#filterChips .filter-chip').length === 2`, "rows from either region");
		// A second group is combined with the first by AND.
		await submit("region", "not_equals", second, { group: "__new__", logic: "and" });
		await page.until(`document.querySelectorAll('#filterChips .filter-group-chip').length === 2 && /Group 1 · Any of/.test($('filterChips').textContent) && /Group 2(?! ·)/.test($('filterChips').textContent) && ${regionsOnScreen}.join() === ${JSON.stringify(first)}`, "the groups to be combined with AND");
		assert((await page.eval("$('filterChips').textContent")).includes("Does not equal"), "chips use the operator's label");
		// Editing a chip reopens the panel on that condition and updates it in place.
		await page.eval("document.querySelectorAll('#filterChips .filter-edit')[1].click(); true");
		await page.until("!$('filterPanel').hidden && $('applyFilterButton').textContent === 'Update filter' && !$('cancelFilterEditButton').hidden", "the panel to open for editing");
		const editing = await page.eval("({ column: $('filterColumn').value, operator: $('filterOperator').value, value: $('filterValue').value, group: $('filterGroup').value })");
		assert(editing.column === "region" && editing.operator === "equals" && editing.value === second && editing.group === "group-1", `editing shows the chip's condition: ${JSON.stringify(editing)}`);
		await page.eval(`$('filterValue').value = ${JSON.stringify(third)}; $('filterForm').requestSubmit(); true`);
		await page.until(`document.querySelectorAll('#filterChips .filter-edit')[1].textContent.endsWith(${JSON.stringify(third)}) && document.querySelectorAll('#filterChips .filter-chip').length === 3 && !$('filterChips').textContent.includes('undefined')`, "the edited condition");
		await page.until(`${regionsOnScreen}.join() === ${JSON.stringify([first, third].join())}`, "rows to follow the edited condition");
		// After a submit the form is empty again.
		await page.eval("$('filterButton').click(); true");
		await page.until("!$('filterPanel').hidden && $('filterValue').value === '' && $('cancelFilterEditButton').hidden && $('applyFilterButton').textContent === 'Apply filter'", "the add panel to open empty");
		await page.eval("$('closeFilterButton').click(); true");
		// Cancel closes the panel without changing anything.
		await page.eval("document.querySelectorAll('#filterChips .filter-edit')[0].click(); true");
		await page.until("$('applyFilterButton').textContent === 'Update filter'", "the editor to open");
		await page.eval("$('cancelFilterEditButton').click(); true");
		await page.until("$('filterPanel').hidden && document.querySelectorAll('#filterChips .filter-chip').length === 3", "cancel to leave the filters alone");
		// Editing a condition that is not "equals" preselects its own condition.
		await page.eval("document.querySelectorAll('#filterChips .filter-edit')[2].click(); true");
		await page.until("$('applyFilterButton').textContent === 'Update filter'", "the second group's editor to open");
		assert(await page.eval("$('filterOperator').value") === "not_equals", "editing preselects the chip's own condition");
		await page.eval("$('cancelFilterEditButton').click(); true");
		// Removing one condition, then clearing a whole group.
		await page.eval("document.querySelectorAll('#filterChips .filter-chip button[title=\"Remove filter\"]')[1].click(); true");
		await page.until(`document.querySelectorAll('#filterChips .filter-chip').length === 2 && ${regionsOnScreen}.join() === ${JSON.stringify(first)}`, "the removed condition to stop applying");
		await page.eval("document.querySelectorAll('#filterChips .filter-group-chip')[1].querySelector('button:not(.filter-edit)').click(); true");
		await page.until(`document.querySelectorAll('#filterChips .filter-group-chip').length === 1 && document.querySelectorAll('#filterChips .filter-chip').length === 1`, "group 2 to be cleared");
		// Range conditions show both ends in the chip.
		await submit("net_sales", "between", "100", { group: "group-1", valueTo: "200" });
		await page.until("$('filterChips').textContent.includes('Net sales Between $100 and $200')", "a range chip");
		await page.eval("$('clearAllFiltersButton').click(); true");
		await page.until("$('filterChips').textContent.trim() === '' && $('filterChips').hidden && dataRows().length > 5", "all filters to clear");
	});

	await step("filters by ticking values from a column's list", async () => {
		await page.eval("document.querySelector('#gridHead th[data-column-key=region] .column-filter-button').click(); true");
		await page.until("$('filterOperator').value === 'in_list' && document.querySelectorAll('#filterPickList input').length > 2", "the region values");
		await page.eval(`(async () => {
			const box = (name) => [...document.querySelectorAll('#filterPickList label')].find((row) => row.querySelector('span').textContent === name).querySelector('input');
			box('Central').click(); box('West').click(); $('applyFilterButton').click(); return true;
		})()`);
		await page.until("$('filterChips').textContent.includes('Central, West') && dataRows().length > 3 && dataRows().every((tr) => ['Central', 'West'].includes(tr.querySelector('td[data-column-key=region]').textContent))", "only the ticked regions");
		// The column's button shows the ticks again.
		await page.eval("document.querySelector('#gridHead th[data-column-key=region] .column-filter-button').click(); true");
		await page.until("$('applyFilterButton').textContent === 'Update filter' && document.querySelectorAll('#filterPickList input:checked').length === 2", "the ticked values");
		await page.eval("$('clearAllFiltersButton').click(); true");
		await page.until("$('filterChips').textContent.trim() === '' && dataRows().length > 5", "the filter to clear");
	});

	await step("a text column's menu sorts and filters with no question; only its list of values asks", async () => {
		await billReads(page);
		await page.eval("(async () => { const { state } = await import('/app/state.js'); state.scanApproved?.clear(); sessionStorage.removeItem('gridline:scan-approved'); (await import('/app/value-list-cache.js')).valueListCache.clear(); return true; })()");
		const open = "document.querySelector('#gridHead th[data-column-key=region] .column-filter-button').click(); true";
		try {
			await page.eval(open);
			await page.until("!$('filterPanel').hidden && !$('filterListValuesButton').hidden", "the menu, with List values");
			assert(await page.eval("!$('scanDialog').open && /^Sorting can read about 1\\.2 billion rows/.test($('filterSortNote').textContent)"), "nothing is asked, and the sort says what it reads");
			await page.eval("$('sortDescendingButton').click(); true");
			await page.until("cellText(0, 2) === 'West' && !$('scanDialog').open", "sorted without a question", 20000);
			await page.eval(open);
			await page.until("!$('filterPanel').hidden && !$('filterListValuesButton').hidden", "the menu again");
			await page.eval("$('filterListValuesButton').click(); true");
			await page.until("$('scanDialog').open", "the question for the list");
			await page.eval("$('scanDialog').querySelector('button[value=cancel]').click(); true");
			await page.until("!$('scanDialog').open", "the question closed");
			await page.eval("$('filterValue').value = 'We'; fire($('filterValue'), 'input'); true");
			await page.eval("wait(400)");
			assert(await page.eval("!$('scanDialog').open && !$('filterPanel').hidden && !$('filterListValuesButton').hidden"), "Cancel leaves the menu open, and typing does not ask again");
			await page.eval("$('filterValue').value = ''; $('filterListValuesButton').click(); true");
			await page.until("$('scanDialog').open", "asked again when the list is wanted");
			await page.eval("$('scanDialogConfirm').click(); true");
			await page.until("document.querySelectorAll('#filterPickList input').length === 6 && $('filterListValuesButton').hidden", "the values listed", 20000);
		} finally {
			await agreeToPivots(page);
			await page.eval("$('scanDialog').open && $('scanDialog').close(); $('filterPanel').hidden || $('closeFilterButton').click(); true");
			await page.eval("(async () => { const { state } = await import('/app/state.js'); const { actions } = await import('/app/actions.js'); state.sort = ''; state.direction = 'asc'; await actions.resetPaging('Clearing the sort…'); return true; })()");
			await page.until("cellText(0, 0) === 'ORD-0000000001'", "the default order back", 20000);
		}
	});

	await step("says where the data ends under a date filter past it, and offers a period that has data", async () => {
		await page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(200); }
			$('filterColumn').value = 'business_date'; fire($('filterColumn'), 'change'); await wait(100);
			$('filterOperator').value = 'today'; fire($('filterOperator'), 'change'); await wait(100); return true;
		})()`);
		await page.until("$('filterValueStatus').textContent === ''", "no hint about typing a value for a condition with none");
		await billReads(page);
		await page.eval("$('applyFilterButton').click(); true");
		await page.until("!$('noRows').hidden && $('noRowsPeriods').textContent !== ''", "the empty grid", 20000);
		if (await page.eval("/Find where the data ends/.test($('noRowsPeriods').textContent)")) {
			await page.eval("$('noRowsPeriods').querySelector('button').click(); true");
			await page.until("$('scanDialog').open", "the question before reading a very large table");
			await page.eval("$('scanDialogConfirm').click(); true");
		}
		await page.until("/The data ends Oct 27, 2026\\./.test($('noRowsDetail').textContent) && $('noRowsPeriods').querySelector('button')", "where the data ends, and an offer", 20000);
		await page.eval("$('noRowsPeriods').querySelector('button').click(); true");
		await page.until("$('noRows').hidden && dataRows().length > 5 && cellText(0, 1) === '2026-10-27'", "the latest day with data", 20000);
		await page.eval("$('clearAllFiltersButton').click(); $('filterPanel').hidden || $('closeFilterButton').click(); true");
		await page.until("$('filterChips').textContent.trim() === '' && cellText(0, 0) === 'ORD-0000000001'", "the filter to clear", 20000);
	});

	await step("offers a formula typed beside the table as a calculated column", async () => {
		await page.eval(`(async () => { const grid = $('gridWrap'); const add = document.querySelector('#gridBody td.calculated-add-cell'); add.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: grid.getBoundingClientRect().left + 5, clientY: grid.getBoundingClientRect().top + 5 })); for (const key of '=[Net sales]*2') pressKey(key); return true; })()`);
		await page.until("/Add column with =\\[Net sales\\]\\*2/.test($('toast').textContent)", "the offer");
		await page.eval("pressKey('Enter'); true");
		await page.until("$('calculatedColumnDialog').open && $('calculatedColumnFormula').value === '=[Net sales]*2'", "the panel with the formula typed");
		await page.eval("$('calculatedColumnDialog').close(); true");
	});

	await step("suggests values from the full dataset as you type", async () => {
		await page.eval(`(async () => {
			if ($('filterPanel').hidden) { $('filterButton').click(); await wait(100); }
			$('filterColumn').value = 'region'; fire($('filterColumn'), 'change'); await wait(50);
			$('filterOperator').value = 'equals'; fire($('filterOperator'), 'change');
			$('filterValue').value = 'Cen'; fire($('filterValue'), 'input'); return true;
		})()`);
		await page.until("[...$('filterValueSuggestions').options].some((option) => option.value === 'Central') && /^\\d[\\d,]* values?\\b/.test($('filterValueStatus').textContent)", "value suggestions for the typed prefix");
		const suggestion = await page.eval("[...$('filterValueSuggestions').options].find((option) => option.value === 'Central').label");
		assert(/^[\d,]+ rows$/.test(suggestion), `each suggestion shows how many rows it covers: ${suggestion}`);
		// Suggestions follow the typed text.
		await page.eval("(async () => { $('filterValue').value = 'zzzzqq'; fire($('filterValue'), 'input'); return true; })()");
		await page.until("$('filterValueSuggestions').options.length === 0 && /^0 values/.test($('filterValueStatus').textContent)", "no suggestions for text that matches nothing");
		// A condition that needs no value loads no suggestions and leaves the old ones alone.
		await page.eval(`(async () => { $('filterOperator').value = 'is_blank'; fire($('filterOperator'), 'change'); await wait(400); return true; })()`);
		await page.eval("$('closeFilterButton').click(); true");
	});

	await step("query history lists this session's views and returns to an earlier one", async () => {
		const all = "[...$('runHistoryList').children].map((item) => item.innerText.replace(/\\n/g, ' | '))";
		// The views, apart from the questions asked between them.
		const entries = `${all}.filter((text) => /On screen|Return to this/.test(text))`;
		await page.eval("sortColumn('Net sales')");
		await page.until("document.querySelector('#filterChips .sort-chip')?.textContent.includes('Net sales')", "the sort");
		await page.eval("$('runHistoryButton').click(); true");
		await page.until(`$('runHistoryDialog').open && ${entries}.length >= 2`, "the history panel");
		const [latest, earlier] = await page.eval(entries);
		assert(/^Sorted by Net sales \| .*ms.* \| On screen/.test(latest), `the latest view, on screen: ${latest}`);
		assert(/^All rows \| .*1,248,395,172 rows.* \| Return to this/.test(earlier), `the default view, counted, to return to: ${earlier}`);
		// The count of the whole table is listed too, saying where it came from:
		// the demo's is its metadata, with no query and so no credits.
		const questions = await page.eval(`${all}.filter((text) => !/On screen|Return to this/.test(text))`);
		assert(questions.some((text) => /^Count of all rows \| .*from table metadata, no query/.test(text) && !/credits/.test(text)), `the row count, from metadata: ${questions.join(" / ")}`);
		await page.eval("[...$('runHistoryList').children].find((item) => item.querySelector('.run-history-return'))?.querySelector('.run-history-return').click(); true");
		await page.until(`!document.querySelector('#filterChips .sort-chip') && cellText(0, 0) === 'ORD-0000000001' && /^All rows .*On screen/.test(${entries}[0])`, "the default order back, on top of the list");
		// All worksheets lists the workbook's runs together, each under its worksheet's
		// name, with those kept from earlier visits (the features run before this one).
		const sheetCount = await page.eval("$('runHistoryList').children.length");
		await page.eval("(() => { const all = document.querySelector('input[name=runHistoryScope][value=workbook]'); all.checked = true; fire(all, 'change'); return true; })()");
		await page.until(`$('runHistoryList').children.length >= ${sheetCount} && [...$('runHistoryList').children].every((item) => item.querySelector('.run-history-sheet')?.textContent) && $('runHistoryList').children[0].querySelector('.run-history-sheet').textContent === document.querySelector('#sheetTabs .sheet-tab.active').textContent && /On screen/.test(${entries}[0])`, "every run under its worksheet's name, the view on screen still marked");
		await page.eval("(() => { const one = document.querySelector('input[name=runHistoryScope][value=sheet]'); one.checked = true; fire(one, 'change'); return true; })()");
		await page.until("!document.querySelector('#runHistoryList .run-history-sheet')", "this worksheet's runs again, without the names");
		await page.eval("$('runHistoryClose').click(); true");
		await page.until("!$('runHistoryDialog').open", "the panel to close");
		// The Pivot panel gives way to the history and comes back when it closes.
		await page.eval("(async () => { (await import('/app/pivot-panel.js')).openPivotSettings(); return true; })()");
		await page.until("!$('pivotPanel').hidden", "the Pivot panel");
		await page.eval("$('runHistoryButton').click(); true");
		await page.until("$('runHistoryDialog').open && $('pivotPanel').hidden", "the history in its place");
		await page.eval("$('runHistoryClose').click(); true");
		await page.until("!$('runHistoryDialog').open && !$('pivotPanel').hidden", "the Pivot panel back");
		await page.eval("$('closePivotButton').click(); true");
	});

	await step("find goes past the loaded rows to a match anywhere in the table, both ways", async () => {
		const enter = (shift = false) => page.eval(`$('findInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: ${shift}, bubbles: true })); true`);
		const type = (text) => page.eval(`$('findInput').value = ${JSON.stringify(text)}; fire($('findInput'), 'input'); true`);
		await page.eval("smokePick(0, 0); $('gridWrap').focus(); true");
		await page.press("f", { ctrl: true });
		await page.until("!$('findBar').hidden && document.activeElement === $('findInput')", "the find bar");
		await type("ORD-0000005000");
		await page.until("$('findStatus').textContent === 'None in the loaded rows. Enter searches the whole table'", "a note that Enter searches further");
		await enter();
		await page.until("$('cellReference').value === 'A5000' && $('findStatus').textContent === 'Row 5,000'", "the match 5,000 rows down", 20000);
		await type("ORD-0000000007");
		await enter(true);
		await page.until("$('cellReference').value === 'A7' && $('findStatus').textContent === 'Row 7'", "an earlier match, going up", 20000);
		await page.eval("$('findInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
		await page.until("$('findBar').hidden", "the bar to close");
	});

	await step("saves the sort and search as a named view, switches back to it, and keeps it", async () => {
		const search = (text) => page.eval(`$('searchInput').value = ${JSON.stringify(text)}; fire($('searchInput'), 'input'); true`);
		const openMenu = () => page.eval("$('viewsMenu').open = true; true");
		await search("Southeast");
		await page.eval("sortColumn('Net sales')");
		await page.until("dataRows().length > 3 && dataRows().every((tr) => tr.textContent.includes('Southeast')) && document.querySelector('#filterChips .sort-chip')?.textContent.includes('Net sales')", "Southeast sorted by net sales");
		await openMenu();
		await page.until("!$('savedViewsEmpty').hidden", "the empty list");
		await page.eval("$('saveViewButton').click(); true");
		await page.until("$('savedViewDialog').open && $('savedViewName').value === 'View 1'", "the name dialog");
		await page.eval("$('savedViewName').value = 'Southeast DM'; $('savedViewForm').requestSubmit(); true");
		await page.until("!$('savedViewDialog').open && $('viewsMenuLabel').textContent === 'Southeast DM'", "the view named on its button");
		// A second view of every row, and a name already used is refused.
		await search("");
		await page.until("$('viewsMenuLabel').textContent === 'Views' && dataRows().length > 3 && !dataRows().every((tr) => tr.textContent.includes('Southeast'))", "every region again, and the button back to Views");
		await page.eval("sortColumn('Net sales')");
		await page.until("document.querySelector('#filterChips .sort-chip')?.textContent.includes('Net sales') && $('viewsMenuLabel').textContent === 'Views'", "sorted the other way");
		await openMenu();
		await page.eval("$('saveViewButton').click(); $('savedViewName').value = 'southeast dm'; $('savedViewForm').requestSubmit(); true");
		await page.until("$('savedViewDialog').open && /already a view/.test($('savedViewHint').textContent)", "a name already used refused");
		await page.eval("$('savedViewName').value = 'Everything'; $('savedViewForm').requestSubmit(); true");
		await page.until("$('viewsMenuLabel').textContent === 'Everything'", "the second view");
		// Choosing the first shows its rows; Ctrl+Z goes back.
		await openMenu();
		const listed = await page.eval("[...$('savedViewsList').querySelectorAll('.saved-view-item')].map((item) => [item.querySelector('.saved-view-name').textContent, item.querySelector('small').textContent, item.getAttribute('aria-checked')])");
		assert(listed.length === 2 && listed[0][0] === "Southeast DM" && /search “Southeast”/.test(listed[0][1]) && /sorted by Net sales/.test(listed[0][1]) && listed[1][2] === "true", `both views listed, the one on screen ticked: ${JSON.stringify(listed)}`);
		await page.eval("$('savedViewsList').querySelector('.saved-view-item').click(); true");
		await page.until("$('searchInput').value === 'Southeast' && $('viewsMenuLabel').textContent === 'Southeast DM' && dataRows().length > 3 && dataRows().every((tr) => tr.textContent.includes('Southeast'))", "the Southeast view's rows");
		await page.eval("$('gridWrap').focus(); $('gridWrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); true");
		await page.until("$('searchInput').value === '' && $('viewsMenuLabel').textContent === 'Everything'", "Ctrl+Z back to the rows before");
		// Kept with the workbook.
		await page.eval("(async () => { await (await import('/app/workbook-persistence.js')).workbookWritten(); return true; })()");
		await page.reload();
		await page.eval(helpers);
		await page.until("dataRows().length > 3 && $('viewsMenuLabel').textContent === 'Everything'", "the views after a reload");
		// hr (round 33): a schedule of one view was called changed as soon as another showed.
		await openMenu();
		await page.eval("$('savedViewsList').querySelector('.saved-view-item').click(); true");
		await page.until("$('viewsMenuLabel').textContent === 'Southeast DM' && dataRows().length > 3", "the view to schedule");
		await page.eval("fileMenu('#scheduledExportsButton'); true");
		await page.until("$('scheduledExportsDialog').open && !$('scheduleAdd').disabled", "the schedules");
		await page.eval("$('scheduleName').value = 'DM daily'; $('scheduleAdd').click(); true");
		await page.until("/Made from the view Southeast DM/.test($('scheduledExportsList').textContent)", "the card naming its view");
		await page.eval("$('scheduledExportsClose').click(); true");
		await openMenu();
		await page.eval("$('savedViewsList').querySelectorAll('.saved-view-item')[1].click(); true");
		await page.until("$('viewsMenuLabel').textContent === 'Everything' && $('searchInput').value === ''", "the other view");
		await page.eval("fileMenu('#scheduledExportsButton'); true");
		await page.until("$('scheduledExportsDialog').open && /Made from the view Southeast DM/.test($('scheduledExportsList').textContent)", "the card again");
		assert(await page.eval("!/has changed since/.test($('scheduledExportsList').textContent)"), "showing another view is no change to the schedule");
		await page.eval("[...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === 'Delete').click(); [...$('scheduledExportsList').querySelectorAll('button')].find((b) => b.textContent === 'Delete schedule').click(); true");
		await page.until("$('scheduledExportsList').children.length === 0", "the schedule deleted");
		await page.eval("$('scheduledExportsClose').click(); true");
		// Rename, then delete and undo.
		await openMenu();
		await page.eval("$('savedViewsList').querySelector('.saved-view-item').click(); true");
		await page.until("$('viewsMenuLabel').textContent === 'Southeast DM' && $('searchInput').value === 'Southeast'", "the Southeast view again");
		await openMenu();
		await page.eval("$('renameViewButton').click(); true");
		await page.until("$('savedViewDialog').open && $('savedViewName').value === 'Southeast DM'", "the rename dialog");
		await page.eval("$('savedViewName').value = 'Southeast district'; $('savedViewForm').requestSubmit(); true");
		await page.until("$('viewsMenuLabel').textContent === 'Southeast district'", "the renamed view");
		await openMenu();
		await page.eval("$('deleteViewButton').click(); true");
		await page.until("$('viewsMenuLabel').textContent === 'Views' && /Deleted view Southeast district/.test($('toast').textContent)", "the view deleted");
		await page.eval("$('toast').querySelector('button').click(); true");
		await page.until("$('viewsMenuLabel').textContent === 'Southeast district'", "Undo puts it back");
		// Show all rows clears the sort, filters and search.
		await openMenu();
		await page.eval("$('showAllRowsButton').click(); true");
		await page.until("$('searchInput').value === '' && !document.querySelector('#filterChips .sort-chip') && cellText(0, 0) === 'ORD-0000000001'", "every row in table order");
	});
}

runFeature(import.meta.url, { name, run });
