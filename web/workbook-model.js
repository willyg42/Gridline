(function initializeWorkbookModel(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineWorkbook = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function workbookModelFactory() {
	"use strict";

	const WORKBOOK_VERSION = 3;

	function defaultID() {
		return globalThis.crypto?.randomUUID?.() || `gridline-${Date.now()}-${Math.random().toString(16).slice(2)}`;
	}

	function emptyColumnLayout() {
		return { order: [], hidden: [], pinned: [], widths: {} };
	}

	// normalizeThenBy keeps up to three further sort keys, each with a column and
	// a direction, and only after a first sort.
	function normalizeThenBy(value, sort) {
		if (!sort || !Array.isArray(value)) return [];
		const seen = new Set([sort]);
		const keys = [];
		for (const key of value) {
			const column = typeof key?.column === "string" ? key.column : "";
			if (!column || seen.has(column) || keys.length >= 3) continue;
			seen.add(column);
			keys.push({ column, direction: key.direction === "desc" ? "desc" : "asc" });
		}
		return keys;
	}

	function defaultWorksheetView() {
		return { sort: "", direction: "asc", thenBy: [], search: "", searchColumns: [], filters: [], unique: false, pageSize: 250, zoom: 100, pivot: { rows: [], columns: [], measures: [] } };
	}

	// A grouping (version 2 workbooks) is a pivot with rows and no columns; it is
	// read here only to migrate it into the pivot.
	function groupingAsPivot(grouping) {
		const source = grouping && typeof grouping === "object" ? grouping : {};
		return {
			rows: source.dimensions,
			columns: [],
			measures: source.measures,
		};
	}

	const showAsKinds = ["normal", "rankLargest", "rankSmallest", "rankLargestAll", "rankSmallestAll", "percentOfGrand", "percentOfRow", "percentOfColumn", "percentOfParentRow", "percentOfParentColumn", "diffFromValue", "percentDiffFromValue", "percentOfValue", "diffFromPreviousColumn", "percentDiffFromPreviousColumn", "diffFromPreviousRow", "percentDiffFromPreviousRow", "diffFromPriorYear", "percentDiffFromPriorYear", "runningTotal", "yearToDate", "quarterToDate", "trailingTwelveMonths", "movingAverage3", "movingAverage4", "movingAverage6", "movingAverage7", "movingAverage12", "movingAverage13", "priorYear"];

	function normalizePivot(pivot) {
		const source = pivot && typeof pivot === "object" ? pivot : {};
		const rows = Array.isArray(source.rows) ? source.rows.filter((key) => typeof key === "string" && key).slice(0, 4) : [];
		const columns = Array.isArray(source.columns) ? source.columns.filter((key) => typeof key === "string" && key && !rows.includes(key)).slice(0, 3) : [];
		const measures = Array.isArray(source.measures) ? source.measures
			.filter((measure) => measure && typeof measure.function === "string")
			.slice(0, 8)
			.map((measure) => {
				const normalized = { function: measure.function, column: typeof measure.column === "string" ? measure.column : "" };
				// A ratio's denominator, and how a sum is combined across time (its rule and date field).
				if (measure.function === "ratio" && typeof measure.denominator === "string" && measure.denominator) normalized.denominator = measure.denominator.slice(0, 200);
				if (measure.function === "sum" && ["last", "first", "average"].includes(measure.timeRule) && typeof measure.timeColumn === "string" && measure.timeColumn) {
					normalized.timeRule = measure.timeRule;
					normalized.timeColumn = measure.timeColumn.slice(0, 200);
				}
				// A plain summary taken from another table the pivot is compared with.
				if (["sum", "count", "average", "min", "max"].includes(measure.function) && typeof measure.from === "string" && measure.from && measure.from.length <= 400) normalized.from = measure.from;
				// A custom value name, kept only in the workbook.
				const name = typeof measure.name === "string" ? measure.name.trim().slice(0, 80) : "";
				if (name) normalized.name = name;
				if (["automatic", "number", "currency", "percent", "accounting", "thousands", "millions", "billions"].includes(measure.format)) normalized.format = measure.format;
				if (showAsKinds.includes(measure.showAs) && measure.showAs !== "normal") normalized.showAs = measure.showAs;
				// Variance settings: the value compared with, which direction is favourable, and a flag threshold (percent).
				if (normalized.showAs && (normalized.showAs.includes("iffFrom") || normalized.showAs === "percentOfValue")) {
					if (typeof measure.compareTo === "string" && measure.compareTo && measure.compareTo.length <= 200) normalized.compareTo = measure.compareTo;
					if (["lower", "neither"].includes(measure.direction)) normalized.direction = measure.direction;
					if (measure.letters === false) normalized.letters = false;
					const flag = Number(measure.flagAbove);
					if (measure.flagAbove !== null && measure.flagAbove !== "" && measure.flagAbove !== undefined && Number.isFinite(flag) && flag >= 0 && flag <= 100000) normalized.flagAbove = flag;
					const tolerance = Number(measure.tolerance);
					if (measure.tolerance !== null && measure.tolerance !== "" && measure.tolerance !== undefined && Number.isFinite(tolerance) && tolerance > 0 && tolerance <= 1000) normalized.tolerance = tolerance;
				}
				// A partial latest period compared with the same days last year.
				if (["priorYear", "diffFromPriorYear", "percentDiffFromPriorYear"].includes(normalized.showAs) && measure.sameDays === true && !normalized.from) normalized.sameDays = true;
				// A condition limiting the value to some rows. It names a column and an operator; a list of values is not allowed.
				const when = measure.when;
				if (when && typeof when === "object" && typeof when.column === "string" && when.column && typeof when.operator === "string" && when.operator && when.operator !== "in_list") {
					const text = (value) => (typeof value === "string" ? value.slice(0, 200) : "");
					normalized.when = { column: when.column.slice(0, 200), operator: when.operator, value: text(when.value) };
					if (text(when.valueTo)) normalized.when.valueTo = text(when.valueTo);
				}
				if (measure.decimals !== null && measure.decimals !== "" && Number.isInteger(Number(measure.decimals)) && Number(measure.decimals) >= 0 && Number(measure.decimals) <= 6) normalized.decimals = Number(measure.decimals);
				return normalized;
			}) : [];
		const rawRule = source.rowRule && typeof source.rowRule === "object" ? source.rowRule : null;
		const measureIndex = Number(rawRule?.measureIndex);
		const rowRule = Number.isInteger(measureIndex) && measureIndex >= 0 && measureIndex < measures.length ? {
			measureIndex,
			direction: rawRule.direction === "asc" ? "asc" : "desc",
			limit: Number.isInteger(Number(rawRule.limit)) && Number(rawRule.limit) >= 1 && Number(rawRule.limit) <= 100 ? Number(rawRule.limit) : 0,
			operator: ["", "greater_than", "greater_than_or_equal", "less_than", "less_than_or_equal"].includes(rawRule.operator) ? rawRule.operator : "",
			value: Number.isFinite(Number(rawRule.value)) ? Number(rawRule.value) : 0,
			// The row field ranked within its parents; none ranks whole rows.
			...(typeof rawRule.field === "string" && rows.includes(rawRule.field) ? { field: rawRule.field } : {}),
			// A Top N's rows shown the other way round than they were ranked.
			...(["asc", "desc"].includes(rawRule.shownDirection) ? { shownDirection: rawRule.shownDirection } : {}),
			// The rows it leaves out, added up as one Other row.
			...(rawRule.other === true ? { other: true } : {}),
		} : null;
		// The column the rows are sorted by (Sep 2026), when it is not the total:
		// it goes with the rule above, which holds the value and the direction.
		const columnSort = rowRule && source.columnSort && typeof source.columnSort === "object" && typeof source.columnSort.key === "string" && source.columnSort.key
			&& Number(source.columnSort.measureIndex) === rowRule.measureIndex && source.columnSort.direction === rowRule.direction
			? { key: source.columnSort.key, label: typeof source.columnSort.label === "string" ? source.columnSort.label : "", measureIndex: rowRule.measureIndex, direction: rowRule.direction } : null;
		const pivotFilters = Array.isArray(source.filters) ? source.filters
			.filter((filter) => filter && typeof filter.column === "string" && filter.column && typeof filter.operator === "string" && filter.operator)
			.slice(0, 10)
			.map((filter) => ({ column: filter.column, operator: filter.operator, value: String(filter.value ?? ""), ...(filter.valueTo ? { valueTo: String(filter.valueTo) } : {}) })) : [];
		return {
			rows,
			columns: columns.slice(0, Math.max(0, 6 - rows.length)),
			measures,
			...(rowRule ? { rowRule } : {}),
			...(pivotFilters.length ? { filters: pivotFilters } : {}),
			...(source.grandTotalRow === false ? { grandTotalRow: false } : {}),
			...(source.grandTotalColumn === false ? { grandTotalColumn: false } : {}),
			...(source.subtotals === false ? { subtotals: false } : {}),
			...(source.layout === "tabular" ? { layout: "tabular" } : {}),
			...(source.subtotalsAt === "bottom" ? { subtotalsAt: "bottom" } : {}),
			...(["line", "column"].includes(source.sparkline) ? { sparkline: source.sparkline } : {}),
			...(Number.isInteger(source.fiscalStart) && source.fiscalStart > 1 && source.fiscalStart <= 12 ? { fiscalStart: source.fiscalStart } : {}),
			...(source.wholePeriods === true ? { wholePeriods: true } : {}),
			...(source.wholePeriods === true && Number.isInteger(source.latestPeriods) && source.latestPeriods >= 1 && source.latestPeriods <= 120 ? { latestPeriods: source.latestPeriods } : {}),
			// Groups of fewer rows than this are hidden.
			...(Number.isInteger(source.hideBelow) && source.hideBelow >= 2 && source.hideBelow <= 1000 ? { hideBelow: source.hideBelow } : {}),
			...([1000, 2000, 5000, 10_000, 25_000, 100_000].includes(source.leafLimit) ? { leafLimit: source.leafLimit } : {}),
			...(source.labelSort === "asc" || source.labelSort === "desc" ? { labelSort: source.labelSort } : {}),
			...(columnSort ? { columnSort } : {}),
			...(source.flat === true ? { flat: true } : {}),
		};
	}

	// An entry for a column that is back in the order is left over from a
	// restriction since lifted, and is dropped.
	function withheldKept({ order, withheld }) {
		const listed = new Set(Array.isArray(order) ? order : []);
		const kept = (Array.isArray(withheld) ? withheld : []).filter((entry) => typeof entry?.key === "string" && !listed.has(entry.key)).slice(0, 100)
			.map((entry) => ({ key: entry.key, after: typeof entry.after === "string" ? entry.after : "", ...(Number.isFinite(entry.width) ? { width: entry.width } : {}), ...(entry.hidden === true ? { hidden: true } : {}) }));
		return kept.length ? { withheld: kept } : {};
	}

	// sortOrdersKept are the custom sort orders to save: none of a restricted
	// column's, or of one a table rule keeps out, as they list its values.
	function sortOrdersKept(source) {
		if (!source.sortOrders || typeof source.sortOrders !== "object") return {};
		const out = new Set([...(Array.isArray(source.restricted) ? source.restricted : []), ...(Array.isArray(source.withheld) ? source.withheld : []).map((entry) => entry?.key)]);
		const kept = Object.entries(source.sortOrders)
			.filter(([key, values]) => !out.has(key) && Array.isArray(values))
			.slice(0, 100)
			.map(([key, values]) => [key, values.filter((value) => typeof value === "string" && value.trim() && value.length <= 200).slice(0, 100)]);
		return kept.length ? { sortOrders: Object.fromEntries(kept) } : {};
	}

	function normalizeColumnLayout(layout) {
		const source = layout && typeof layout === "object" ? layout : {};
		return {
			order: Array.isArray(source.order) ? [...source.order] : [],
			hidden: Array.isArray(source.hidden) ? [...source.hidden] : [],
			pinned: Array.isArray(source.pinned) ? [...source.pinned] : [],
			widths: source.widths && typeof source.widths === "object" ? { ...source.widths } : {},
			// Column groups (the outline), kept only when there are some.
			...(Array.isArray(source.groups) && source.groups.length ? {
				groups: source.groups.filter((group) => group && Array.isArray(group.keys)).slice(0, 100).map((group) => ({
					id: typeof group.id === "string" ? group.id : "", keys: group.keys.filter((key) => typeof key === "string"), collapsed: group.collapsed === true,
				})),
			} : {}),
			// Restricted columns, kept only when there are some.
			...(Array.isArray(source.restricted) && source.restricted.some((key) => typeof key === "string") ? { restricted: [...new Set(source.restricted.filter((key) => typeof key === "string"))].slice(0, 1000) } : {}),
			// Where columns a table rule keeps out were, to come back to.
			...withheldKept(source),
			...sortOrdersKept(source),
		};
	}

	function normalizeView(view) {
		const { grouping, print: printSource, ...source } = view && typeof view === "object" ? view : {};
		const print = normalizePrint(printSource);
		const pageSize = [100, 250, 500].includes(Number(source.pageSize)) ? Number(source.pageSize) : 250;
		// A whole percentage from 50 to 200, as zoom-model.js keeps it.
		const zoom = Math.round(Number(source.zoom));
		let pivot = normalizePivot(source.pivot);
		if (!pivot.measures.length || !(pivot.rows.length || pivot.columns.length)) {
			const migrated = normalizePivot(groupingAsPivot(grouping));
			if (migrated.rows.length && migrated.measures.length) pivot = migrated;
		}
		return {
			...defaultWorksheetView(),
			...source,
			direction: source.direction === "desc" ? "desc" : "asc",
			thenBy: normalizeThenBy(source.thenBy, source.sort),
			searchColumns: Array.isArray(source.searchColumns) ? [...new Set(source.searchColumns.filter((key) => typeof key === "string" && key))].slice(0, 16) : [],
			filters: Array.isArray(source.filters) ? source.filters.map((filter) => ({ ...filter })) : [],
			unique: source.unique === true,
			pivot,
			pageSize,
			zoom: Number.isFinite(zoom) && zoom >= 50 && zoom <= 200 ? zoom : 100,
			...(print ? { print } : {}),
		};
	}

	// normalizePrint keeps a worksheet's page setup (the settings print-model.js
	// offers that differ from its defaults), or null when there are none.
	function normalizePrint(source) {
		if (!source || typeof source !== "object") return null;
		const kept = {
			...(["a4", "legal"].includes(source.paper) ? { paper: source.paper } : {}),
			...(["portrait", "landscape"].includes(source.orientation) ? { orientation: source.orientation } : {}),
			...(["actual", "page"].includes(source.fit) ? { fit: source.fit } : {}),
			...(source.headings === false ? { headings: false } : {}),
			...(source.gridlines === false ? { gridlines: false } : {}),
			...(source.rowNumbers === true ? { rowNumbers: true } : {}),
			...(source.title === false ? { title: false } : {}),
			...(source.charts === false ? { charts: false } : {}),
		};
		return Object.keys(kept).length ? kept : null;
	}

	// normalizeSavedViewShapes keeps the named views shaped { id, name,
	// definition }, at most twenty.
	function normalizeSavedViewShapes(source) {
		if (!Array.isArray(source)) return [];
		return source
			.filter((view) => view && typeof view.id === "string" && view.id && typeof view.name === "string" && view.name.trim() && view.definition && typeof view.definition === "object" && !Array.isArray(view.definition))
			.slice(0, 20)
			.map((view) => ({ id: view.id, name: view.name, definition: structuredClone(view.definition) }));
	}

	// validAutoRefresh keeps only the refresh intervals the control offers (minutes).
	function validAutoRefresh(value) {
		return [5, 15, 30, 60].includes(Number(value)) ? Number(value) : 0;
	}

	// validAsOf keeps a pinned time only when it is a real date and time.
	function validAsOf(value) {
		return typeof value === "string" && value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : "";
	}

	function connectedTableName(source, index) {
		const parts = String(source || "").split(".").filter(Boolean);
		return parts.at(-1) || `Connected table ${index}`;
	}

	function createConnectedTable(index = 1, idFactory = defaultID) {
		return {
			id: idFactory(),
			type: "connectedTable",
			name: `Connected table ${index}`,
			anchor: { row: 1, column: 1 },
			source: "",
			connection: "",
			asOf: "",
			autoRefreshMinutes: 0,
			columnLayout: emptyColumnLayout(),
			view: defaultWorksheetView(),
			formulas: {},
			values: {},
			formats: {},
			notes: {},
			conditionalFormats: [],
			validations: [],
			calculatedColumns: [],
			names: [],
			savedViews: [],
			lastRefreshedAt: "",
			lastQueryId: "",
			followsWorksheetId: "",
			followPaused: false,
			pivotSheet: false,
			pivotBuiltOver: null,
			pivotCollapsed: [],
			lastElapsedMS: null,
			runtime: null,
		};
	}

	function createWorksheet(index = 1, idFactory = defaultID) {
		const table = createConnectedTable(1, idFactory);
		return {
			id: idFactory(),
			name: `Worksheet ${index}`,
			cells: {},
			objects: [table],
			activeObjectId: table.id,
		};
	}

	// normalizeCollapsed keeps the keys of the pivot groups that are closed, as
	// many as a workbook needs.
	function normalizeCollapsed(keys) {
		return Array.isArray(keys) ? keys.filter((key) => typeof key === "string" && key.length <= 1000).slice(0, 1000) : [];
	}

	function createDetailWorksheet(options = {}, idFactory = defaultID) {
		const sheet = createWorksheet(options.index || 1, idFactory);
		const table = connectedTableForWorksheet(sheet);
		sheet.name = typeof options.name === "string" && options.name.trim() ? options.name.trim().slice(0, 60) : sheet.name;
		table.name = typeof options.tableName === "string" && options.tableName.trim() ? options.tableName.trim() : table.name;
		table.source = typeof options.source === "string" ? options.source : "";
		// A worksheet made from another one reads from the same connection.
		table.connection = typeof options.connection === "string" ? options.connection : "";
		table.asOf = validAsOf(options.asOf);
		table.autoRefreshMinutes = validAutoRefresh(options.autoRefreshMinutes);
		table.columnLayout = normalizeColumnLayout(options.columnLayout);
		table.view = normalizeView({ ...(options.view || {}), pivot: { rows: [], columns: [], measures: [] } });
		table.formulas = {};
		table.values = {};
		table.formats = {};
		table.notes = {};
		table.conditionalFormats = Array.isArray(options.conditionalFormats) ? options.conditionalFormats.map((rule) => ({ ...rule })) : [];
		table.validations = Array.isArray(options.validations) ? options.validations.map((rule) => structuredClone(rule)) : [];
		table.calculatedColumns = Array.isArray(options.calculatedColumns) ? options.calculatedColumns.map((column) => ({ ...column })) : [];
		table.followsWorksheetId = typeof options.followsWorksheetId === "string" ? options.followsWorksheetId : "";
		// A worksheet made to hold a pivot shows the pivot, or a prompt to build one, never its rows.
		table.pivotSheet = options.pivotSheet === true;
		return sheet;
	}

	function normalizeNoteShapes(notes) {
		if (!notes || typeof notes !== "object" || Array.isArray(notes)) return {};
		const kept = {};
		for (const [key, note] of Object.entries(notes)) {
			if (typeof note === "string") {
				if (note.trim()) kept[key] = note.slice(0, 2000);
				continue;
			}
			if (!note || typeof note !== "object" || typeof note.text !== "string" || !note.text.trim()) continue;
			kept[key] = {
				text: note.text.slice(0, 2000),
				owner: typeof note.owner === "string" ? note.owner.slice(0, 60) : "",
				status: note.status === "done" ? "done" : "open",
				// When it is due, a date as YYYY-MM-DD (checked where used).
				...(typeof note.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(note.due) ? { due: note.due } : {}),
				// Which row it is about in words, and the sort, filters and search
				// its row is counted in (checked where used, as saved views are).
				...(typeof note.about === "string" && note.about.trim() ? { about: note.about.slice(0, 160) } : {}),
				...(note.view && typeof note.view === "object" && !Array.isArray(note.view) ? { view: structuredClone(note.view) } : {}),
				...(Number.isInteger(note.at) && note.at >= 1 ? { at: note.at } : {}),
			};
		}
		return kept;
	}

	// normalizeLeftOut keeps what a restriction took out of a pivot
	// (pivot-put-back.js): the pivot and its charts' settings before and after.
	function normalizeLeftOut(source) {
		const side = (part) => (part && typeof part === "object" && part.pivot && typeof part.pivot === "object" ? {
			pivot: normalizePivot(part.pivot),
			charts: (Array.isArray(part.charts) ? part.charts : []).filter((chart) => chart && typeof chart.id === "string" && chart.config && typeof chart.config === "object" && !Array.isArray(chart.config)).slice(0, 50)
				.map((chart) => ({ id: chart.id, title: typeof chart.title === "string" ? chart.title.slice(0, 120) : "", config: structuredClone(chart.config) })),
		} : null);
		const before = side(source?.before);
		const after = side(source?.after);
		return before && after ? { pivotLeftOut: { before, after } } : {};
	}

	// normalizeWaits keeps that a pivot waits for Update since a restriction
	// was made or lifted, and the columns' names.
	function normalizeWaits(source) {
		const columns = Array.isArray(source?.columns) ? source.columns.filter((name) => typeof name === "string" && name).slice(0, 20).map((name) => name.slice(0, 200)) : [];
		return columns.length ? { pivotWaits: { lifted: source.lifted === true, columns } } : {};
	}

	// normalizeScope keeps the search and filters a pivot was built over, or null.
	function normalizeScope(source) {
		if (!source || typeof source !== "object" || Array.isArray(source)) return null;
		const { search, searchColumns, filters } = normalizeView(source);
		return { search: typeof search === "string" ? search : "", searchColumns, filters };
	}

	// builtOverOther says a table's pivot was built over other rows than its view
	// now keeps, so it is out of date. Only then is that saved: a pivot built over
	// its view's own rows is what a workbook without it says.
	function builtOverOther(object) {
		const built = normalizeScope(object.pivotBuiltOver);
		return Boolean(built) && JSON.stringify(built) !== JSON.stringify(normalizeScope(object.view || {}));
	}

	// keptFilters puts back the filters a pivot was built with. Earlier versions
	// gave a pivot its data sheet's filters whenever those changed, and marked it
	// out of date; it keeps its own now, so its figures stay as they were. One
	// whose own filters were changed (followPaused) waits for Update as before.
	function keptFilters(view, source) {
		const built = normalizeScope(source.pivotBuiltOver);
		const pivot = view.pivot || {};
		if (!built || !source.followsWorksheetId || source.followPaused === true || !pivot.measures?.length || !(pivot.rows?.length || pivot.columns?.length)) return view;
		return { ...view, filters: built.filters };
	}

	function normalizeConnectedTable(object, index, idFactory) {
		const source = object && typeof object === "object" ? object : {};
		const sourceIdentifier = typeof source.source === "string" ? source.source : "";
		return {
			id: typeof source.id === "string" && source.id ? source.id : idFactory(),
			type: "connectedTable",
			name: typeof source.name === "string" && source.name.trim() ? source.name.trim() : connectedTableName(sourceIdentifier, index),
			anchor: {
				row: Math.max(1, Number(source.anchor?.row) || 1),
				column: Math.max(1, Number(source.anchor?.column) || 1),
			},
			source: sourceIdentifier,
			connection: typeof source.connection === "string" ? source.connection : "",
			asOf: validAsOf(source.asOf),
			autoRefreshMinutes: validAutoRefresh(source.autoRefreshMinutes),
			columnLayout: normalizeColumnLayout(source.columnLayout),
			view: keptFilters(normalizeView(source.view), source),
			formulas: source.formulas && typeof source.formulas === "object" && !Array.isArray(source.formulas) ? { ...source.formulas } : {},
			values: source.values && typeof source.values === "object" && !Array.isArray(source.values) ? { ...source.values } : {},
			formats: source.formats && typeof source.formats === "object" && !Array.isArray(source.formats) ? { ...source.formats } : {},
			// Cell notes: their text (at most 2,000 characters), or { text, owner, status }
			// for one that names who follows it up, is done, or keeps its row (about, view).
			notes: normalizeNoteShapes(source.notes),
			// Rules are fully checked where they are used; here only their shape and number.
			conditionalFormats: Array.isArray(source.conditionalFormats) ? source.conditionalFormats.filter((rule) => rule && typeof rule === "object" && !Array.isArray(rule)).slice(0, 20).map((rule) => ({ ...rule })) : [],
			calculatedColumns: Array.isArray(source.calculatedColumns) ? source.calculatedColumns.map((column) => ({ ...column })) : [],
			// Validation rules are fully checked where they are used; here only their shape and number.
			validations: Array.isArray(source.validations) ? source.validations.filter((rule) => rule && typeof rule === "object" && !Array.isArray(rule) && typeof rule.column === "string").slice(0, 200).map((rule) => structuredClone(rule)) : [],
			// Names are fully checked where they are used; here only their shape and number.
			names: Array.isArray(source.names) ? source.names.filter((entry) => typeof entry?.name === "string" && typeof entry?.reference === "string").slice(0, 200).map((entry) => ({ name: entry.name, reference: entry.reference, ...(entry.columns && typeof entry.columns === "object" ? { columns: { start: entry.columns.start, end: entry.columns.end } } : {}) })) : [],
			// Named views are fully checked where they are used (saved-views-model.js); here only their shape and number.
			savedViews: normalizeSavedViewShapes(source.savedViews),
			lastRefreshedAt: typeof source.lastRefreshedAt === "string" ? source.lastRefreshedAt : "",
			lastQueryId: typeof source.lastQueryId === "string" ? source.lastQueryId : "",
			followsWorksheetId: typeof source.followsWorksheetId === "string" ? source.followsWorksheetId : "",
			followPaused: source.followPaused === true,
			pivotSheet: source.pivotSheet === true,
			pivotBuiltOver: normalizeScope(source.pivotBuiltOver),
			pivotCollapsed: normalizeCollapsed(source.pivotCollapsed),
			...normalizeLeftOut(source.pivotLeftOut),
			...normalizeWaits(source.pivotWaits),
			lastElapsedMS: source.lastElapsedMS !== null && source.lastElapsedMS !== "" && Number.isFinite(Number(source.lastElapsedMS)) ? Number(source.lastElapsedMS) : null,
			runtime: null,
		};
	}

	function migrateLegacyWorksheet(sheet, index, idFactory) {
		const legacy = sheet && typeof sheet === "object" ? sheet : {};
		const table = normalizeConnectedTable({
			id: idFactory(),
			name: connectedTableName(legacy.source, 1),
			anchor: { row: 1, column: 1 },
			source: legacy.source,
			columnLayout: legacy.columnLayout,
			view: legacy.view,
			formulas: legacy.formulas,
			values: legacy.values,
			formats: legacy.formats,
			calculatedColumns: [],
		}, 1, idFactory);
		return {
			id: typeof legacy.id === "string" && legacy.id ? legacy.id : idFactory(),
			name: typeof legacy.name === "string" && legacy.name.trim() ? legacy.name.trim() : `Worksheet ${index}`,
			cells: {},
			objects: [table],
			activeObjectId: table.id,
		};
	}

	function normalizeAnalysisObject(object, index, idFactory) {
		const source = object && typeof object === "object" ? object : {};
		const type = typeof source.type === "string" && source.type && source.type !== "connectedTable" ? source.type : "analysisObject";
		if (type === "chart") {
			const chartType = ["bar", "horizontal_bar", "stacked_bar", "line", "pie", "donut", "scatter", "kpi", "waterfall"].includes(source.config?.type) ? source.config.type : "bar";
			return {
				id: typeof source.id === "string" && source.id ? source.id : idFactory(),
				type: "chart",
				name: typeof source.name === "string" && source.name.trim() ? source.name.trim().slice(0, 80) : `Chart ${index}`,
				title: typeof source.title === "string" ? source.title.trim().slice(0, 120) : "",
				anchor: {
					x: Math.max(0, Math.min(10000, Number(source.anchor?.x) || 0)),
					y: Math.max(0, Math.min(10000, Number(source.anchor?.y) || 0)),
				},
				size: {
					width: Math.max(320, Math.min(1600, Number(source.size?.width) || 640)),
					height: Math.max(220, Math.min(1000, Number(source.size?.height) || 360)),
				},
				sourceObjectId: typeof source.sourceObjectId === "string" ? source.sourceObjectId : "",
				config: {
					...(source.config && typeof source.config === "object" && !Array.isArray(source.config) ? source.config : {}),
					type: chartType,
					measureIndex: Math.max(0, Math.floor(Number(source.config?.measureIndex) || 0)),
					showLegend: source.config?.showLegend !== false,
					showLabels: source.config?.showLabels === true,
				},
				runtime: null,
			};
		}
		return {
			id: typeof source.id === "string" && source.id ? source.id : idFactory(),
			type,
			name: typeof source.name === "string" && source.name.trim() ? source.name.trim() : `Analysis ${index}`,
			anchor: {
				row: Math.max(1, Number(source.anchor?.row) || 1),
				column: Math.max(1, Number(source.anchor?.column) || 1),
			},
			sourceObjectId: typeof source.sourceObjectId === "string" ? source.sourceObjectId : "",
			config: source.config && typeof source.config === "object" && !Array.isArray(source.config) ? { ...source.config } : {},
			runtime: null,
		};
	}

	function normalizeWorksheet(sheet, index, idFactory) {
		const source = sheet && typeof sheet === "object" ? sheet : {};
		const objects = Array.isArray(source.objects)
			? source.objects.map((object, objectIndex) => object?.type === "connectedTable"
				? normalizeConnectedTable(object, objectIndex + 1, idFactory)
				: normalizeAnalysisObject(object, objectIndex + 1, idFactory))
			: [];
		let connectedTables = objects.filter((object) => object.type === "connectedTable");
		if (!connectedTables.length) {
			const table = createConnectedTable(1, idFactory);
			objects.unshift(table);
			connectedTables = [table];
		}
		const activeObjectId = connectedTables.some((object) => object.id === source.activeObjectId)
			? source.activeObjectId
			: connectedTables[0].id;
		return {
			id: typeof source.id === "string" && source.id ? source.id : idFactory(),
			name: typeof source.name === "string" && source.name.trim() ? source.name.trim() : `Worksheet ${index}`,
			cells: source.cells && typeof source.cells === "object" && !Array.isArray(source.cells) ? { ...source.cells } : {},
			objects,
			activeObjectId,
			chartDock: normalizeChartDock(source.chartDock),
			// Protected against accidental changes, with what is still allowed. The same
			// rule as normalizeProtection in protection-model.js, which this classic
			// script cannot import.
			...(source.protection && typeof source.protection === "object" ? { protection: { formats: source.protection.formats === true, calculated: source.protection.calculated === true } } : {}),
		};
	}

	// normalizeChartDock keeps the chart dock's collapsed state and dragged height
	// (0 means the default height) within what the dock can show.
	function normalizeChartDock(dock) {
		const height = Number(dock?.height);
		return {
			collapsed: dock?.collapsed === true,
			height: Number.isFinite(height) && height >= 120 && height <= 2000 ? Math.round(height) : 0,
		};
	}

	function normalizeWorkbook(input, idFactory = defaultID) {
		const source = input && typeof input === "object" ? input : {};
		const hasObjectModel = source.worksheets?.some?.((sheet) => Array.isArray(sheet?.objects));
		const legacy = source.version !== WORKBOOK_VERSION && !hasObjectModel;
		let worksheets = Array.isArray(source.worksheets)
			? source.worksheets.map((sheet, index) => legacy ? migrateLegacyWorksheet(sheet, index + 1, idFactory) : normalizeWorksheet(sheet, index + 1, idFactory))
			: [];
		if (!worksheets.length) worksheets = [createWorksheet(1, idFactory)];
		const requestedActiveId = legacy ? source.activeId : source.activeWorksheetId;
		const activeWorksheetId = worksheets.some((sheet) => sheet.id === requestedActiveId)
			? requestedActiveId
			: worksheets[0].id;
		return { version: WORKBOOK_VERSION, activeWorksheetId, worksheets };
	}

	function connectedTableForWorksheet(sheet) {
		if (!sheet?.objects?.length) return null;
		return sheet.objects.find((object) => object.type === "connectedTable" && object.id === sheet.activeObjectId)
			|| sheet.objects.find((object) => object.type === "connectedTable")
			|| null;
	}

	// keptFormulas is a table's formulas as they are stored. On a blank sheet,
	// whose rows never move, a range is where it says: the lists of its cells
	// that older workbooks hold are left out, as they can outgrow the storage.
	function keptFormulas(table) {
		const formulas = table.formulas || {};
		if (table.source !== "gridline:sheet") return { ...formulas };
		return Object.fromEntries(Object.entries(formulas).map(([key, formula]) => [key, formula?.ranges && Object.keys(formula.ranges).length ? { ...formula, ranges: {} } : formula]));
	}

	// `shared` hands on the cells' own stores, not copies, for a caller that
	// writes them out at once: copying a large pasted sheet takes a while.
	function serializeWorkbook(workbook, { shared = false } = {}) {
		const cells = (store) => (shared && store ? store : { ...(store || {}) });
		return {
			version: WORKBOOK_VERSION,
			activeWorksheetId: workbook.activeWorksheetId,
			worksheets: workbook.worksheets.map((sheet) => ({
				id: sheet.id,
				name: sheet.name,
				cells: { ...(sheet.cells || {}) },
				activeObjectId: sheet.activeObjectId,
				chartDock: normalizeChartDock(sheet.chartDock),
				...(sheet.protection && typeof sheet.protection === "object" ? { protection: { formats: sheet.protection.formats === true, calculated: sheet.protection.calculated === true } } : {}),
				objects: (sheet.objects || []).map((object) => object.type === "connectedTable" ? {
						id: object.id,
						type: "connectedTable",
						name: object.name,
						anchor: { ...object.anchor },
						source: object.source,
						connection: typeof object.connection === "string" ? object.connection : "",
						asOf: validAsOf(object.asOf),
						autoRefreshMinutes: validAutoRefresh(object.autoRefreshMinutes),
						columnLayout: normalizeColumnLayout(object.columnLayout),
						view: normalizeView(object.view),
						formulas: keptFormulas(object),
						values: cells(object.values),
						formats: cells(object.formats),
						notes: cells(object.notes),
						conditionalFormats: (object.conditionalFormats || []).map((rule) => ({ ...rule })),
						validations: (object.validations || []).map((rule) => structuredClone(rule)),
						calculatedColumns: (object.calculatedColumns || []).map((column) => ({ ...column })),
						names: (object.names || []).map((entry) => ({ ...entry })),
						savedViews: normalizeSavedViewShapes(object.savedViews),
						lastRefreshedAt: object.lastRefreshedAt || "",
						lastQueryId: object.lastQueryId || "",
						followsWorksheetId: object.followsWorksheetId || "",
						followPaused: object.followPaused === true,
						pivotSheet: object.pivotSheet === true,
						...normalizeLeftOut(object.pivotLeftOut),
						...normalizeWaits(object.pivotWaits),
						...(builtOverOther(object) ? { pivotBuiltOver: normalizeScope(object.pivotBuiltOver) } : {}),
						...(object.pivotCollapsed?.length ? { pivotCollapsed: normalizeCollapsed(object.pivotCollapsed) } : {}),
						lastElapsedMS: object.lastElapsedMS !== null && object.lastElapsedMS !== "" && Number.isFinite(Number(object.lastElapsedMS)) ? Number(object.lastElapsedMS) : null,
					} : object.type === "chart" ? {
						id: object.id,
						type: "chart",
						name: object.name,
						title: object.title || "",
						anchor: { ...object.anchor },
						size: { ...object.size },
						sourceObjectId: object.sourceObjectId || "",
						config: { ...(object.config || {}) },
					} : {
						id: object.id,
						type: object.type,
						name: object.name,
						anchor: { ...object.anchor },
						sourceObjectId: object.sourceObjectId || "",
						config: { ...(object.config || {}) },
					}),
			})),
		};
	}

	// A workbook file is the serialized workbook (definitions, layouts, formulas,
	// edited cells, formats, charts) in a labelled envelope. It never holds query
	// results or credentials; opening it re-queries as the person who opens it.
	const FILE_FORMAT = "gridline-workbook";

	function workbookToFileText(workbook, now = new Date()) {
		return JSON.stringify({ format: FILE_FORMAT, version: WORKBOOK_VERSION, savedAt: now.toISOString(), workbook: serializeWorkbook(workbook) }, null, 1);
	}

	// workbookFromFileText reads a workbook file. It throws an Error with a
	// message fit to show when the text is not a usable workbook.
	function workbookFromFileText(text, idFactory = defaultID) {
		let file;
		try {
			file = JSON.parse(String(text));
		} catch {
			throw new Error("This file is not a Gridline workbook.");
		}
		if (!file || file.format !== FILE_FORMAT || !file.workbook || typeof file.workbook !== "object") throw new Error("This file is not a Gridline workbook.");
		if (!Number.isInteger(file.version) || file.version > WORKBOOK_VERSION) throw new Error("This workbook was made with a newer version of Gridline. Update the app to open it.");
		return normalizeWorkbook(file.workbook, idFactory);
	}

	return {
		FILE_FORMAT,
		WORKBOOK_VERSION,
		connectedTableForWorksheet,
		createConnectedTable,
		createDetailWorksheet,
		createWorksheet,
		defaultWorksheetView,
		emptyColumnLayout,
		normalizePivot,
		normalizeWorkbook,
		serializeWorkbook,
		workbookFromFileText,
		workbookToFileText,
	};
});
