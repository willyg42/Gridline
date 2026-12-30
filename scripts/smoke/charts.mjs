// Smoke test: pivot charts.
// Run on its own with: node scripts/smoke/charts.mjs
import { assert, fresh, helpers, pivotUi, runFeature, step } from "./harness.mjs";

export const name = "charts";

export async function run(page, baseUrl) {
	await fresh(page, baseUrl);

	await step("builds a pivot and a linked chart", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			[...field('Status').querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Total')", "the pivot");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart dialog");
		await page.eval("$('chartTitle').value = 'Smoke chart'; $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock rect').length >= 6 && $('chartDock').textContent.includes('Central')", "bars labelled by region");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("shows, edits, moves, resizes, drills through, and deletes pivot charts", async () => {
		const cards = "[...document.querySelectorAll('#chartDock .chart-card')]";
		const cardText = (index) => page.eval(`${cards}[${index}].querySelector('.chart-card-body').textContent`);
		// The chart from the earlier step outlived its pivot: it is kept but not drawn.
		assert(await page.eval(`${cards}.length`) === 0, "a chart is hidden while its pivot is not showing");
		assert(!await page.eval("$('chartButton').classList.contains('active')"), "the Chart button is not lit while the charts are not shown");
		assert(/pivot is open/.test(await page.eval("$('chartButton').title")), "the Chart button says when the charts will show");
		// A new chart needs a pivot.
		await page.eval("$('chartButton').click(); true");
		await page.until("[...$('toast').querySelectorAll('button')].some((button) => button.textContent === 'Build a pivot')", "the offer to build a pivot, and no pivot made yet");
		await page.eval("[...$('toast').querySelectorAll('button')].find((button) => button.textContent === 'Build a pivot').click(); true");
		await page.until("/A chart summarises a pivot/.test(document.body.textContent) && !$('chartDialog').open && !$('pivotPanel').hidden", "the reminder to build a pivot first, with the pivot panel opened for it");
		// Build a pivot: rows Region, columns Status, counting rows.
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; ${pivotUi.field("Status", "Column")}; $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#chartDock rect.chart-mark').length === 6", "the existing chart to pick up the pivot");
		const marks = await page.eval("({ rects: document.querySelectorAll('#chartDock rect.chart-mark').length, labels: [...document.querySelectorAll('#chartDock svg text.chart-axis-label')].map((t) => t.textContent), legend: [...document.querySelectorAll('#chartDock .chart-legend b')].map((b) => b.textContent), title: document.querySelector('#chartDock .chart-card-header strong').textContent })");
		assert(marks.title === "Smoke chart" && marks.legend.length === 3 && marks.labels.includes("Central") && marks.labels.includes("West"), `bars per region and status, a legend, and the saved title: ${JSON.stringify(marks)}`);
		// A new chart of six bars starts with data labels on; side by side, labels
		// too wide for their bars are left out rather than run together.
		assert(await page.eval("[...document.querySelectorAll('#chartDock .chart-data-label')].length % 6") === 0, "each bar's label, or none");
		const fills = await page.eval("[...new Set([...document.querySelectorAll('#chartDock rect.chart-mark')].map((r) => r.getAttribute('fill')))].length");
		assert(fills === 3, `each series has its own colour: ${fills}`);
		assert(await page.eval("document.querySelector('#chartDock svg').getAttribute('aria-label')") === "Smoke chart", "the plot is named for assistive tools");
		assert(await page.eval("[...document.querySelectorAll('#chartDock svg text.chart-axis-label')].some((t) => /^[0-9]/.test(t.textContent))"), "the value axis is labelled");
		assert(await page.eval("[...document.querySelectorAll('#chartDock rect.chart-mark title')].every((t) => / · /.test(t.textContent)) && document.querySelectorAll('#chartDock rect.chart-mark title').length === 6"), "each bar has hover text");
		// Edit it: the dialog shows the saved settings; switch to a line chart with labels.
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open && $('chartDialogTitle').textContent === 'Edit chart' && !$('deleteChartButton').hidden", "the edit dialog");
		const dialog = await page.eval("({ title: $('chartTitle').value, type: $('chartType').value, legend: $('chartShowLegend').checked, labels: $('chartShowLabels').checked, categories: $('chartCategories').textContent, series: $('chartSeries').textContent, measures: [...$('chartMeasure').options].map((o) => o.textContent) })");
		assert(dialog.title === "Smoke chart" && dialog.type === "bar" && dialog.legend && dialog.labels && dialog.categories === "Region" && dialog.series === "Status" && dialog.measures.join() === "Count of Rows", `the dialog shows the chart's settings: ${JSON.stringify(dialog)}`);
		await page.eval("$('chartType').value = 'kpi'; fire($('chartType'), 'change'); true");
		assert(await page.eval("$('chartShowLegend').disabled && $('chartShowLabels').disabled"), "a number tile has no legend or labels");
		// First a bar chart with labels and no legend, saved untitled.
		await page.eval("$('chartType').value = 'bar'; fire($('chartType'), 'change'); $('chartShowLabels').checked = true; $('chartShowLegend').checked = false; $('chartTitle').value = ''; $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock .chart-data-label').length === 6 && document.querySelectorAll('#chartDock .chart-legend').length === 0", "a bar chart with data labels and no legend");
		const labels = await page.eval("[...document.querySelectorAll('#chartDock .chart-data-label')].map((label) => label.textContent)");
		assert(new Set(labels.map((text) => (text.match(/\.(\d+)/)?.[1] || "").length)).size === 1, `every label has the same decimals: ${JSON.stringify(labels)}`);
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => (text || '').includes('\"showLabels\":true') && (text || '').includes('\"name\":\"Pivot chart\"'))", "the edit to be saved with a fallback name");
		// Reopening shows what was saved, then switch to a line chart with the legend back.
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the dialog again");
		const reopened = await page.eval("({ type: $('chartType').value, legend: $('chartShowLegend').checked, labels: $('chartShowLabels').checked })");
		assert(reopened.type === "bar" && !reopened.legend && reopened.labels, `the dialog restores the saved settings: ${JSON.stringify(reopened)}`);
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); $('chartShowLegend').checked = true; $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock path').length === 3 && document.querySelectorAll('#chartDock circle.chart-mark').length === 6 && document.querySelectorAll('#chartDock .chart-data-label').length === 6", "a line chart with data labels");
		assert(/Count of Rows by Region/.test(await page.eval("document.querySelector('#chartDock .chart-card-header strong').textContent")), "an untitled chart is named from its value and rows");
		assert(await page.eval("document.querySelectorAll('#chartDock .chart-card').length") === 1, "editing keeps one chart");
		assert(await page.eval("document.querySelectorAll('#chartDock circle.chart-mark title').length") === 6, "each point has hover text");
		// A target line: an amount that is not one is refused; a real one is drawn,
		// labelled, inside the axis, and kept; clearing it takes it away.
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open && !$('chartTargetLabel').hidden", "the target box on a line chart");
		await page.eval("$('chartTarget').value = 'lots'; fire($('chartTarget'), 'input'); $('chartForm').requestSubmit(); true");
		assert(await page.eval("$('chartDialog').open && !$('chartTarget').validity.valid"), "a target that is not an amount is refused");
		await page.eval("$('chartTarget').value = '250,000,000'; fire($('chartTarget'), 'input'); $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && document.querySelector('#chartDock .chart-target-line') && document.querySelector('#chartDock .chart-target-label')?.textContent === 'Target 250M'", "the target line with its label");
		const targetAt = await page.eval("(() => { const line = document.querySelector('#chartDock .chart-target-line'); const box = document.querySelector('#chartDock svg').viewBox.baseVal; return { y: Number(line.getAttribute('y1')), height: box.height, points: [...document.querySelectorAll('#chartDock circle.chart-mark')].map((c) => Number(c.getAttribute('cy'))) }; })()");
		assert(targetAt.y > 0 && targetAt.y < targetAt.height && targetAt.points.every((y) => y > targetAt.y), `the target sits above every point, inside the plot: ${JSON.stringify(targetAt)}`);
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open && $('chartTarget').value === '250000000'", "the saved target in the dialog");
		await page.eval("$('chartType').value = 'kpi'; fire($('chartType'), 'change'); true");
		assert(await page.eval("$('chartTargetLabel').hidden"), "a number tile has no target line");
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); $('chartTarget').value = ''; fire($('chartTarget'), 'input'); $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && !document.querySelector('#chartDock .chart-target-line')", "clearing the target to remove the line");
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the dialog for a line chart");
		assert(await page.eval("$('chartType').value") === "line", "the dialog restores a line chart");
		// The vertical axis can be given its own minimum and maximum.
		assert(await page.eval("!$('chartAxisBounds').hidden"), "a line chart offers vertical axis bounds");
		await page.eval("$('chartAxisMin').value = '200'; $('chartAxisMax').value = '100'; fire($('chartAxisMin'), 'input'); $('chartForm').requestSubmit(); true");
		assert(await page.eval("$('chartDialog').open && !$('chartAxisMin').validity.valid"), "a minimum above the maximum is refused");
		await page.eval("$('chartAxisMin').value = '100'; $('chartAxisMax').value = '200'; fire($('chartAxisMin'), 'input'); $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open", "the bounds to be saved");
		const ticks = await page.eval("[...document.querySelectorAll('#chartDock .chart-axis-label:not(.chart-axis-secondary)')].filter((text) => text.getAttribute('text-anchor') === 'end').map((text) => text.textContent)");
		assert(ticks.includes("100") && ticks.includes("200") && !ticks.includes("0"), `the axis runs from 100 to 200: ${JSON.stringify(ticks)}`);
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open && $('chartAxisMin').value === '100' && $('chartAxisMax').value === '200'", "the saved bounds in the dialog");
		await page.eval("$('chartAxisMin').value = ''; $('chartAxisMax').value = ''; fire($('chartAxisMin'), 'input'); $('chartType').value = 'pie'; fire($('chartType'), 'change'); true");
		assert(await page.eval("$('chartAxisBounds').hidden"), "a pie has no vertical axis to bound");
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open", "Auto bounds to be saved");
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the dialog for a line chart");
		await page.eval("$('chartDialog').close(); true");
		await page.until("!$('chartDialog').open", "the settings to close");
		// Drill through from a point.
		const drill = async (trigger, label, charts) => {
			await page.eval(trigger + "; true");
			await page.until("$('sheetTabs').children.length === 3 && $('pivotBanner').hidden && dataRows().length > 0", `a detail worksheet (${label})`);
			const chips = await page.eval("$('filterChips').textContent");
			await page.eval("$('deleteSheetButton').click(); true");
			await page.until("$('deleteWorksheetDialog').open", "the delete confirmation");
			await page.eval("$('confirmDeleteWorksheetButton').click(); true");
			await page.until(`$('sheetTabs').children.length === 2 && !$('pivotBanner').hidden && document.querySelectorAll('#chartDock .chart-card').length === ${charts}`, "the charts and pivot to still be on the first worksheet");
			return chips;
		};
		const pointChips = await drill("document.querySelector('#chartDock circle.chart-mark').dispatchEvent(new MouseEvent('click', { bubbles: true }))", "a point", 1);
		assert(/Region/.test(pointChips) && /Status/.test(pointChips), `a point drills into its region and status: ${pointChips}`);
		// A second chart: a number tile showing the grand total.
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open && $('chartDialogTitle').textContent === 'New chart' && !$('deleteChartButton').hidden && $('chartType').value === 'bar'", "the new chart's settings");
		await page.eval("$('chartType').value = 'kpi'; fire($('chartType'), 'change'); $('chartTitle').value = 'Total rows'; $('chartForm').requestSubmit(); true");
		await page.until("document.querySelectorAll('#chartDock .chart-card').length === 2 && document.querySelectorAll('#chartDock .chart-kpi').length === 1", "the number tile");
		const kpi = await page.eval("({ value: document.querySelector('#chartDock .chart-kpi strong').textContent, label: document.querySelector('#chartDock .chart-kpi span').textContent })");
		assert(kpi.value === "1,248,395,172" && kpi.label === "Count of Rows", `the tile shows the grand total: ${JSON.stringify(kpi)}`);
		// A plotted chart can be copied or downloaded as a picture; a number tile cannot.
		const pictureButtons = await page.eval("[...document.querySelectorAll('#chartDock .chart-card')].map((card) => ({ kpi: Boolean(card.querySelector('.chart-kpi')), off: isOff(card.querySelector('.chart-image-button')) }))");
		assert(pictureButtons.length === 2 && pictureButtons.every((card) => card.off === card.kpi), `only the plotted chart offers a picture: ${JSON.stringify(pictureButtons)}`);
		await page.eval("[...document.querySelectorAll('#chartDock .chart-card')].find((card) => !card.querySelector('.chart-kpi')).querySelector('.chart-image-button').click(); true");
		await page.until("[...document.querySelectorAll('[role=menu][aria-label=\"Chart picture\"] .menu-item')].map((item) => item.textContent).join('|') === 'Copy as picture|Download PNG|Download SVG|Email this chart and its pivot…'", "the picture menu");
		await page.eval("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true");
		// Copy as picture says it is copying, then that it copied; a browser that
		// never answers gets a message instead of silence. The clipboard is stubbed.
		const copyPicture = (behaviour) => page.eval(`(async () => {
			const clipboard = navigator.clipboard;
			window.__realWrite ??= clipboard.write.bind(clipboard);
			clipboard.write = ${behaviour};
			[...document.querySelectorAll('#chartDock .chart-card')].find((card) => !card.querySelector('.chart-kpi')).querySelector('.chart-image-button').click();
			await wait(50);
			[...document.querySelectorAll('[role=menu][aria-label="Chart picture"] .menu-item')].find((item) => item.textContent === 'Copy as picture').click();
			await wait(20);
			return $('toast').textContent;
		})()`);
		// The stub takes a moment, as a real copy does, so the first message can be read.
		const copying = await copyPicture("(items) => Promise.all(items.map((item) => item.getType('image/png'))).then(() => new Promise((resolve) => setTimeout(resolve, 300)))");
		assert(/Copying the chart/.test(copying), `the copy says it has started: ${copying}`);
		await page.until("$('toast').textContent === 'Copied the chart as a picture'", "the copy confirmed");
		await copyPicture("() => new Promise(() => {})");
		await page.until("/has not finished copying the picture/.test($('toast').textContent)", "a copy the browser never finishes explained", 10000);
		await page.eval("navigator.clipboard.write = window.__realWrite; true");
		const picture = await page.eval(`(async () => {
			const { cardImage, pngBlob } = await import('/app/chart-image.js');
			const image = cardImage([...document.querySelectorAll('#chartDock .chart-card')].find((card) => !card.querySelector('.chart-kpi')));
			const parsed = new DOMParser().parseFromString(image.text, 'image/svg+xml');
			const png = await pngBlob(image);
			return { valid: !parsed.querySelector('parsererror'), marks: parsed.querySelectorAll('svg svg [style*="fill"]').length, unresolved: image.text.includes('var(--'), png: png.type, bytes: png.size };
		})()`);
		assert(picture.valid && picture.marks > 0 && !picture.unresolved && picture.png === "image/png" && picture.bytes > 1000, `the picture is a valid, self-contained SVG and draws into a PNG: ${JSON.stringify(picture)}`);
		// Charts sit side by side in a dock under the pivot, never on top of it.
		const layout = await page.eval("(() => { const cards = [...document.querySelectorAll('#chartDock .chart-card')].map((c) => c.getBoundingClientRect()); const dock = $('chartDock').getBoundingClientRect(); const grid = $('gridWrap').getBoundingClientRect(); return { dockVisible: !$('chartDock').hidden, firstRight: cards[0].right, secondLeft: cards[1].left, sameRow: Math.abs(cards[0].top - cards[1].top) < 1, gridBottom: grid.bottom, dockTop: dock.top }; })()");
		assert(layout.dockVisible && layout.sameRow && layout.secondLeft >= layout.firstRight, `charts sit side by side in the dock: ${JSON.stringify(layout)}`);
		assert(layout.gridBottom <= layout.dockTop + 1, `the dock sits below the pivot, not over it: ${JSON.stringify(layout)}`);
		// The dock collapses to its button, giving the pivot the room back, and expands again.
		const gridHeight = () => page.eval("Math.round($('gridWrap').getBoundingClientRect().height)");
		const heightWithDock = await gridHeight();
		await page.eval("$('chartDockToggle').click(); true");
		await page.until("$('chartDockToggle').getAttribute('aria-expanded') === 'false' && document.querySelectorAll('#chartDock .chart-card').length === 0 && /Charts \\(2\\)/.test($('chartDockToggle').textContent)", "the dock to collapse");
		assert(await gridHeight() > heightWithDock, "collapsing the dock gives the pivot more room");
		await page.eval("$('chartDockToggle').click(); true");
		await page.until("$('chartDockToggle').getAttribute('aria-expanded') === 'true' && document.querySelectorAll('#chartDock .chart-card').length === 2", "the dock to expand with both charts");
		assert(await gridHeight() === heightWithDock, "expanding the dock restores the layout");
		const tileChips = await drill("document.querySelector('#chartDock .chart-kpi').click()", "the number tile", 2);
		assert(tileChips.trim() === "", `the tile drills into every row: ${tileChips}`);
		// Resize a card's width with the pointer; cards are not dragged around.
		const pointer = (target, type, x, y) => `(() => { const el = ${target}; el.dispatchEvent(new PointerEvent(${JSON.stringify(type)}, { bubbles: true, button: 0, clientX: ${x}, clientY: ${y} })); return true; })()`;
		const geometry = (index = 1) => page.eval(`(() => { const card = document.querySelectorAll('#chartDock .chart-card')[${index}]; return { width: parseInt(card.style.width), height: parseInt(card.style.height) }; })()`);
		const before = await geometry();
		const header = "document.querySelectorAll('#chartDock .chart-card')[1].querySelector('header')";
		await page.eval(pointer(header, "pointerdown", 300, 300));
		await page.eval(pointer("window", "pointermove", 340, 320));
		await page.eval(pointer("window", "pointerup", 340, 320));
		assert(JSON.stringify(await geometry()) === JSON.stringify(before), "dragging a card's header does not move or resize it");
		const handle = "document.querySelectorAll('#chartDock .chart-card')[1].querySelector('.chart-resize-handle')";
		await page.eval(pointer(handle, "pointerdown", 500, 500));
		await page.eval(pointer("window", "pointermove", 540, 520));
		await page.eval(pointer("window", "pointerup", 540, 520));
		const size = await geometry();
		assert(size.width === before.width + 40 && size.height === before.height, `dragging the right edge changes only the width: ${JSON.stringify([before, size])}`);
		await page.eval(pointer("window", "pointermove", 999, 999)); // no effect once released
		assert((await geometry()).width === size.width, "a released card stops following the pointer");
		await page.eval(pointer(handle, "pointerdown", 500, 500));
		await page.eval(pointer("window", "pointermove", -9000, -9000));
		await page.eval(pointer("window", "pointerup", -9000, -9000));
		const small = await geometry();
		assert(small.width === 320, `a chart has a minimum width: ${JSON.stringify(small)}`);
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => (text || '').includes('\"width\":320'))", "the width to be saved");
		// Saving an edit keeps the width the chart was given.
		await page.eval("document.querySelectorAll('#chartDock .chart-card')[1].querySelector('.chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the dialog for the tile");
		await page.eval("$('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open", "the tile edit to be saved");
		assert(JSON.stringify(await geometry()) === JSON.stringify(small), "an edit keeps the chart's width");
		// A right-button press on the handle does not resize.
		await page.eval(`document.querySelectorAll('#chartDock .chart-card')[1].querySelector('.chart-resize-handle').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, clientX: 300, clientY: 300 })); true`);
		await page.eval(pointer("window", "pointermove", 400, 340));
		await page.eval(pointer("window", "pointerup", 400, 340));
		assert(JSON.stringify(await geometry()) === JSON.stringify(small), "a right-button press does not resize the chart");
		// Shrinking a plot redraws it at the new size.
		const plotWidth = () => page.eval("document.querySelector('#chartDock .chart-card svg').getAttribute('viewBox')");
		const plotBefore = await plotWidth();
		const firstHandle = "document.querySelectorAll('#chartDock .chart-card')[0].querySelector('.chart-resize-handle')";
		await page.eval(pointer(firstHandle, "pointerdown", 500, 500));
		await page.eval(pointer("window", "pointermove", -9000, -9000));
		await page.eval(pointer("window", "pointerup", -9000, -9000));
		assert(await plotWidth() !== plotBefore, "a resized chart is drawn again at its new size");
		// Delete both charts through their dialogs, the second one first.
		await page.eval("document.querySelectorAll('#chartDock .chart-card')[1].querySelector('.chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the edit dialog for the second chart");
		await page.eval("$('deleteChartButton').click(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock .chart-card').length === 1 && /Chart deleted/.test($('toast').textContent)", "the second chart to be deleted with a notice");
		assert(await page.eval("document.querySelector('#chartDock .chart-kpi')") === null, "the number tile is the one removed");
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the edit dialog for the first chart");
		await page.eval("$('deleteChartButton').click(); true");
		await page.until("!$('chartDialog').open && document.querySelectorAll('#chartDock .chart-card').length === 0", "the last chart to be deleted");
		assert(!(await page.eval("$('chartButton').classList.contains('active')")), "the Chart button goes dark with no charts");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("draws stacked bar, pie, donut and scatter charts", async () => {
		// Rows Status, columns Region, values Sum of Net sales and Sum of Transactions. In the demo data each status appears in two regions.
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Status", "Row")}; ${pivotUi.field("Region", "Column")};
			const sales = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Net sales');
			sales.querySelector('input[type=checkbox]').click(); await wait(50);
			const transactions = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Transactions');
			transactions.querySelector('input[type=checkbox]').click(); await wait(50);
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Net sales') && $('gridHead').textContent.includes('Transactions')", "a pivot with two values");
		const cardFor = (title) => `[...document.querySelectorAll('#chartDock .chart-card')].find((card) => card.querySelector('header strong').textContent === '${title}')`;
		const create = async (type, extra = "") => {
			await page.eval("$('chartButton').click(); true");
			await page.until("$('chartDialog').open", `the dialog for a ${type} chart`);
			await page.eval(`$('chartType').value = '${type}'; fire($('chartType'), 'change'); ${extra} $('chartTitle').value = '${type}'; $('chartForm').requestSubmit(); true`);
			await page.until(`!$('chartDialog').open && Boolean(${cardFor(type)})`, `the ${type} chart`);
			return cardFor(type);
		};
		const remove = (card) => page.eval(`${card}.querySelector('.chart-card-header button:last-child').click(); true`);

		// Stacked bars: one bar per status, made of a segment per region.
		let card = await create("stacked_bar");
		const stacked = await page.eval(`(() => { const rects = [...${card}.querySelectorAll('rect.chart-mark')]; return { marks: rects.length, bars: new Set(rects.map((r) => r.getAttribute('x'))).size }; })()`);
		assert(stacked.marks === 6 && stacked.bars === 3, `three stacked bars of two segments: ${JSON.stringify(stacked)}`);
		await remove(card);

		// Horizontal bars: the statuses down the left, a bar per cell running right from zero.
		card = await create("horizontal_bar");
		const across = await page.eval(`(() => { const svg = ${card}.querySelector('svg'); const bars = [...svg.querySelectorAll('rect.chart-mark')]; const zero = Number(svg.querySelector('.chart-zero-line').getAttribute('x1')); return { bars: bars.length, fromZero: bars.every((bar) => Math.abs(Number(bar.getAttribute('x')) - zero) < 0.01 && Number(bar.getAttribute('width')) > 1), names: [...svg.querySelectorAll('text.chart-axis-label[text-anchor=end]')].map((label) => label.textContent) }; })()`);
		assert(across.bars === 6 && across.fromZero && across.names.length === 3, `bars run across from zero, a name per status: ${JSON.stringify(across)}`);
		await remove(card);

		// Pie: a slice per status, a legend naming them, and labels when asked.
		card = await create("pie", "$('chartShowLabels').checked = true;");
		const pie = await page.eval(`({ slices: ${card}.querySelectorAll('path.chart-mark').length, legend: [...${card}.querySelectorAll('.chart-legend b')].map((b) => b.textContent), labels: [...${card}.querySelectorAll('.chart-slice-label')].map((t) => t.textContent), hover: ${card}.querySelector('path.chart-mark title').textContent })`);
		assert(pie.slices === 3 && pie.legend.includes("Watch") && pie.legend.length === 3 && pie.labels.length === 3 && pie.labels.every((text) => /%$/.test(text)) && /\(\d/.test(pie.hover), `a slice per status: ${JSON.stringify(pie)}`);
		await remove(card);

		// Donut: the same slices around the total.
		card = await create("donut");
		const donut = await page.eval(`({ slices: ${card}.querySelectorAll('path.chart-mark').length, total: ${card}.querySelector('.chart-donut-total')?.textContent })`);
		assert(donut.slices === 3 && donut.total === "$36.8T", `a ring with the total of the ticked sum in the middle, in its column's currency: ${JSON.stringify(donut)}`);
		await remove(card);

		// Waterfall: each status's total steps up from the last, joined by
		// connectors, with a Total bar at the end; the option to start from a
		// balance is offered for a waterfall only.
		card = await create("waterfall", "$('chartShowLabels').checked = true;");
		const waterfall = await page.eval(`(() => {
			const svg = ${card}.querySelector('svg');
			const bars = [...svg.querySelectorAll('rect.chart-mark')];
			return {
				bars: bars.length, kinds: bars.map((bar) => bar.getAttribute('class').replace('chart-mark chart-waterfall-', '')),
				connectors: svg.querySelectorAll('.chart-waterfall-connector').length,
				labels: [...svg.querySelectorAll('.chart-data-label')].map((text) => text.textContent),
				names: [...svg.querySelectorAll('text.chart-axis-label[text-anchor=middle]')].map((text) => text.textContent),
				legend: [...${card}.querySelectorAll('.chart-legend b')].map((b) => b.textContent),
				hover: bars[1].querySelector('title').textContent,
				totalTop: Number(bars[3].getAttribute('y')), lastTop: Number(bars[2].getAttribute('y')),
			};
		})()`);
		assert(waterfall.bars === 4 && waterfall.kinds.join() === "increase,increase,increase,total" && waterfall.connectors === 3 && waterfall.names.at(-1) === "Total"
			&& waterfall.labels.slice(0, 3).every((text) => text.startsWith("+$")) && waterfall.labels[3] === "$36.8T" && waterfall.legend.join() === "Increase,Total"
			&& /· Increase: \+\$.*\(running total \$/.test(waterfall.hover) && Math.abs(waterfall.totalTop - waterfall.lastTop) < 1, `a step per status and a Total at the sum: ${JSON.stringify(waterfall)}`);
		await page.eval(`${card}.querySelector('.chart-card-header button').click(); true`);
		await page.until("$('chartDialog').open && $('chartType').value === 'waterfall' && !$('chartWaterfallStartLabel').hidden", "the waterfall's settings, with the starting balance option");
		await page.eval("$('chartWaterfallStart').checked = true; $('chartForm').requestSubmit(); true");
		await page.until(`!$('chartDialog').open && ${card}?.querySelector('rect.chart-waterfall-start')`, "the first status drawn as a starting balance");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "a new chart's dialog");
		await page.eval("$('chartType').value = 'bar'; fire($('chartType'), 'change'); true");
		assert(await page.eval("$('chartWaterfallStartLabel').hidden"), "the starting balance option is for a waterfall only");
		await page.eval("$('deleteChartButton').click(); true");
		await remove(card);

		// Combo: bars of the first value with the second ticked under Also plot, drawn as lines.
		card = await create("bar", "[...$('chartAlsoList').querySelectorAll('input')][0].checked = true; $('chartAlsoAs').value = 'line';");
		const combo = await page.eval(`({ bars: ${card}.querySelectorAll('rect.chart-mark').length, lines: ${card}.querySelectorAll('path[stroke]:not(.chart-partial-line)').length, partial: ${card}.querySelectorAll('path.chart-partial-line').length, legend: [...${card}.querySelectorAll('.chart-legend span:not(.chart-legend-more)')].map((item) => [item.textContent, Boolean(item.querySelector('.chart-legend-line'))]), more: Number((${card}.querySelector('.chart-legend-more')?.textContent || '+0').replace(/\\D/g, '')), moreTitle: ${card}.querySelector('.chart-legend-more')?.title || '', legendHeight: ${card}.querySelector('.chart-legend').getBoundingClientRect().height })`);
		// Each region carries both values (eight series at most), named by both. The legend
		// keeps to two lines; what does not fit is counted, and named in its tooltip.
		assert(combo.legendHeight <= 36 && combo.legend.length + combo.more === 8 && combo.moreTitle.split("\n").filter(Boolean).length === combo.more, `a two-line legend: ${JSON.stringify(combo)}`);
		assert(combo.bars > 0 && combo.lines > 0 && combo.legend.every(([text, line]) => line === /· Sum of Transactions$/.test(text) && /· Sum of (Net sales|Transactions)$/.test(text)), `bars of net sales with transactions as lines: ${JSON.stringify(combo)}`);
		await remove(card);
		// The same combo on a secondary axis: transactions get a scale of their own at the right.
		card = await create("bar", "[...$('chartAlsoList').querySelectorAll('input')][0].checked = true; $('chartAlsoAs').value = 'line'; $('chartSecondaryAxis').checked = true;");
		const twoScales = await page.eval(`(() => {
			const svg = ${card}.querySelector('svg');
			const right = [...svg.querySelectorAll('text.chart-axis-secondary')].map((t) => t.textContent);
			const left = [...svg.querySelectorAll('text.chart-axis-label[text-anchor=end]')].map((t) => t.textContent);
			const ys = [...svg.querySelectorAll('circle.chart-mark')].map((c) => Number(c.getAttribute('cy')));
			return { right, left, spread: Math.max(...ys) - Math.min(...ys), legend: [...${card}.querySelectorAll('.chart-legend span')].map((item) => item.textContent) };
		})()`);
		assert(twoScales.right.length >= 3 && twoScales.right.every((text) => !text.startsWith("$")) && twoScales.left.every((text) => text.startsWith("$")) && twoScales.spread > 10 && twoScales.legend.some((text) => /\(right axis\)$/.test(text)), `transactions on a scale of their own at the right: ${JSON.stringify(twoScales)}`);
		await remove(card);

		// Scatter: the dialog asks for a second value; one point per pivot cell.
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the dialog");
		await page.eval("$('chartType').value = 'scatter'; fire($('chartType'), 'change'); true");
		const fields = await page.eval("({ second: !$('chartYMeasureLabel').hidden, first: $('chartMeasureLabel').textContent, y: $('chartYMeasure').selectedOptions[0].textContent, labels: $('chartShowLabels').disabled })");
		assert(fields.second && fields.first === "Horizontal value" && /Transactions/.test(fields.y) && fields.labels, `the dialog asks for a second value: ${JSON.stringify(fields)}`);
		await page.eval("$('chartTitle').value = 'scatter'; $('chartForm').requestSubmit(); true");
		await page.until(`!$('chartDialog').open && Boolean(${cardFor("scatter")})`, "the scatter chart");
		card = cardFor("scatter");
		const scatter = await page.eval(`({ points: ${card}.querySelectorAll('circle.chart-mark').length, titles: [...${card}.querySelectorAll('.chart-axis-title')].map((t) => t.textContent) })`);
		assert(scatter.points === 6 && scatter.titles.join() === "Sum of Net sales,Sum of Transactions", `a point per cell with named axes: ${JSON.stringify(scatter)}`);
		await remove(card);
		await page.until("document.querySelectorAll('#chartDock .chart-card').length === 0", "the charts to be removed");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});
	await step("starts a chart as its pivot suggests, in the pivot's order, and shows it as a table", async () => {
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Region')", "the pivot");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart dialog");
		assert(await page.eval("$('chartType').value + ':' + $('chartSort').value") === "bar:pivot", "a category starts as bars, in the pivot's order");
		await page.eval("$('chartSort').value = 'value'; $('chartSort').dispatchEvent(new Event('change', { bubbles: true })); true");
		await page.eval("$('chartTitle').value = 'Table view'; $('chartForm').requestSubmit(); true");
		const card = "[...document.querySelectorAll('#chartDock .chart-card')].find((item) => item.querySelector('header strong').textContent === 'Table view')";
		await page.until(`Boolean(${card}?.querySelector('rect.chart-mark'))`, "the bars");
		const heights = await page.eval(`[...${card}.querySelectorAll('rect.chart-mark')].map((bar) => Number(bar.getAttribute('height')))`);
		assert(heights.length > 2 && heights.every((height, index) => !index || height <= heights[index - 1] + 0.01), `the bars fall from the largest: ${heights}`);
		const paint = await page.eval(`getComputedStyle(${card}.querySelector('rect.chart-mark')).fill`);
		assert(/^rgb/.test(paint) && paint !== "rgb(0, 0, 0)", `the series colour token is resolved: ${paint}`);
		await page.eval(`${card}.querySelector('.chart-table-button').focus(); true`);
		// A redraw, as when the settings beside the grid close, keeps that focus.
		await page.eval("window.dispatchEvent(new Event('resize')); new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
		assert(await page.eval(`document.activeElement === ${card}.querySelector('.chart-table-button')`), "focus stays on the chart's table button through a redraw");
		await page.press("Enter");
		await page.until(`${card}.querySelectorAll('.chart-table tbody tr').length === ${heights.length} && !${card}.querySelector('svg')`, "a table row per bar");
		assert(await page.eval(`${card}.querySelector('.chart-table thead').textContent.includes('Region') && document.activeElement === ${card}.querySelector('.chart-table-button[aria-pressed=true]')`), "the table names its columns and focus stays on the switch");
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => (text || '').includes('\"showTable\":true'))", "the choice to be saved");
		await page.press("Enter");
		await page.until(`Boolean(${card}.querySelector('rect.chart-mark'))`, "the chart to come back");
		await page.eval(`${card}.querySelector('.chart-card-header button:last-child').click(); $('exitPivotButton').click(); true`);
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("colours bars by whether they meet a target", async () => {
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; await ${pivotUi.setMeasure(0, "sum", "", "number", 0)}; $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Sum of Net sales')", "a pivot of net sales by region");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart dialog");
		await page.eval("$('chartTitle').value = 'Target colours'; $('chartForm').requestSubmit(); true");
		const card = "[...document.querySelectorAll('#chartDock .chart-card')].find((item) => item.querySelector('header strong').textContent === 'Target colours')";
		await page.until(`Boolean(${card}?.querySelector('rect.chart-mark'))`, "the bars");
		// A target between the largest and smallest bars, with bars coloured by it:
		// those at or above in green, the rest in red, the legend naming both.
		const counts = await page.eval("[...$('gridBody').querySelectorAll('tr:not(.pivot-total-row) td.pivot-value:not(.pivot-total-cell), tr:not(.pivot-total-row) td.pivot-only-value')].map((cell) => Number(cell.textContent.replace(/[^\\d.]/g, ''))).filter(Number.isFinite).sort((a, b) => b - a)");
		assert(counts.length > 2 && counts[0] > counts.at(-1), `each region's net sales: ${counts}`);
		const middle = Math.round((counts[0] + counts.at(-1)) / 2);
		await page.eval(`${card}.querySelector('.chart-card-header button').click(); true`);
		await page.until("$('chartDialog').open && !$('chartTargetColorsLabel').hidden", "the option to colour bars by the target");
		await page.eval(`$('chartTarget').value = '${middle}'; fire($('chartTarget'), 'input'); $('chartTargetColors').checked = true; $('chartForm').requestSubmit(); true`);
		await page.until(`!$('chartDialog').open && ${card}?.querySelector('.chart-target-line')`, "the target line");
		const coloured = await page.eval(`(() => { const bars = [...${card}.querySelectorAll('rect.chart-mark')]; return { fills: bars.map((bar) => bar.getAttribute('fill')), titles: bars.map((bar) => bar.querySelector('title').textContent), legend: [...${card}.querySelectorAll('.chart-legend b')].map((b) => b.textContent) }; })()`);
		const greens = coloured.fills.filter((fill) => fill === "var(--positive)").length;
		assert(greens > 0 && greens < coloured.fills.length && coloured.fills.every((fill, index) => fill === (index < greens ? "var(--positive)" : "var(--negative)")), `the larger bars green, the smaller red: ${JSON.stringify(coloured.fills)}`);
		assert(coloured.legend.join() === "At or above target,Below target" && coloured.titles.some((title) => / above target$/.test(title)) && coloured.titles.some((title) => / below target$/.test(title)), `the legend and hover text say which side of the target: ${JSON.stringify(coloured)}`);
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => (text || '').includes('\"targetColors\":true'))", "the choice to be saved");
		await page.eval(`${card}.querySelector('.chart-card-header button:last-child').click(); $('exitPivotButton').click(); true`);
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("charts Region then month as a line per region", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")};
			const date = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = date.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...date.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Region')", "a Region then month pivot");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart dialog");
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); $('chartTitle').value = 'By region'; $('chartForm').requestSubmit(); true");
		const card = "[...document.querySelectorAll('#chartDock .chart-card')].find((item) => item.querySelector('header strong').textContent === 'By region')";
		await page.until(`Boolean(${card}?.querySelector('path[stroke]'))`, "the lines");
		const lines = await page.eval(`({ lines: ${card}.querySelectorAll('path[stroke]:not(.chart-partial-line)').length, partial: ${card}.querySelectorAll('path.chart-partial-line').length, legend: [...${card}.querySelectorAll('.chart-legend b')].map((b) => b.textContent), first: ${card}.querySelector('.chart-axis-label:last-of-type')?.textContent })`);
		assert(lines.lines === 6 && lines.legend.includes("Central") && lines.legend.includes("West"), `a line per region: ${JSON.stringify(lines)}`);
		// The demo's first and last months are partial: each line dashes its steps to them.
		assert(lines.partial === 6, `each region's partial months are dashed: ${JSON.stringify(lines)}`);
		await page.eval(`${card}.querySelector('.chart-card-header button:last-child').click(); $('exitPivotButton').click(); true`);
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("switches rows and columns in the Excel file's chart too", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			${pivotUi.field("Region", "Row")};
			const date = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = date.querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...date.querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Total')", "a Region by month pivot");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart dialog");
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); $('chartSwitch').checked = true; fire($('chartSwitch'), 'change'); $('chartTitle').value = 'Switched'; $('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open", "the chart to be saved");
		await page.eval("window.__exportLink = null; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.href.includes('/api/v1/exports/')) { window.__exportLink = this.href; return; } return click.call(this); }; true");
		await page.until("!isOff(document.querySelector('[data-export-format]'))", "the export items to be ready", 10000);
		await page.eval("fileMenu('[data-export-format=\"xlsx\"]')");
		const link = await page.until("window.__exportLink", "the Excel download link", 60000);
		// The chart part, read from the archive's central directory and inflated.
		const chart = await page.eval(`fetch(${JSON.stringify(link)}).then((r) => r.arrayBuffer()).then(async (buffer) => {
			const bytes = new Uint8Array(buffer), view = new DataView(buffer);
			let end = bytes.length - 22; while (view.getUint32(end, true) !== 0x06054b50) end--;
			let at = view.getUint32(end + 16, true);
			for (let entry = 0; entry < view.getUint16(end + 10, true); entry++) {
				const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true);
				const extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true), local = view.getUint32(at + 42, true);
				const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
				if (name === 'xl/charts/chart1.xml') {
					const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
					const data = bytes.subarray(start, start + size);
					if (method === 0) return new TextDecoder().decode(data);
					return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
				}
				at += 46 + nameLength + extra + comment;
			}
			return '';
		})`);
		const series = [...chart.matchAll(/<c:ser>.*?<c:tx><c:v>([^<]*)<\/c:v>/g)].map((match) => match[1]);
		assert(series.includes("Central") && series.includes("West") && series.length === 6, `a line for each region: ${JSON.stringify(series)}`);
		assert(/<c:cat><c:strLit>.*?<c:v>[A-Z][a-z]{2} 20\d\d<\/c:v>/.test(chart), "the months run along the axis");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("draws a year of days as a line, named by every value it plots", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const rows = () => [...$('pivotRows').querySelectorAll('.pivot-axis-field span')].map((span) => span.textContent);
			if (rows().includes('Region')) ${pivotUi.field("Region", "Row")};
			await wait(50);
			const date = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === 'Business date');
			const bucket = date.querySelector('select'); bucket.value = 'day'; fire(bucket, 'change');
			if (!rows().some((name) => name.startsWith('Business date'))) [...date.querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			// A second value, to plot beside the first.
			for (const name of ['Transactions', 'Net sales']) {
				if ($('pivotMeasures').querySelectorAll('.pivot-measure').length >= 2) break;
				const box = [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name).querySelector('input');
				if (!box.checked) box.click();
				await wait(50);
			}
			$('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && /Business date \\(day\\)/.test($('pivotBanner').textContent) && !/Region/.test($('pivotBanner').textContent) && document.querySelectorAll('#gridBody tr').length > 300", "a pivot by day");
		const measures = await page.eval("document.querySelectorAll('#pivotMeasures .pivot-measure').length");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart dialog");
		await page.eval(`$('chartType').value = 'line'; fire($('chartType'), 'change'); $('chartTitle').value = ''; ${measures > 1 ? "const also = $('chartAlsoList').querySelector('input'); also.checked = true; fire(also, 'change');" : ""} true`);
		const placeholder = await page.eval("$('chartTitle').placeholder");
		await page.eval("$('chartForm').requestSubmit(); true");
		const card = "[...document.querySelectorAll('#chartDock .chart-card')].at(-1)";
		await page.until(`${card}?.querySelectorAll('circle.chart-mark').length > 300`, "a point per day");
		const year = await page.eval(`(() => { const svg = ${card}.querySelector('svg'); const ticks = [...svg.querySelectorAll('text.chart-axis-label[text-anchor=end]')].map((t) => t.textContent); return { title: ${card}.querySelector('header strong').textContent, note: ${card}.textContent.includes('Showing first'), quiet: [...svg.querySelectorAll('circle.chart-mark')].every((c) => c.classList.contains('chart-mark-quiet')), ticks }; })()`);
		assert(!year.note && year.quiet && new Set(year.ticks).size === year.ticks.length, `every day drawn, as a line without markers, with distinct ticks: ${JSON.stringify(year)}`);
		assert(year.title === placeholder && / by Business date \(day\)$/.test(year.title) && measures > 1 && / and /.test(year.title), `the title names every value it plots: ${year.title} (${measures} values)`);
		await page.eval(`${card}.querySelector('.chart-card-header button:last-child').click(); $('exitPivotButton').click(); true`);
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	await step("resizes and collapses the chart dock, and keeps both in the workbook", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			await wait(100); $('applyPivotButton').click();
			// Chart, clicked while the pivot is still being built, opens once it is ready.
			$('chartButton').click(); return true;
		})()`);
		await page.until("$('chartDialog').open && !$('pivotBanner').hidden && $('pivotPanel').hidden", "the chart dialog once the pivot is ready", 20000);
		await page.eval("$('chartForm').requestSubmit(); true");
		await page.until("!$('chartDialog').open && !$('chartDock').hidden", "the dock");
		const before = await page.eval("$('chartDock').getBoundingClientRect().height");
		await page.eval("$('chartDockHandle').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); true");
		await page.until(`Math.abs($('chartDock').getBoundingClientRect().height - ${before}) > 10`, "the dock to change height");
		assert(await page.eval("$('chartDock').getBoundingClientRect().height") > before, "ArrowUp makes the dock taller");
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => /\"chartDock\":\\{\"collapsed\":false,\"height\":[1-9]/.test(text || ''))", "the height saved");
		await page.eval("$('chartDockToggle').click(); true");
		await page.until("$('chartDock').classList.contains('collapsed') && $('chartDockHandle').hidden", "the dock to collapse");
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => /\"collapsed\":true/.test(text || ''))", "the collapsed state saved");
		// A pivot prints with the charts shown below it; hidden charts are left off.
		await page.eval("$('printButton').click(); true");
		await page.until("$('printDialog').open && $('printChartsLabel').hidden && $('printScopeNote').textContent === 'Prints this pivot as it is shown, with its totals.'", "the print dialog without hidden charts");
		await page.eval("$('printCancelButton').click(); $('chartDockToggle').click(); true");
		await page.until("document.querySelector('#chartCards .chart-card svg')", "the chart shown again");
		await page.eval("$('printButton').click(); true");
		await page.until("$('printDialog').open && !$('printChartsLabel').hidden && $('printCharts').checked && /and its chart below it/.test($('printScopeNote').textContent)", "the print dialog to offer the chart");
		await page.eval("$('printCharts').click(); true");
		await page.until("$('printScopeNote').textContent === 'Prints this pivot as it is shown, with its totals.'", "the note without the chart");
		await page.eval("$('printCharts').click(); $('printCancelButton').click(); window.dispatchEvent(new Event('beforeprint')); true");
		await page.until("document.querySelector('#printView .print-pivot') && document.querySelector('#printView .print-chart svg') && !document.querySelector('#printView .print-chart button')", "the printout to hold the pivot and its chart");
		await page.eval("window.dispatchEvent(new Event('afterprint')); true");
		await page.until("!document.getElementById('printView')", "the printout removed");
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open", "the edit dialog");
		await page.eval("$('deleteChartButton').click(); true");
		await page.until("document.querySelectorAll('#chartDock .chart-card').length === 0", "the chart removed");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	// firstrun (round 32): a chart drawn but not saved was lost on a worksheet switch.
	await step("a chart is kept from the moment it is drawn, as one step to undo", async () => {
		const cards = "document.querySelectorAll('#chartDock .chart-card')";
		await page.eval(`(async () => { if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady(); ${pivotUi.field("Region", "Row")}; $('applyPivotButton').click(); return true; })()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Region')", "the pivot");
		await page.eval("$('chartButton').focus(); $('chartButton').click(); true");
		await page.until(`$('chartDialog').open && ${cards}.length === 1 && document.querySelectorAll('#chartDock rect.chart-mark').length > 2`, "the new chart");
		assert(await page.eval("(() => { const grid = $('connectedTableFrame').getBoundingClientRect(); const panel = $('chartDialog').getBoundingClientRect(); return grid.width > 300 && panel.width > 250 && panel.left >= grid.right && panel.right <= innerWidth && Math.abs(panel.top - grid.top) < 2; })()"), "the settings do not cover the pivot");
		assert(await page.eval("$('chartSeries').textContent") === "Count of Rows", "with no column field, the value is the series");
		// Chart again, on one just made, is that chart.
		await page.eval("$('chartButton').click(); true");
		assert(await page.eval(`${cards}.length`) === 1, "not a second like it");
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); true");
		await page.until("document.querySelectorAll('#chartDock circle.chart-mark').length > 2", "the chart to follow the settings");
		await page.press("Escape");
		await page.until(`!$('chartDialog').open && ${cards}.length === 1`, "the chart to stay as the settings close");
		await page.until("GridlineWorkbookStore.getItem('snowflake-spreadsheet:workbook-v2').then((text) => /\"type\":\"chart\"/.test(text || ''))", "the chart in the workbook");
		assert(await page.eval("(async () => (await import('/app/charts.js')).exportedChart()?.type)()") === "line", "a file or a scheduled email takes it");
		// Leaving the worksheet with the settings open keeps the chart, and what was set.
		await page.eval("document.querySelector('#chartDock .chart-card-header button').click(); true");
		await page.until("$('chartDialog').open && $('chartDialogTitle').textContent === 'Edit chart'", "its settings");
		await page.eval("$('chartTitle').value = 'Kept'; fire($('chartTitle'), 'input'); true");
		await page.eval("$('sheetTabs').children[0].querySelector('button')?.click() ?? $('sheetTabs').children[0].click(); true");
		await page.until("!$('chartDialog').open && $('pivotBanner').hidden", "the settings to close with the worksheet");
		await page.eval("$('sheetTabs').children[1].querySelector('button')?.click() ?? $('sheetTabs').children[1].click(); true");
		await page.until("!$('pivotBanner').hidden && document.querySelector('#chartDock .chart-card strong')?.textContent === 'Kept'", "the chart on the pivot worksheet");
		// The title is one step back, the chart with its type another.
		await page.eval("$('gridWrap').focus(); true");
		await page.press("z", { ctrl: true });
		await page.until("/by Region/.test(document.querySelector('#chartDock .chart-card strong')?.textContent)", "the title taken back");
		await page.press("z", { ctrl: true });
		await page.until(`${cards}.length === 0`, "the chart taken back");
		await page.press("y", { ctrl: true });
		await page.until(`${cards}.length === 1 && document.querySelectorAll('#chartDock circle.chart-mark').length > 2`, "the chart back, as a line");
		const remove = "document.querySelector('#chartDock .chart-delete-button')";
		assert(await page.eval(`${remove}.textContent === 'Delete' && ${remove}.title === 'Delete chart' && /^Delete /.test(${remove}.getAttribute('aria-label'))`), "the control says what it does");
		await page.eval(`${remove}.click(); true`);
		await page.until(`${cards}.length === 0 && /Chart deleted/.test($('toast').textContent)`, "the chart deleted, with Undo");
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	// firstrun (round 32): the only month, a partial one, drew nothing.
	await step("a line of one partial month shows a point, and the settings name the lines", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			const bucket = field('Business date').querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			[...field('Business date').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			$('pivotFilterColumn').value = 'business_date'; fire($('pivotFilterColumn'), 'change');
			$('pivotFilterOperator').value = 'on_or_after'; fire($('pivotFilterOperator'), 'change');
			$('pivotFilterValue').value = '2026-10-01'; $('addPivotFilterButton').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && /Oct 2026/.test($('gridBody').textContent)", "one month a region", 30000);
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart settings");
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); true");
		const points = await page.eval("[...document.querySelectorAll('#chartDock circle.chart-mark-partial')].map((point) => { const style = getComputedStyle(point); return { stroke: style.stroke, fill: style.fill, width: parseFloat(style.strokeWidth), dash: style.strokeDasharray }; })");
		assert(points.length > 0 && points.every((point) => point.stroke !== "none" && point.stroke !== point.fill && point.width > 1 && point.dash === "none"), `each region has a ring in its colour: ${JSON.stringify(points)}`);
		const named = await page.eval("[$('chartCategories').textContent, $('chartSeries').textContent]");
		assert(named[0] === "Business date (month)" && named[1] === "Region", `months along the axis and a line per region: ${JSON.stringify(named)}`);
		await page.eval("$('deleteChartButton').click(); $('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});
	await step("a trendline leaves partial periods out, and a series takes a colour of its own", async () => {
		await page.eval(`(async () => {
			if ($('pivotPanel').hidden) $('pivotButton').click(); await pivotReady();
			const field = (name) => [...$('pivotFields').querySelectorAll('.pivot-field')].find((f) => f.querySelector('span').textContent === name);
			const bucket = field('Business date').querySelector('select'); bucket.value = 'month'; fire(bucket, 'change');
			[...field('Business date').querySelectorAll('button')].find((b) => b.textContent === 'Row').click();
			[...field('Region').querySelectorAll('button')].find((b) => b.textContent === 'Column').click();
			await wait(100); $('applyPivotButton').click(); return true;
		})()`);
		await page.until("!$('pivotBanner').hidden && $('gridHead').textContent.includes('Midwest')", "months by region");
		await page.eval("$('chartButton').click(); true");
		await page.until("$('chartDialog').open", "the chart dialog");
		await page.eval("$('chartType').value = 'line'; fire($('chartType'), 'change'); $('chartShowLegend').checked = true; $('chartTrendline').checked = true; fire($('chartTrendline'), 'change'); $('chartTitle').value = 'Trend and colour'; true");
		const row = "[...$('chartSeriesColors').children].find((item) => item.dataset.label === 'Midwest')";
		await page.until(row, "a colour choice per series");
		await page.eval(`(() => { const pick = ${row}.querySelector('select'); pick.value = [...pick.options].find((option) => /Custom/.test(option.textContent)).value; fire(pick, 'change'); return true; })()`);
		await page.eval(`(() => { const hex = ${row}.querySelector('input'); hex.value = '#ffee00'; fire(hex, 'input'); return true; })()`);
		await page.until(`/Hard to see/.test(${row}.querySelector('small')?.textContent)`, "a note about a colour that is hard to see");
		await page.eval("$('chartForm').requestSubmit(); true");
		const card = "[...document.querySelectorAll('#chartDock .chart-card')].find((item) => item.querySelector('header strong').textContent === 'Trend and colour')";
		await page.until(`!$('chartDialog').open && ${card}?.querySelectorAll('.chart-trend-line').length === 6`, "a trendline per region");
		const shown = await page.eval(`(() => { const card = ${card}; return { legend: [...card.querySelectorAll('.chart-legend span')].map((item) => [item.textContent, item.querySelector('i')?.style.background]), note: card.querySelector('.chart-truncation')?.textContent, titles: [...card.querySelectorAll('.chart-trend-line title')].map((item) => item.textContent) }; })()`);
		assert(shown.legend.some(([name]) => name === "Linear trends"), `the legend names the trendlines: ${JSON.stringify(shown.legend)}`);
		assert(shown.legend.some(([name, color]) => name === "Midwest" && color === "rgb(255, 238, 0)"), `Midwest has its own colour: ${JSON.stringify(shown.legend)}`);
		assert(/Trendlines leave partial periods out/.test(shown.note) && shown.titles.every((title) => /Partial periods are left out/.test(title)), `the note says what the lines leave out: ${JSON.stringify(shown)}`);
		await page.eval("$('exitPivotButton').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the detail grid to return");
	});

	// firstrun (round 33): Chart on a data sheet forgot that a chart was asked for.
	await step("a chart asked for before its pivot appears once the pivot has figures, and is gone to after", async () => {
		await fresh(page, baseUrl);
		await page.eval("$('chartButton').click(); true");
		await page.until("[...$('toast').querySelectorAll('button')].some((button) => button.textContent === 'Build a pivot') && document.querySelectorAll('#sheetTabs .sheet-tab').length === 1", "the offer to build a pivot, and no empty sheet");
		await page.eval("[...$('toast').querySelectorAll('button')].find((button) => button.textContent === 'Build a pivot').click(); true");
		await page.until("!$('pivotPanel').hidden && !$('pivotChartNote').hidden && document.querySelectorAll('.pivot-field').length > 3", "the Pivot panel saying a chart will be added");
		await page.eval(`(async () => { ${pivotUi.field("Region", "Row")}; await wait(100); return true; })()`);
		assert(await page.eval("!$('pivotChartNote').hidden && $('chartDock').hidden"), "the panel still says so before Update");
		await page.eval("$('applyPivotButton').click(); true");
		await page.until("document.querySelectorAll('#chartDock .chart-card').length === 1 && document.querySelectorAll('#chartDock rect.chart-mark').length === 6 && $('pivotChartNote').hidden", "the chart to appear by itself");
		await page.eval("if ($('chartDialog').open) $('chartForm').requestSubmit(); document.querySelector('#sheetTabs .sheet-tab').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the data sheet");
		await page.eval("$('chartButton').click(); true");
		// firstrun (round 37, 40): one cell chooses no columns, so Chart neither
		// leaves for the old pivot nor adds an empty one, and offers both.
		await page.until("document.querySelectorAll('#sheetTabs .sheet-tab').length === 2 && [...$('toast').querySelectorAll('button')].some((button) => button.textContent === 'Go to Pivot')", "the choice offered on the data sheet");
		await page.eval("[...$('toast').querySelectorAll('button')].find((button) => button.textContent === 'Go to Pivot').click(); true");
		await page.until("!$('pivotBanner').hidden && document.querySelectorAll('#chartDock .chart-card').length === 1", "the chart the pivot already has");
		assert(await page.eval("!$('chartDialog').open"), "no second chart like it");
		// firstrun (round 35): "New pivot instead" forgot the column selected.
		await page.eval("document.querySelector('#sheetTabs .sheet-tab').click(); true");
		await page.until("$('pivotBanner').hidden && dataRows().length > 6", "the data sheet again");
		await page.eval("(async () => { const { state } = await import('/app/state.js'); const at = state.page.columns.findIndex((column) => column.key === 'region'); state.selection = { mode: 'columns', anchorRow: 0, focusRow: 0, anchorColumn: at, focusColumn: at }; $('chartButton').click(); return true; })()");
		await page.until("[...$('toast').querySelectorAll('button')].some((button) => button.textContent === 'New pivot instead')", "the pivot that holds the column");
		await page.eval("[...$('toast').querySelectorAll('button')].find((button) => button.textContent === 'New pivot instead').click(); true");
		await page.until("(async () => { const { state } = await import('/app/state.js'); const pivot = state.pivotDraft || state.pivot; return document.querySelectorAll('#sheetTabs .sheet-tab').length >= 3 && [...(pivot?.rows || []), ...(pivot?.columns || [])].some((field) => /^region/.test(field.column || field)); })()", "a new pivot with the selected column placed");
	});

	// firstrun (round 33): Chart did nothing on a blank sheet.
	await step("charts the cells typed on a blank sheet, follows them, and comes back after a reload", async () => {
		await page.eval("$('addSheetButton').click(); true");
		await page.until("!$('sourceSetup').hidden && !$('blankSheetButton').hidden", "the picker with Blank sheet");
		await page.eval("$('blankSheetButton').click(); true");
		await page.until("$('sourceSetup').hidden && $('cellReference').value === 'A1'", "a blank sheet");
		const enter = (row, column, input) => page.eval(`(async () => {
			smokePick(${row}, ${column}); await wait(80);
			const bar = $('formulaValue'); bar.focus(); bar.value = ${JSON.stringify(input)};
			bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(80); return true;
		})()`);
		await enter(0, 0, "Region");
		await page.eval("$('chartButton').click(); true");
		await page.until("/no numbers to chart/.test($('toast').textContent)", "why text alone has no chart");
		await enter(0, 1, "Sales");
		await enter(1, 0, "West");
		await enter(1, 1, "1200");
		await enter(2, 0, "East");
		await enter(2, 1, "=B2/2");
		await page.eval("$('chartButton').click(); true");
		const titles = "[...document.querySelectorAll('#chartDock rect.chart-mark title')].map((title) => title.textContent).join()";
		await page.until(`$('chartDialog').open && $('chartCells').value === 'A1:B3' && ${titles} === 'West · Sales: 1,200,East · Sales: 600'`, "a bar for each row, the formula's value included");
		await page.eval("$('chartForm').requestSubmit(); true");
		await enter(1, 1, "3000");
		await page.until(`${titles} === 'West · Sales: 3,000,East · Sales: 1,500'`, "the chart to follow its cells");
		await page.eval("document.querySelector('#chartDock .chart-delete-button').click(); true");
		await page.until("$('chartDock').hidden && $('toast').querySelector('button')", "the chart deleted, with Undo");
		await page.eval("$('toast').querySelector('button').click(); true");
		await page.until("document.querySelectorAll('#chartDock .chart-card').length === 1", "the chart back");
		await page.eval("(async () => { await (await import('/app/workbook-persistence.js')).workbookWritten(); return true; })()");
		await page.reload();
		await page.eval(helpers);
		await page.until(`${titles} === 'West · Sales: 3,000,East · Sales: 1,500' && document.querySelector('#chartDock strong').textContent === 'Sales by Region'`, "the chart after a reload");
		// Columns apart: the words in A and the numbers in D, not what is between.
		await enter(0, 3, "Cost");
		await enter(1, 3, "7");
		await enter(2, 3, "9");
		await page.eval("(async () => { const { selectCell, extendCellSelection } = await import('/app/grid-selection.js'); selectCell(0, 0); extendCellSelection(2, 0); selectCell(0, 3, { add: true }); extendCellSelection(2, 3); $('chartButton').click(); })(); true");
		await page.until(`$('chartDialog').open && $('chartCells').value === 'A1:A3, D1:D3' && ${titles}.includes('West · Cost: 7,East · Cost: 9')`, "a chart of two columns apart");
		await page.eval("$('chartForm').requestSubmit(); true");
	});

}

runFeature(import.meta.url, { name, run });