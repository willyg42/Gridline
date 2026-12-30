// Actions that many features need but that no feature owns: redraw the grid,
// load a page, save the workbook, show a message, read a cell's value. Feature modules call these
// instead of importing each other, which keeps the module graph free of cycles.
// app.js registers the real implementations once at startup.

const implementations = {};
const known = [
	"render",
	"loadPage",
	"persistWorkbook",
	"showToast",
	"getCellValue",
	"invalidateAsyncRequests",
	"renderVirtualRows",
	"loadPivot",
	"showSourceSetup",
	"updateLocationHistoryControls",
	"closeColumnsPanel",
	"closeFilterPanel",
	"resetPaging",
	"setLoading",
	"setCellContent",
	"drillThroughPath",
	"askToRestrict",
	"restoreRestriction",
	"insertPivotWorksheet",
	"growBlankSheet",
	"cutLists",
	"globalRowNumber",
	"createQuerySnapshot",
	"renderFormattingToolbar",
	"restoreColumnLayout",
	"restoreCalculatedColumns",
	"goToReference",
	"restorePivot",
	"restorePivotView",
	"buildOverFilters",
	"restorePivotStyle",
	"restoreConditionalRules",
	"restoreChartStep",
	"restoreTableName",
	"refreshPivotPanel",
	"renameActiveWorksheet",
	"switchWorksheet",
	"openAdjacentSheet",
	"addCalculatedColumn",
	"addBlankSheet",
	"emailPivot",
];

function call(name, args) {
	const implementation = implementations[name];
	if (!implementation) throw new Error(`action "${name}" was used before it was registered`);
	return implementation(...args);
}

export const actions = Object.fromEntries(known.map((name) => [name, (...args) => call(name, args)]));

export function registerActions(provided) {
	for (const [name, implementation] of Object.entries(provided)) {
		if (!known.includes(name)) throw new Error(`unknown action "${name}"`);
		if (typeof implementation !== "function") throw new Error(`action "${name}" must be a function`);
		implementations[name] = implementation;
	}
}

// resetActions is for tests.
export function resetActions() {
	for (const name of Object.keys(implementations)) delete implementations[name];
}
