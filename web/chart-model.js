(function initializeChartModel(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineCharts = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function chartModelFactory() {
	"use strict";

	const chartTypes = new Set(["bar", "horizontal_bar", "stacked_bar", "line", "pie", "donut", "scatter", "kpi", "waterfall"]);
	// Charts that draw more than one value as series of their own.
	const multipleValueTypes = new Set(["bar", "horizontal_bar", "stacked_bar", "line"]);
	const maximumAlsoMeasures = 3;
	// A chart of cells may name every column of a sheet; it draws the first
	// eight series, or all of them along the axis once switched.
	const maximumAlsoColumns = 100;
	// Charts whose extra values may be measured on a second axis at the right.
	const secondaryAxisTypes = new Set(["bar", "line"]);
	// Charts with a value axis, which a target line can cross.
	const targetTypes = new Set(["bar", "horizontal_bar", "stacked_bar", "line"]);
	// Charts with categories along an axis and series beside them can swap the two.
	const switchTypes = new Set(["bar", "horizontal_bar", "stacked_bar", "line"]);
	// Charts whose value axis runs up the side, which can be given fixed bounds.
	const axisBoundTypes = new Set(["bar", "stacked_bar", "line"]);
	// Charts with a category axis along the bottom and a value axis up the
	// left, each of which may carry a title.
	const axisTitleTypes = new Set(["bar", "stacked_bar", "line", "waterfall"]);
	// Charts a straight trendline is drawn over, one for each series.
	const trendTypes = new Set(["bar", "line"]);
	// The palettes beside the standard one, and the colours one series can take
	// by name (styles.css holds their values for each theme).
	const chartPaletteNames = ["cool", "warm", "blues"];
	const chartSeriesColors = ["blue", "orange", "teal", "amber", "pink", "green", "violet", "red", "grey"];
	// A palette has eight colours; how many series a chart remembers colours for,
	// and how much of a name.
	const paletteSize = 8;
	const maximumSeriesColors = 40;
	const maximumSeriesName = 200;
	const maximumAxisTitle = 60;
	const axisTitle = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maximumAxisTitle) : "");
	const finiteOrNull = (value) => (value !== null && value !== "" && value !== undefined && Number.isFinite(Number(value)) ? Number(value) : null);

	function clamp(value, minimum, maximum, fallback) {
		const number = Number(value);
		return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback;
	}

	function normalizeChartConfig(config, measureCount = Number.MAX_SAFE_INTEGER) {
		const source = config && typeof config === "object" ? config : {};
		const cells = chartCells(source.cells);
		const mostAlso = cells ? maximumAlsoColumns : maximumAlsoMeasures;
		const lastMeasure = Math.max(0, measureCount - 1);
		const measureIndex = Math.floor(clamp(source.measureIndex, 0, lastMeasure, 0));
		// A scatter chart plots a second value up the vertical axis.
		const yMeasureIndex = Math.floor(clamp(source.yMeasureIndex, 0, lastMeasure, Math.min(1, lastMeasure)));
		// Up to three more values drawn beside the first (actual and its moving
		// average), each its own series; on a bar chart they may be drawn as lines.
		const alsoMeasures = [...new Set((Array.isArray(source.alsoMeasures) ? source.alsoMeasures : [])
			.map(Number).filter((index) => Number.isInteger(index) && index >= 0 && index <= lastMeasure && index !== measureIndex))].slice(0, mostAlso);
		return {
			// The cells of its sheet it plots; without them it draws the pivot.
			...(cells ? { cells } : {}),
			type: chartTypes.has(source.type) ? source.type : "bar",
			// A line chart may fill the space under its lines (an area chart).
			...(source.type === "line" && source.area === true ? { area: true } : {}),
			measureIndex,
			yMeasureIndex,
			...(alsoMeasures.length ? { alsoMeasures } : {}),
			...(alsoMeasures.length && source.alsoAs === "line" ? { alsoAs: "line" } : {}),
			// The extra values on their own scale at the right, as a percentage
			// beside dollars needs; off unless chosen.
			...(alsoMeasures.length && source.secondaryAxis === true && secondaryAxisTypes.has(source.type) ? { secondaryAxis: true } : {}),
			showLegend: source.showLegend !== false,
			showLabels: source.showLabels === true,
			// The rows kept without the pivot's Other row ("the top 5", not "and the rest").
			...(source.leaveOutOther === true ? { leaveOutOther: true } : {}),
			// The chart says so. Charts made before it could keep as they were.
			...(source.leaveOutOther === true && source.otherNoted === true ? { otherNoted: true } : {}),
			// "value" orders bars and slices largest first; otherwise the pivot's order.
			...(source.sort === "value" ? { sort: "value" } : {}),
			...(source.showTable === true ? { showTable: true } : {}),
			// Which pivot values the chart plots, by identity (see resolveMeasures).
			...(source.measureKeys && typeof source.measureKeys === "object" && typeof source.measureKeys.value === "string" ? { measureKeys: {
				value: source.measureKeys.value.slice(0, 2000),
				y: typeof source.measureKeys.y === "string" ? source.measureKeys.y.slice(0, 2000) : "",
				also: (Array.isArray(source.measureKeys.also) ? source.measureKeys.also : []).filter((key) => typeof key === "string").slice(0, mostAlso).map((key) => key.slice(0, 2000)),
			} } : {}),
			// A target line across the plot at one amount, such as a quota.
			...(targetTypes.has(source.type) && source.target !== null && source.target !== "" && Number.isFinite(Number(source.target)) ? { target: Number(source.target) } : {}),
			// Bars at or above the target in one colour and those below it in another.
			...(["bar", "horizontal_bar"].includes(source.type) && source.targetColors === true && source.target !== null && source.target !== "" && Number.isFinite(Number(source.target)) ? { targetColors: true } : {}),
			// The vertical axis's bounds, when set by hand; otherwise worked out.
			...axisBounds(source),
			// Titles under the categories and beside the values.
			...(axisTitleTypes.has(source.type) && axisTitle(source.xTitle) ? { xTitle: axisTitle(source.xTitle) } : {}),
			...(axisTitleTypes.has(source.type) && axisTitle(source.yTitle) ? { yTitle: axisTitle(source.yTitle) } : {}),
			// The right-hand axis's own title and bounds, while there is one.
			...(alsoMeasures.length && source.secondaryAxis === true && secondaryAxisTypes.has(source.type) ? rightAxis(source) : {}),
			...(trendTypes.has(source.type) && source.trendline === true ? { trendline: true } : {}),
			...seriesColours(source),
			// The pivot's columns along the axis and its rows as the series.
			...(switchTypes.has(source.type) && source.switched === true ? { switched: true } : {}),
			// A waterfall whose first row is a starting balance, not a change.
			...(source.type === "waterfall" && source.waterfallStart === true ? { waterfallStart: true } : {}),
		};
	}

	// chartCells is where a chart of cells reads: row numbers and the keys of the
	// columns that name its categories and hold its values (see
	// web/app/cell-chart-model.js), named when its series are called what the
	// table's columns are; null for anything else.
	function chartCells(cells) {
		if (!cells || typeof cells !== "object") return null;
		const keys = (list) => [...new Set((Array.isArray(list) ? list : []).filter((key) => typeof key === "string" && key && key.length <= 300))].slice(0, 100);
		const [first, last] = [cells.first, cells.last].map(Number);
		const values = keys(cells.values);
		if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last > 1000000 || !values.length) return null;
		return { first, last, header: cells.header === true, ...(cells.named === true ? { named: true } : {}), categories: keys(cells.categories).filter((key) => !values.includes(key)), values };
	}

	// chartColor is one saved colour: a name of the list, or a colour of its own
	// as #rrggbb. Anything else is none.
	function chartColor(value) {
		const text = typeof value === "string" ? value.trim().toLowerCase() : "";
		if (chartSeriesColors.includes(text)) return text;
		const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text)?.[1];
		return hex ? `#${hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex}` : "";
	}

	const seriesName = (value) => String(value ?? "").slice(0, maximumSeriesName);

	// seriesColours are the palette and what the chart remembers of its series
	// (or slices) by name: the colour chosen for one, and the palette place it
	// has, so leaving one out of the pivot does not recolour the others. Charts
	// saved before kept a list of colours by place; nameColors names them.
	function seriesColours(source) {
		const palette = chartPaletteNames.includes(source.palette) ? { palette: source.palette } : {};
		const saved = Array.isArray(source.seriesColors) ? source.seriesColors : [];
		if (saved.every((item) => typeof item === "string")) {
			const own = saved.slice(0, paletteSize).map(chartColor);
			while (own.length && !own.at(-1)) own.pop();
			return { ...palette, ...(own.length ? { seriesColors: own } : {}) };
		}
		const seen = new Set();
		const own = saved.flatMap((item) => {
			const name = item && typeof item === "object" && typeof item.name === "string" ? seriesName(item.name) : "";
			const color = chartColor(item?.color);
			const place = Number.isInteger(item?.place) && item.place >= 0 && item.place < paletteSize ? item.place : null;
			if (!name || seen.has(name) || (!color && place === null)) return [];
			seen.add(name);
			return [{ name, ...(color ? { color } : {}), ...(place !== null ? { place } : {}) }];
		}).slice(0, maximumSeriesColors);
		return { ...palette, ...(own.length ? { seriesColors: own } : {}) };
	}

	// colorsFor gives each of a chart's series (or slices) its place in the
	// palette and its own colour, if it has one: a series the chart remembers
	// keeps its place, and a new one takes its place in the list, or the first
	// one free. Past the palette (place 8 and on) series share a neutral.
	// The file and the email do the same (chartColours in internal/server).
	function colorsFor(names, saved) {
		const legacy = Array.isArray(saved) && saved.every((item) => typeof item === "string");
		const known = new Map((legacy || !Array.isArray(saved) ? [] : saved).map((item) => [item.name, item]));
		const taken = new Set();
		const places = names.map((name) => {
			const place = known.get(seriesName(name))?.place;
			if (!Number.isInteger(place) || taken.has(place)) return null;
			taken.add(place);
			return place;
		});
		return names.map((name, index) => {
			let place = places[index];
			if (place === null) {
				place = index;
				if (taken.has(place) || place >= paletteSize) place = Array.from({ length: paletteSize }, (_, at) => at).find((at) => !taken.has(at)) ?? Math.max(index, paletteSize);
				taken.add(place);
			}
			const color = legacy ? chartColor(saved[index]) : known.get(seriesName(name))?.color || "";
			return { name: seriesName(name), place, ...(color ? { color } : {}) };
		});
	}

	// rememberColors are a chart's saved colours with those of the series it now
	// draws, the latest drawn first, so the ones long gone are dropped first
	// when there are too many. A single series without a colour of its own is
	// not remembered: it has no others to be told from.
	function rememberColors(saved, drawn) {
		const before = Array.isArray(saved) ? saved.filter((item) => item && typeof item === "object") : [];
		const same = before.length === (saved?.length || 0) ? saved : before;
		const known = new Set(before.map((item) => item.name));
		if (drawn.length < 2 && !drawn.some((item) => item.color || known.has(item.name))) return same;
		const now = drawn.filter((item) => item.color || item.place < paletteSize).map(({ name, place, color }) => ({ name, ...(color ? { color } : {}), ...(place < paletteSize ? { place } : {}) }));
		if (now.every((item) => before.some((old) => old.name === item.name && old.color === item.color && old.place === item.place))) return same;
		const names = new Set(now.map((item) => item.name));
		const gone = before.filter((item) => !names.has(item.name));
		// A colour chosen by hand outlives a place in the palette.
		return [...now, ...gone.filter((item) => item.color), ...gone.filter((item) => !item.color)].slice(0, maximumSeriesColors);
	}

	// renamedColors are a chart's saved colours after pivot values were given
	// other names (`renames`, old name to new): a series named for a value, alone
	// or after its column (West · Revenue), keeps its colour and place.
	function renamedColors(saved, renames) {
		if (!Array.isArray(saved) || !renames.size) return saved;
		const after = (name) => {
			if (renames.has(name)) return renames.get(name);
			const old = [...renames.keys()].find((value) => name.endsWith(` · ${value}`));
			return old === undefined ? name : name.slice(0, name.length - old.length) + renames.get(old);
		};
		const moved = saved.map((item) => (typeof item?.name === "string" ? { ...item, name: seriesName(after(item.name)) } : item));
		// The one renamed wins over what was remembered under its new name.
		const changed = new Set(moved.filter((item, index) => item?.name !== saved[index]?.name).map((item) => item.name));
		if (!changed.size) return saved;
		return moved.filter((item, index) => item?.name !== saved[index]?.name || !changed.has(item?.name));
	}

	function rightAxis(source) {
		const bounds = axisBounds({ type: source.type, axisMin: source.rightMin, axisMax: source.rightMax });
		return {
			...(axisTitle(source.rightTitle) ? { rightTitle: axisTitle(source.rightTitle) } : {}),
			...(bounds.axisMin !== undefined ? { rightMin: bounds.axisMin } : {}),
			...(bounds.axisMax !== undefined ? { rightMax: bounds.axisMax } : {}),
		};
	}

	// axisBounds is the minimum and maximum set for a chart's vertical axis.
	// A pair that leaves no room (a minimum at or above the maximum) is dropped.
	function axisBounds(source) {
		if (!axisBoundTypes.has(source.type)) return {};
		const axisMin = finiteOrNull(source.axisMin);
		const axisMax = finiteOrNull(source.axisMax);
		if (axisMin !== null && axisMax !== null && axisMin >= axisMax) return {};
		return { ...(axisMin !== null ? { axisMin } : {}), ...(axisMax !== null ? { axisMax } : {}) };
	}

	// measureIdentity names a pivot value by what it works out and how it is
	// shown, not by its place or its look, so a chart can find it again after
	// the pivot's values are reordered, added to or removed.
	const presentation = new Set(["name", "format", "decimals", "code", "negative", "favourable", "letters"]);
	// Settings left at their default are not saved with the workbook, so they
	// are not part of what a value is either: a value is the same one before
	// and after the workbook is saved and opened again.
	const defaults = { showAs: "normal", direction: "higher" };
	function measureIdentity(measure) {
		if (!measure || typeof measure !== "object") return "";
		const parts = Object.keys(measure).filter((key) => !presentation.has(key) && measure[key] !== undefined && measure[key] !== null && measure[key] !== "" && defaults[key] !== measure[key]).sort();
		return JSON.stringify(parts.map((key) => [key, measure[key]]));
	}

	// measureKeysFor records the identities of the values a chart plots.
	function measureKeysFor(config, measures) {
		const at = (index) => measureIdentity(measures?.[index]);
		return { value: at(config.measureIndex), y: at(config.yMeasureIndex), also: (config.alsoMeasures || []).map(at) };
	}

	// resolveMeasures points a chart's value choices at where its values are in
	// the pivot now. A value no longer in the pivot keeps its old place (the
	// first value) or, for an extra value, is dropped.
	function resolveMeasures(config, measures) {
		const keys = config?.measureKeys;
		if (!keys || !Array.isArray(measures)) return config;
		const identities = measures.map(measureIdentity);
		const find = (key) => (key ? identities.indexOf(key) : -1);
		const value = find(keys.value);
		const y = find(keys.y);
		const measureIndex = value >= 0 ? value : Math.min(config.measureIndex, Math.max(0, measures.length - 1));
		const also = [...new Set((keys.also || []).map(find).filter((index) => index >= 0 && index !== measureIndex))];
		const resolved = { ...config, measureIndex, yMeasureIndex: y >= 0 ? y : config.yMeasureIndex };
		if (also.length) resolved.alsoMeasures = also;
		else delete resolved.alsoMeasures;
		if (!also.length) {
			delete resolved.alsoAs;
			for (const key of ["secondaryAxis", "rightTitle", "rightMin", "rightMax"]) delete resolved[key];
		}
		return resolved;
	}

	function normalizeChartObject(object, idFactory = () => `chart-${Date.now()}`) {
		const source = object && typeof object === "object" ? object : {};
		return {
			id: typeof source.id === "string" && source.id ? source.id : idFactory(),
			type: "chart",
			name: typeof source.name === "string" && source.name.trim() ? source.name.trim().slice(0, 80) : source.config?.cells ? "Chart" : "Pivot chart",
			title: typeof source.title === "string" ? source.title.trim().slice(0, 120) : "",
			sourceObjectId: typeof source.sourceObjectId === "string" ? source.sourceObjectId : "",
			anchor: {
				x: Math.round(clamp(source.anchor?.x, 0, 10000, 24)),
				y: Math.round(clamp(source.anchor?.y, 0, 10000, 24)),
			},
			size: {
				width: Math.round(clamp(source.size?.width, 320, 1600, 640)),
				height: Math.round(clamp(source.size?.height, 220, 1000, 360)),
			},
			config: normalizeChartConfig(source.config),
			runtime: null,
		};
	}

	// switchedMatrix is a pivot matrix with its rows and columns swapped, so a
	// chart of Region by month can draw the months along its axis and a line
	// per region. Each cell keeps the value the grid shows for it. `plots` says
	// which of the columns the chart has a value in.
	function switchedMatrix(matrix, plots) {
		const swap = (key) => {
			const [row, column] = String(key).split("\u001f");
			return `${column}\u001f${row}`;
		};
		const total = (key, measure) => (matrix.columnTotals?.get?.(key) || {})[matrix.aggregateKey(measure)];
		return {
			...matrix,
			rowFields: matrix.columnFields,
			columnFields: matrix.rowFields,
			rows: (matrix.columns || []).filter(plots).map((column) => ({ key: column.key, label: column.label, path: column.path || [] })),
			columns: leafNodes(matrix.rows).map((node) => ({ key: node.key, label: (node.path?.length && matrix.labelFor ? matrix.labelFor(node.path) : "") || node.label, path: node.path || [] })),
			cells: { get: (key) => matrix.cells?.get?.(swap(key)) },
			rowTotals: matrix.columnTotals,
			columnTotals: matrix.rowTotals,
			shownValue: matrix.shownValue ? (measure, rowKey, columnKey) => matrix.shownValue(measure, columnKey, rowKey) : undefined,
			// A column's total, as its rows' totals stand for them unswitched.
			shownRowTotal: (measure, key) => total(key, measure),
		};
	}

	function leafNodes(nodes) {
		const leaves = [];
		const visit = (items) => {
			for (const node of items || []) {
				if (node.children?.length) visit(node.children);
				else leaves.push(node);
			}
		};
		visit(nodes);
		return leaves;
	}

	function withoutOther(nodes) {
		return nodes.filter((node) => !node.other).map((node) => (node.children?.some((child) => child.other || child.children?.length) ? { ...node, children: withoutOther(node.children) } : node));
	}

	// How many times the largest row kept Other may be before it leaves the
	// others too small to read on one scale.
	const dwarfs = 5;

	// otherBeside is the pivot's Other row, or rows of its groups, beside the rows
	// kept: its label, its share of the total of a value, and whether it dwarfs
	// them (`dwarfs`). Null when there is none, or it has no such value.
	function otherBeside(matrix, measureIndex = 0) {
		const measure = matrix?.measures?.[measureIndex];
		if (!measure) return null;
		const key = matrix.aggregateKey(measure);
		const sizeOf = (node) => Math.abs(Number(matrix.rowTotals?.get(node.key)?.[key] ?? 0) || 0);
		const leaves = leafNodes(matrix.rows);
		const others = leaves.filter((node) => node.other);
		const kept = leaves.filter((node) => !node.other);
		if (!others.length || !kept.length) return null;
		const largest = (nodes) => nodes.reduce((most, node) => Math.max(most, sizeOf(node)), 0);
		const sum = (nodes) => nodes.reduce((total, node) => total + sizeOf(node), 0);
		const left = sum(others);
		if (!left) return null;
		return { label: others.length === 1 ? String(others[0].label) : "Other in each group", share: left / (left + sum(kept)), dwarfs: largest(others) > dwarfs * largest(kept) };
	}

	// A figure of a small group is a mark ("<5", "hidden"), not a number: the
	// chart draws nothing for it and says it is hidden, not zero.
	const hiddenMark = (value) => (typeof value === "string" && /^(hidden|<\d+)$/.test(value) ? value : "");
	const marked = (item, values) => {
		const marks = values.map(hiddenMark);
		return { ...item, values: values.map((value) => (value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null)), ...(marks.some(Boolean) ? { hidden: marks } : {}) };
	};

	function buildChartData(pivotMatrix, chartConfig, limits = {}) {
		const config = normalizeChartConfig(resolveMeasures(normalizeChartConfig(chartConfig), pivotMatrix?.measures), pivotMatrix?.measures?.length || 0);
		// Other is a row of its own at the top level, after the rows kept, or one
		// after those of each group.
		const kept = config.leaveOutOther && pivotMatrix?.rows ? { ...pivotMatrix, rows: withoutOther(pivotMatrix.rows) } : pivotMatrix;
		const plotted = [config.measureIndex, ...(multipleValueTypes.has(config.type) ? config.alsoMeasures || [] : [])];
		// A change from the previous column has none in the first one: the chart
		// leaves it out where the grid does.
		const plots = (column, index) => !kept.measuresAt || kept.measuresAt(kept.columns.indexOf(column)).includes(kept.measures[index]);
		const matrix = config.switched && kept ? switchedMatrix(kept, (column) => plotted.some((index) => plots(column, index))) : kept;
		const measure = matrix?.measures?.[config.measureIndex];
		if (!matrix || !measure) return null;
		const measureKey = matrix.aggregateKey(measure);
		// shownMeasureOf is a value's format as the chart shows it. A percentage keeps
		// one decimal unless the value's own format is Percentage (as percentDecimals
		// in web/app/pivot-draft.js; a blank decimals setting is null, not 0).
		const shownMeasureOf = (item, key) => {
			const own = item.decimals === null || item.decimals === undefined || item.decimals === "" ? NaN : Number(item.decimals);
			const percentDecimals = item.format === "percent" && Number.isInteger(own) && own >= 0 ? own : 1;
			// A value left on Automatic takes its column's currency, as the pivot's cells do.
			const automatic = !item.format || item.format === "automatic";
			// Money in Thousands or Millions keeps its dollar sign too ($600B, $503,214.9M).
			const money = matrix.valueType?.(key) === "currency";
			const plain = automatic && money ? { ...item, format: "currency", automatic: true } : money ? { ...item, money: true } : item;
			return matrix.shownAsPercent?.(item) ? { ...item, format: "percent", decimals: percentDecimals } : plain;
		};
		const maxCategories = Math.floor(clamp(limits.maxCategories, 1, 400, 30));
		const maxSeries = Math.floor(clamp(limits.maxSeries, 1, 30, 12));
		const leaves = leafNodes(matrix.rows);
		// Sorted before the limit is applied, so a long list keeps its largest.
		// Ranked by each row's total of the charted value as it is shown (an
		// attainment, not the sum it is worked out from), as a file ranks them.
		const orderOf = (node) => {
			const value = matrix.shownRowTotal ? matrix.shownRowTotal(measure, node.key) : matrix.rowTotals?.get?.(node.key)?.[measureKey];
			return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? -Infinity : Number(value);
		};
		const sorted = config.sort === "value" && ["bar", "horizontal_bar", "stacked_bar", "pie", "donut"].includes(config.type);
		// Other stays last, after the categories it stands beside.
		const allCategories = sorted ? leaves.map((node) => [node, orderOf(node)]).sort((a, b) => (a[0].other || b[0].other ? Number(Boolean(a[0].other)) - Number(Boolean(b[0].other)) : a[1] === b[1] ? 0 : b[1] - a[1])).map(([node]) => node) : leaves;
		const allSeries = matrix.columns || [];
		// Periods (months, quarters) past the limit keep the latest, the ones a
		// report discusses; anything else keeps the first, in the pivot's order.
		const period = (path) => /@(?!weekday$|monthofyear$|by[\d.])/.test(String(path?.at?.(-1)?.dimension || ""));
		// In date order only: a pivot sorted by a value has no "latest" end.
		const inDateOrder = (paths) => paths.every((path, index) => period(path) && (index === 0 || String(paths[index - 1].at(-1).value) <= String(path.at(-1).value)));
		const latestCategories = !sorted && allCategories.length > maxCategories && inDateOrder(allCategories.map((node) => node.path || []));
		const shownCategories = latestCategories ? allCategories.slice(-maxCategories) : allCategories.slice(0, maxCategories);
		let categories = shownCategories.map((node) => ({
			key: node.key,
			label: (node.path?.length && matrix.labelFor ? matrix.labelFor(node.path) : "") || node.label,
			path: (node.path || []).map((part) => ({ ...part })),
			...(node.colorKey ? { colorKey: node.colorKey } : {}),
			...(node.other ? { other: true } : {}),
		}));
		const measureLabel = (item) => (limits.measureLabel ? limits.measureLabel(item) : item.label || item.column || "Value");
		// Without column fields the pivot has one column, so each value is a series named for it.
		const onlyTotal = allSeries.length === 1 && !(allSeries[0].path || []).length;
		const everyPlotted = allSeries.flatMap((column) => plotted.map((index) => [column, index]));
		const allPlotted = config.switched ? everyPlotted : everyPlotted.filter(([column, index]) => plots(column, index));
		const latestSeries = allPlotted.length > maxSeries && allSeries.length > 1 && inDateOrder(allSeries.map((column) => column.path || []));
		// The latest columns whole: every value plotted for each.
		const keptColumns = Math.max(1, Math.floor(maxSeries / plotted.length));
		const shownPlotted = latestSeries ? allPlotted.slice(-keptColumns * plotted.length).slice(0, maxSeries)
			// With a value left out of the first column, whole columns too, as a file draws them.
			: plotted.length > 1 && allPlotted.length > maxSeries && allPlotted.length < everyPlotted.length ? allPlotted.filter(([column]) => allSeries.indexOf(column) < keptColumns)
				: allPlotted.slice(0, maxSeries);
		let series = shownPlotted.map(([column, index]) => {
			const item = matrix.measures[index];
			const key = matrix.aggregateKey(item);
			return marked({
				key: plotted.length > 1 ? `${column.key}\u001e${index}` : column.key,
				label: plotted.length === 1 ? column.label : onlyTotal ? measureLabel(item) : `${column.label} · ${measureLabel(item)}`,
				path: (column.path || []).map((part) => ({ ...part })),
				...(column.colorKey || item.fromCells ? { colorKey: column.colorKey || `column:${item.column}` } : {}),
				measureIndex: index,
				measure: shownMeasureOf(item, key),
				...(index !== config.measureIndex && config.alsoAs === "line" && config.type === "bar" ? { line: true } : {}),
				...(index !== config.measureIndex && config.secondaryAxis ? { secondary: true } : {}),
			// A value shown as a share or a change is drawn as the grid shows it.
			}, categories.map((category) => (matrix.shownValue ? matrix.shownValue(item, category.key, column.key) : matrix.cells.get(`${category.key}\u001f${column.key}`)?.[key])));
		});
		let truncatedCategories = allCategories.length > categories.length;
		let truncatedSeries = allPlotted.length > series.length;
		// A line of Region then Week, with no column fields, is a line per region
		// across the weeks, not one line running through every region in turn;
		// with several values (sales, its moving average) a line for each value
		// of each region, named for both.
		if (config.type === "line" && onlyTotal && leaves.some((node) => (node.path || []).length >= 2)) {
			const column = allSeries[0];
			const partKey = (parts) => JSON.stringify(parts.map((part) => [part.dimension, part.value]));
			const label = (parts) => (matrix.labelFor ? matrix.labelFor(parts) : parts.map((part) => part.value).join(" · "));
			const innerParts = new Map();
			const outerParts = new Map();
			const leafAt = new Map();
			for (const node of leaves) {
				const path = node.path || [];
				// A group's Other is none of the periods along the axis.
				if (path.at(-1)?.other) continue;
				const inner = path.slice(-1);
				const outer = path.slice(0, -1);
				const innerKey = partKey(inner);
				const outerKey = partKey(outer);
				if (!innerParts.has(innerKey)) innerParts.set(innerKey, inner);
				if (!outerParts.has(outerKey)) outerParts.set(outerKey, outer);
				leafAt.set(`${outerKey}\u001f${innerKey}`, node);
			}
			const innerList = [...innerParts.entries()];
			const outerList = [...outerParts.entries()];
			categories = innerList.slice(0, maxCategories).map(([key, parts]) => ({ key, label: label(parts), path: parts.map((part) => ({ ...part })) }));
			const outerSeries = outerList.flatMap(([outerKey, parts]) => plotted.map((index) => [outerKey, parts, index]));
			series = outerSeries.slice(0, maxSeries).map(([outerKey, parts, index]) => {
				const item = matrix.measures[index];
				const key = matrix.aggregateKey(item);
				return marked({
					key: plotted.length > 1 ? `${outerKey}\u001e${index}` : outerKey,
					label: plotted.length > 1 ? `${label(parts)} · ${measureLabel(item)}` : label(parts),
					path: parts.map((part) => ({ ...part })),
					measureIndex: index,
					measure: shownMeasureOf(item, key),
					...(index !== config.measureIndex && config.secondaryAxis ? { secondary: true } : {}),
				}, categories.map((category) => {
					const node = leafAt.get(`${outerKey}\u001f${category.key}`);
					if (!node) return null;
					return matrix.shownValue ? matrix.shownValue(item, node.key, column.key) : matrix.cells.get(`${node.key}\u001f${column.key}`)?.[key];
				}));
			});
			truncatedCategories = innerList.length > categories.length;
			truncatedSeries = outerSeries.length > series.length;
		}
		const total = matrix.grandTotal?.[measureKey];
		const numberOrNull = (value) => (value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null);
		// Each category's own total (the pivot's row total), for one-slice-per-row charts.
		const rawTotals = categories.map((category) => (matrix.shownRowTotal ? matrix.shownRowTotal(measure, category.key) : matrix.rowTotals?.get?.(category.key)?.[measureKey]));
		const totals = rawTotals.map(numberOrNull);
		const totalMarks = rawTotals.map(hiddenMark);
		const yMeasure = matrix.measures[config.yMeasureIndex];
		const yMeasureKey = yMeasure ? matrix.aggregateKey(yMeasure) : "";
		// Scatter points pair the two values of the same pivot cell.
		const points = config.type === "scatter" && yMeasure && config.yMeasureIndex !== config.measureIndex
			? series.flatMap((column, seriesIndex) => categories.map((category, categoryIndex) => {
				const cell = matrix.cells.get(`${category.key}\u001f${column.key}`);
				const x = numberOrNull(cell?.[measureKey]);
				const y = numberOrNull(cell?.[yMeasureKey]);
				return x === null || y === null ? null : { categoryIndex, seriesIndex, x, y };
			})).filter(Boolean)
			: [];
		// The one series of a pivot without column fields is named for its value.
		const valueLabel = onlyTotal && series.length === 1 && plotted.length === 1 && !series[0].path.length ? measureLabel(measure) : "";
		// A chart of cells keeps a colour by its cells' place, not what they say.
		// Each series' colour goes with its name (Other's without its count), before a partial period is marked.
		const slices = ["pie", "donut"].includes(config.type);
		const colors = colorsFor((slices ? categories : series).map((item) => item.colorKey || (!slices && valueLabel) || String(item.label).replace(/^Other \([\d,]+ items?\)$/, "Other")), config.seriesColors);
		// A period the data covers only in part (this month so far) is marked,
		// with an asterisk on its name, so its short bar is not read as a drop.
		// With months of the year beside their years each point is a month of its
		// own: only the partial ones are marked, not the whole of a partial year.
		const pointNotes = limits.partialPoint ? series.map((item) => categories.map((category) => limits.partialPoint([...(category.path || []), ...(item.path || [])]))) : [];
		const byPoint = pointNotes.some((notes) => notes.some((note) => note !== null));
		if (byPoint) {
			for (const [index, item] of series.entries()) {
				const notes = pointNotes[index].map((note, at) => (item.values[at] === null ? "" : note || ""));
				if (notes.some(Boolean)) item.partialPoints = notes;
			}
			for (const items of [categories, series]) {
				// The asterisk goes on the month's name, wherever months are drawn.
				if (!items.some((item) => (item.path || []).some((step) => /@monthofyear$/.test(step.dimension || "")))) continue;
				for (const [at, item] of items.entries()) if (items === categories ? series.some((line) => line.partialPoints?.[at]) : item.partialPoints) item.label = `${item.label}*`;
			}
		} else if (limits.partialOf) {
			for (const item of [...categories, ...series]) {
				const note = limits.partialOf(item.path || []);
				if (note) Object.assign(item, { label: `${item.label}*`, partial: note });
			}
		}
		const shownMeasure = shownMeasureOf(measure, measureKey);
		const pie = ["pie", "donut"].includes(config.type);
		const anyHidden = pie ? totalMarks.some(Boolean) : config.type === "kpi" ? Boolean(hiddenMark(total)) : series.some((item) => item.hidden);
		// A category with nothing but hidden figures says so on its name, so its
		// empty place is not read as none.
		for (const [at, category] of categories.entries()) {
			const drawn = pie ? totals[at] !== null : series.some((item) => item.values[at] !== null);
			const hides = pie ? Boolean(totalMarks[at]) : series.some((item) => item.hidden?.[at]);
			if (!drawn && hides) category.label = `${category.label} (hidden)`;
		}
		return {
			config,
			measure: shownMeasure,
			measureKey,
			yMeasure: yMeasure || null,
			yMeasureKey,
			categories,
			series,
			colors,
			...(valueLabel ? { valueLabel } : {}),
			totals,
			...(totalMarks.some(Boolean) ? { totalMarks } : {}),
			...(config.type === "kpi" && hiddenMark(total) ? { totalMark: hiddenMark(total) } : {}),
			...(anyHidden ? { hasHidden: true } : {}),
			points,
			total: Number.isFinite(Number(total)) ? Number(total) : null,
			truncatedCategories,
			truncatedSeries,
			...(truncatedCategories && latestCategories ? { latestCategories: true } : {}),
			...(truncatedSeries && latestSeries ? { latestSeries: true } : {}),
			...(config.leaveOutOther && config.otherNoted ? { otherLeftOut: otherBeside(pivotMatrix, config.measureIndex) } : {}),
		};
	}

	return { buildChartData, chartColor, chartPaletteNames, chartSeriesColors, maximumAlsoMeasures, measureIdentity, measureKeysFor, normalizeChartConfig, normalizeChartObject, otherBeside, renamedColors, rememberColors, resolveMeasures };
});
