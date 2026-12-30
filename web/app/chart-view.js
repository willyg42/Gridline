// The numbers and decisions behind drawing a pivot chart: value text, the
// plot's scale, where each bar, point and label goes, what to say when there is
// nothing to draw, and how a card is sized in the chart dock. Pure functions;
// the SVG and the cards that use them live in chart-render.js and charts.js.
// (The shaping of pivot data into series is in web/chart-model.js.)

import { isPeriodField, splitDimension } from "./field-keys.js";
import { normalizedFilter, relativeDateSpan, spanText } from "./filter-model.js";
import { periodBounds, periodName } from "./partial-periods.js";
import { decimalsOf, formatWithCode, inDollars, presetCodes, withDecimals } from "./number-format-code.js";
import { formatNumericValue, noNegativeZero } from "./format.js";
import { seriesColor } from "./chart-palettes.js";

export const minimumChartSize = { width: 320, height: 220 };
export const maximumChartSize = { width: 1600, height: 1000 };
export const defaultChartSize = { width: 560, height: 300 };
// plotHeightFor is the drawing's height in a card of this size: the card less
// its header and padding, but never so short that the plot has no room; a
// shorter card shrinks the drawing to fit.
export const plotHeightFor = (size) => Math.max(155, size.height - 62);
// legendRoom is the room a plot leaves at its top for the legend: `base` and
// a line for each of the legend's rows. The legend is drawn at its own size
// over a drawing a short card shrinks, so its room is in the drawing's units;
// otherwise the plot ran up under it.
export function legendRoom(data, width, size, height, base) {
	const shrunk = Math.min(1, Math.max(1, (size.height || height + 62) - 62) / height);
	return (base + 18 * legendRows(data, width)) / shrunk;
}

export const maximumChartCategories = 30;
// Bars standing up along an axis, often of dates, show more before they stop: a
// year of weeks fits. A line or an area draws a year of days. Bars across the
// chart and slices of a pie stay at thirty, past which they cannot be read.
export const maximumColumnCategories = 100;
export const maximumLineCategories = 400;
const alongAxis = new Set(["bar", "stacked_bar"]);
export const categoryLimitFor = (type) => (type === "line" || type === "area" ? maximumLineCategories : alongAxis.has(type) ? maximumColumnCategories : maximumChartCategories);
export const maximumChartSeries = 8;

// builtPivotOf is the latest worksheet with a pivot of the worksheet `id`'s
// rows, which a chart asked for there can draw. `pivotOf` gives a worksheet's
// { follows, built }.
export const builtPivotOf = (worksheets, id, pivotOf) => (worksheets || []).findLast((sheet) => {
	const { follows, built } = pivotOf(sheet) || {};
	return sheet.id !== id && follows === id && built;
}) || null;

// isPivotOf says that a pivot sheet's view is what a chart of these columns
// would make over the rows the sheet shows (`shown`, its search and filters):
// only those columns, with no filter, ranking or way of showing of its own.
// Chart then goes to it; any other pivot is of something else.
export function isPivotOf(view, keys, shown) {
	const { pivot = {} } = view || {};
	const used = new Set([...(pivot.rows || []), ...(pivot.columns || [])].map((field) => splitDimension(field).column));
	for (const measure of pivot.measures || []) if (measure.column) used.add(measure.column);
	const plain = (pivot.measures || []).every((measure) => !measure.from && !measure.when && (!measure.showAs || measure.showAs === "normal"));
	const rows = ({ search, filters }) => JSON.stringify([search || "", (filters || []).map(({ column, operator, value, values, valueTo }) => [column, operator, value ?? "", values || [], valueTo || ""])]);
	return plain && used.size === new Set(keys).size && keys.every((key) => used.has(key)) && !pivot.filters?.length && !pivot.wholePeriods && !(pivot.rowRule?.limit || pivot.rowRule?.operator) && rows(view) === rows(shown);
}

// suggestedColumns are the columns a chart of a table starts from when only a
// cell is selected: a text column along the axis and an amount to add up, the
// selected column (`active`) first where it is one of those. Identifiers are
// neither. Null when the table has no such pair.
export function suggestedColumns(columns, active = "") {
	const named = (column) => !/(^|_)(id|key|number|no|code|zip|year)$/i.test(column.key);
	const categories = columns.filter((column) => ["text", "status"].includes(column.type) && named(column));
	const amounts = columns.filter((column) => ["currency", "number"].includes(column.type) && named(column));
	const category = categories.find((column) => column.key === active) || categories[0];
	const measure = amounts.find((column) => column.key === active) || amounts.find((column) => column.type === "currency") || amounts[0];
	return category && measure ? { category, measure } : null;
}

export const startChartMessage = "Chart which columns? Select them by their letters and choose Chart again, or start here.";
export const chooseColumnsMessage = "Select the columns to chart, by their letters, and choose Chart again, or build a pivot first.";
export const needsPivotMessage = "A chart summarises a pivot. Choose rows and values here, and the chart is added once the pivot has figures.";

// pivotForCellsMessage says why Chart made a pivot of the columns selected on a
// table, what it put where (`placed`, the names in Rows and in Values), and
// what is left to do: nothing, or Update where a large read waits for it.
const cellsReasons = {
	suggested: "A chart summarises a pivot of the whole table",
	partial: "Only some of the table's rows are loaded, so the chart draws a pivot of all of them",
	long: "A chart draws up to 1,000 rows of cells, and this selection has more, so it draws a pivot",
	separate: "A chart of cells reads one block, and these are separate, so it draws a pivot of their columns",
	words: "The cells selected have no numbers to plot, so the chart draws a pivot that counts their rows",
};
export function pivotForCellsMessage(reason, { rows = [], values = [] } = {}, waits = false) {
	const placed = [rows.length ? `${listText(rows)} in Rows` : "", values.length ? `${listText(values)} in Values` : ""].filter(Boolean).join(", ");
	if (!rows.length) return `${cellsReasons[reason]}${placed ? `: ${placed}` : ""}. Choose a field for Rows, and the chart is added.`;
	return `${cellsReasons[reason]}: ${placed}. ${waits ? "Choose Update to build it, and the chart is added." : "The chart appears below it."}`;
}

// rowsNotLoadedMessage stands for a chart of a table's cells once the sheet
// shows more rows than can be charted one by one.
export const cutListMessage = "The cells of this chart take in a list cut to its first rows, so it would pass for a chart of all of them. Narrow the list with FILTER or TAKE, or choose cells above its last row.";
export const rowsNotLoadedMessage = "This chart draws rows of this sheet one by one, which needs all of its rows loaded, 1,000 at most. Filter the sheet to fewer rows, or choose Pivot to summarize them.";

// chartValueText formats a value the way the pivot value it charts is formatted.
// The compact form is for axis and data labels.
export function chartValueText(value, measure, compact = false, even = false) {
	if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
	const format = measure?.format || "automatic";
	if (presetCodes[format] && !compact) {
		const preset = measure.money ? inDollars(presetCodes[format]) : presetCodes[format];
		const code = Number.isInteger(Number(measure.decimals)) && measure.decimals !== null && measure.decimals !== "" ? withDecimals(preset, Number(measure.decimals)) : preset;
		const shown = formatWithCode(Number(value), code);
		if (shown) return shown.text.replace(/\u2008/g, "");
	}
	// A number typed on a blank sheet reads as its cell does.
	if (format === "general" && !compact) return formatNumericValue(Number(value), "number");
	const chosen = measure?.decimals === null || measure?.decimals === undefined || measure.decimals === "" ? NaN : Number(measure.decimals);
	// Automatic: counts are whole numbers; other aggregates keep fractions.
	const automatic = measure?.function === "count" || measure?.function === "distinct" ? 0 : compact ? 1 : 2;
	const decimals = Number.isInteger(chosen) ? chosen : automatic;
	const options = { maximumFractionDigits: decimals, minimumFractionDigits: compact && !even ? 0 : decimals };
	if (compact) options.notation = "compact";
	if (format === "currency" || (measure?.money && Boolean(presetCodes[format]))) Object.assign(options, { style: "currency", currency: "USD" });
	if (format === "percent") Object.assign(options, { style: "percent" });
	return new Intl.NumberFormat("en-US", { ...noNegativeZero, ...options }).format(Number(value));
}

const scaledPresets = new Set(["thousands", "millions", "billions"]);

// billionsCode is how money left on Automatic reads once it reaches the
// billions, by the pivot's own rule (compactMoney in pivot-grid.js), so a
// chart and the cells above it are in one unit: billions when every amount is
// at least ten of them, else millions when one is a billion. null otherwise.
function billionsCode(measure, amounts) {
	if (!measure?.automatic) return null;
	const sizes = amounts.filter((amount) => amount !== null && Number.isFinite(Number(amount))).map((amount) => Math.abs(Number(amount))).filter((size) => size > 0);
	if (!sizes.length || sizes.some((size) => size < 1e6)) return null;
	if (sizes.every((size) => size >= 1e10)) return '"$"#,##0.0,,,"B"';
	return sizes.some((size) => size >= 1e9) ? '"$"#,##0.0,,"M"' : null;
}

// unitTexts writes amounts in that unit with the fewest decimals, `from`
// onward, that tell apart the different ones among `values`.
function unitTexts(values, code, from) {
	const written = (value, decimals) => formatWithCode(Number(value), withDecimals(code, decimals))?.text.replace(/\u2008/g, "") || "";
	const distinct = [...new Set(values.filter((item) => item !== null && Number.isFinite(Number(item))).map(Number))];
	let decimals = from;
	while (decimals < 3 && new Set(distinct.map((item) => written(item, decimals))).size < distinct.length) decimals += 1;
	return (value) => written(value, decimals);
}

// chartLabelText is a data label: in the value's own format, as its pivot cell
// shows it ("118.0%", "$9,850.00"), when every value of its series is short
// enough; otherwise compact, with the same decimals on every label of the
// series ("$1.2M", "$950.0K"), so neighbouring labels read alike. Values
// too close for one decimal to tell apart ($6.1383T, $6.1382T) take more, up
// to four, so the labels say what bars of the same height cannot.
export function chartLabelText(value, measure, seriesValues = []) {
	// A value shown in thousands, millions or billions is labelled in the same
	// units and decimals as its cells ($4.4B, not $4.4393B).
	if (scaledPresets.has(measure?.format)) {
		if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
		const preset = measure.money ? inDollars(presetCodes[measure.format]) : presetCodes[measure.format];
		const chosen = measure.decimals === null || measure.decimals === undefined || measure.decimals === "" ? NaN : Number(measure.decimals);
		const base = Number.isInteger(chosen) && chosen >= 0 ? chosen : decimalsOf(preset);
		return formatWithCode(Number(value), withDecimals(preset, base))?.text.replace(/\u2008/g, "") || chartValueText(value, measure);
	}
	const largest = Math.max(0, ...seriesValues.filter((item) => item !== null && Number.isFinite(Number(item))).map((item) => Math.abs(Number(item))), Math.abs(Number(value)) || 0);
	if (largest < 10_000) {
		// A percentage with no decimals of its own reads as its cell does: 118.0%.
		const unset = measure?.decimals === null || measure?.decimals === undefined || measure.decimals === "";
		if (measure?.format === "percent" && unset && Number.isFinite(Number(value))) return formatNumericValue(Number(value), "percent");
		return chartValueText(value, measure);
	}
	if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
	const chosen = measure?.decimals === null || measure?.decimals === undefined || measure.decimals === "" ? NaN : Number(measure.decimals);
	const unit = Number.isInteger(chosen) ? null : billionsCode(measure, seriesValues.length ? seriesValues : [value]);
	if (unit) return unitTexts(seriesValues.length ? seriesValues : [value], unit, 1)(value);
	const format = measure?.format || "automatic";
	const formatter = (decimals) => {
		const options = { notation: "compact", minimumFractionDigits: decimals, maximumFractionDigits: decimals };
		if (format === "currency" || format === "accounting" || (measure?.money && Boolean(presetCodes[format]))) Object.assign(options, { style: "currency", currency: "USD" });
		if (format === "percent") Object.assign(options, { style: "percent" });
		return new Intl.NumberFormat("en-US", { ...noNegativeZero, ...options });
	};
	const distinct = [...new Set(seriesValues.filter((item) => item !== null && Number.isFinite(Number(item))).map(Number))];
	const alike = (decimals) => new Set(distinct.map((item) => formatter(decimals).format(item))).size < distinct.length;
	// Five digits that $29.5K would not tell apart are written as their cells: $29,501.50.
	if (largest < 100_000 && alike(1)) return chartValueText(value, measure);
	if (Number.isInteger(chosen)) return formatter(Math.min(chosen, 2)).format(Number(value));
	let decimals = 1;
	while (decimals < 4 && alike(decimals)) decimals += 1;
	return formatter(decimals).format(Number(value));
}

// chartSummary is what a chart shows, said in a sentence or two for a screen
// reader: for each of its first three series the highest and the lowest value
// and, across dates, the change from the first to the last. Partial periods
// are left out when at least two whole ones are there, as a half month would
// read as a fall; otherwise one is named so ("Oct 2026 (partial)"). Where a
// filter or the chart's size leaves rows out, the lowest is of those shown, and
// Other, which adds up the rest, is neither. `valueName` is the charted value's
// name: series named only by a column (West) say first what they are highest by.
export function chartSummary(data, valueName = "") {
	const categories = data?.categories || [];
	const name = (index) => String(categories[index]?.label ?? "").replace(/\*$/, " (partial)");
	const overTime = categories.length > 1 && categories.every((category) => isPeriodField(category.path?.at?.(-1)?.dimension));
	const all = data?.series || [];
	const part = data?.rowsLeftOut || data?.truncatedCategories || categories.some((category) => category.other);
	let leftOut = false;
	const parts = all.slice(0, 3).map((series, seriesIndex) => {
		const shown = (series.values || []).map((value, index) => [value, index]).filter(([value, index]) => value !== null && Number.isFinite(Number(value)) && !categories[index]?.other);
		const whole = shown.filter(([, index]) => !partialAt(data, index, seriesIndex));
		const points = whole.length >= 2 ? whole : shown;
		if (points.length < shown.length) leftOut = true;
		if (!points.length) return "";
		const text = (value) => chartLabelText(value, series.measure || data.measure, series.values || []);
		const high = points.reduce((best, point) => (point[0] > best[0] ? point : best));
		const low = points.reduce((best, point) => (point[0] < best[0] ? point : best));
		let sentence = points.length === 1 ? `${series.label}: ${name(high[1])} ${text(high[0])}` : `${series.label}: ${part ? `of the ${points.length} shown, ` : ""}highest ${name(high[1])} ${text(high[0])}, lowest ${name(low[1])} ${text(low[0])}`;
		if (overTime && points.length > 1) {
			const [first, firstAt] = points[0];
			const [last, lastAt] = points.at(-1);
			const change = first !== 0 && last !== first ? ` ${Math.abs(((last - first) / Math.abs(first)) * 100).toFixed(1)}%` : "";
			sentence += `; from ${name(firstAt)} to ${name(lastAt)} it ${last > first ? "rises" : last < first ? "falls" : "holds"}${change} to ${text(last)}`;
		}
		return sentence;
	}).filter(Boolean);
	if (!parts.length) return "";
	const oneValue = new Set(all.map((series) => series.measureIndex)).size === 1;
	const named = valueName && oneValue && !String(all[0].label || "").includes(valueName) ? `Values are ${valueName}. ` : "";
	const more = all.length > 3 ? ` ${all.length - 3} more series ${all.length === 4 ? "is" : "are"} in the legend.` : "";
	return `${named}${parts.join(". ")}.${leftOut ? " Partial periods are left out." : ""}${more}`;
}

// chartPeriods names the periods across the columns that a chart covers, for
// its default title: "Aug 2026 and Sep 2026", or the ends of a longer run. A
// chart of totals (a pie) covers every column. "" for other columns, which the
// legend names. A file writes the same (chartPeriods in pivot_layout.go).
export function chartPeriods(data, matrix) {
	const [field] = matrix?.columnFields || [];
	if (!data || matrix.columnFields?.length !== 1 || !/@(week|month|quarter|year)$/.test(field)) return "";
	const drawn = !["bar", "horizontal_bar", "stacked_bar", "line", "scatter"].includes(data.config.type) ? matrix.columns : data.config.switched ? data.categories : data.series;
	const names = [...new Set(drawn.map((item) => item.path?.at(-1)).filter((step) => step?.value).map((step) => matrix.labelFor([step])))];
	return names.length > 2 ? `${names[0]} – ${names.at(-1)}` : names.join(" and ");
}

// filteredPeriods names the period a chart covers by its filters on the one
// date they choose, for a pivot that does not itself run over that date:
// "Sep 2026", "Aug 2026 and Sep 2026" or "Sep 1 – Sep 15, 2026". "" when there is
// none, or no last day to name. A file writes the same (filteredPeriods in
// chart_periods.go).
export function filteredPeriods(filters, fields, today = new Date()) {
	const span = ({ operator, value, valueTo }) => {
		const days = operator === "between" ? [value, valueTo] : operator === "equals" ? [value, value] : relativeDateSpan(operator, today, Number(value))?.map((day) => day.toISOString());
		return days?.every((day) => /^\d{4}-\d{2}-\d{2}/.test(day)) ? days.map((day) => day.slice(0, 10)) : null;
	};
	const dated = (filters || []).filter(span);
	const [first] = dated;
	if (!first || dated.some((filter) => filter.column !== first.column) || (fields || []).some((key) => splitDimension(key).column === first.column)) return "";
	// Several are one choice only as the whole of one "or" group (months ticked).
	const together = filters.filter((filter) => normalizedFilter(filter).group === normalizedFilter(first).group);
	const either = normalizedFilter(first).groupLogic === "or" && together.length > 1;
	if (dated.length > 1 && !either || either && (together.length !== dated.length || together.some((filter) => !dated.includes(filter)))) return "";
	return dated.length > 3 ? "" : listText(dated.map((filter) => rangeName(...span(filter))));
}

function rangeName(first, last) {
	const whole = first.endsWith("-01") && last === periodBounds(`${last.slice(0, 7)}-01`, "month").last;
	if (!whole) return spanText([first, last].map((day) => new Date(`${day}T00:00:00Z`)));
	if (first.slice(0, 4) === last.slice(0, 4) && first.slice(5, 7) === "01" && last.slice(5, 7) === "12") return first.slice(0, 4);
	const ends = [first, last].map((day) => periodName(day, "month"));
	if (ends[0] === ends[1]) return ends[0];
	const months = (day) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
	return ends.join(months(last) - months(first) === 1 ? " and " : " – ");
}

// chartTitleText is the chart's own title, or "<values> by <row fields>, <periods>":
// `measureLabels` is the charted value's label, or the labels of every value
// plotted (the first, then those it also plots).
export function chartTitleText(chart, measureLabels, rowLabels, periods = "") {
	if (chart.title) return chart.title;
	const values = [...new Set([measureLabels].flat().filter(Boolean))];
	return `${listText(values)} by ${listText(rowLabels)}${periods ? `, ${periods}` : ""}`;
}

const listText = (items) => (items.length > 2 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items.join(" and "));

// chartDrillPath is the pivot path (row values, then column values) behind one mark.
export function chartDrillPath(data, categoryIndex, seriesIndex) {
	return [...(data.categories[categoryIndex]?.path || []), ...(data.series[seriesIndex]?.path || [])];
}

// Pie and donut legends name the categories (one slice each); the others name the series.
export const isPie = (type) => type === "pie" || type === "donut";
export function legendVisible(data) {
	if (!data.config.showLegend || data.config.type === "kpi") return false;
	// A waterfall's colours and bars coloured by a target need naming, even for one series.
	if (data.steps || targetColoured(data)) return true;
	// So does a trendline over it.
	if (trendsDrawn(data)) return true;
	return isPie(data.config.type) ? data.categories.length >= 1 : data.series.length >= 2;
}

// targetColoured says whether a chart's bars are coloured by its target: asked
// for, with a target, and one series of bars on the target's axis. With several
// series the colours tell the series apart, so they keep them.
export function targetColoured(data) {
	if (!data.config.targetColors || !Number.isFinite(data.config.target)) return false;
	const bars = data.series.filter((series) => !series.line);
	return bars.length === 1 && !bars[0].secondary;
}
export const targetColors = { met: "var(--positive)", missed: "var(--negative)" };

// barColor is a bar's fill: its series' colour, or whether it meets the target.
export function barColor(data, bar) {
	if (targetColoured(data) && !data.series[bar.seriesIndex].line) return bar.value >= data.config.target ? targetColors.met : targetColors.missed;
	return seriesColor(data, bar.seriesIndex);
}

// legendItems are the names and colors the legend lists.
export function legendItems(data) {
	const items = legendSeries(data);
	if (!trendsDrawn(data)) return items;
	// One entry for every trendline: each is dotted, in its own series' colour.
	return [...items, { label: data.series.length > 1 ? "Linear trends" : "Linear trend", color: data.series.length > 1 ? "var(--ink)" : seriesColor(data, 0), trend: true }];
}

function legendSeries(data) {
	// Bars coloured by the target name what the colours mean, then any lines.
	if (targetColoured(data)) {
		const met = new Set(data.series.filter((series) => !series.line).flatMap((series) => series.values).filter((value) => value !== null).map((value) => value >= data.config.target));
		return [
			...[[true, "At or above target", targetColors.met], [false, "Below target", targetColors.missed]].filter(([kind]) => met.has(kind)).map(([, label, color]) => ({ label, color })),
			...data.series.map((series, index) => ({ series, index })).filter(({ series }) => series.line).map(({ series, index }) => ({ label: series.label, color: seriesColor(data, index), line: true })),
		];
	}
	// A waterfall names what its colours mean, for the kinds of bar it draws.
	if (data.steps) {
		const kinds = new Set(data.steps.map((step) => (step.kind === "start" ? "total" : step.kind)));
		return ["increase", "decrease", "total"].filter((kind) => kinds.has(kind)).map((kind) => ({ label: waterfallKindLabels[kind], color: waterfallColors[kind] }));
	}
	const items = isPie(data.config.type) ? data.categories : data.series;
	// A value measured on the right-hand axis says so, as the scales differ.
	return items.map((item, index) => ({ label: item.secondary ? `${item.label} (right axis)` : (!isPie(data.config.type) && data.valueLabel) || item.label, color: seriesColor(data, index), ...(item.line ? { line: true } : {}) }));
}

// truncationText says how much of a large pivot is charted, or "" if all of it is.
// shownText says which part of a large pivot the chart draws: the first
// categories and series, or the latest periods, so a report's recent months
// are the ones on screen.
function shownText(data) {
	const categories = data.latestCategories ? `latest ${data.categories.length} periods` : `first ${data.categories.length} categories`;
	const rest = data.fromCells ? " · choose fewer cells to chart the rest" : " · narrow the pivot to chart the rest";
	if (!data.truncatedSeries) return `Showing ${categories}${rest}`;
	// Periods as series stop at a few; along the axis every one is drawn.
	if (data.latestSeries && !data.truncatedCategories) return `Showing the latest ${data.series.length} periods · Switch rows/columns to draw them all along the axis`;
	const series = data.latestSeries ? `the latest ${data.series.length} periods as series` : `${data.series.length} series`;
	return `Showing ${categories} and ${series}${rest}`;
}

// partialAt is the note of a partial period at a category of a series, or "".
export function partialAt(data, categoryIndex, seriesIndex) {
	return data.categories[categoryIndex]?.partial || data.series[seriesIndex]?.partialPoints?.[categoryIndex] || "";
}

// partialText is the footnote for the asterisks on partial periods.
export function partialText(data) {
	const notes = [...new Set([...[...data.categories, ...data.series].map((item) => item.partial), ...data.series.flatMap((series) => series.partialPoints || [])].filter(Boolean))];
	return notes.length ? `* ${notes.join("; ")}` : "";
}

// otherLeftOutText says that the pivot's Other row is not in the chart, and how
// much that is; "" when it is, or the chart was set so before it said this.
export function otherLeftOutText(data) {
	const { label, share } = data.otherLeftOut || {};
	if (!label) return "";
	const percent = share > .995 && share < 1 ? "over 99" : share < .01 ? "under 1" : Math.round(share * 100);
	return `${label} left out, ${percent}% of the total`;
}

const coverageSentence = (data) => data.coverage.replace(/^./, (letter) => letter.toUpperCase());

export function truncationText(data) {
	const left = leftOutText(data.left);
	return [chartNotes(data), left].filter(Boolean).join(" · ");
}

// leftOutText says which charted cells have no number to draw, or "".
export function leftOutText({ errors = 0, words = 0, busy = 0 } = {}) {
	const part = (count, one, many) => (count ? [`${count.toLocaleString("en-US")} ${count === 1 ? one : many}`] : []);
	return [
		...part(busy, "cell is still being worked out", "cells are still being worked out"),
		...part(errors, "cell with an error is left out", "cells with errors are left out"),
		...part(words, "cell of text is left out", "cells of text are left out"),
	].join(" · ");
}

// hiddenNote says that the gaps of a protected pivot are not zeros; the
// pivot names its own rule (hiddenRule).
const hiddenNote = (data) => (data.hasHidden ? `Hidden groups are not drawn: they are not zero${data.hiddenRule ? ` (${data.hiddenRule})` : ""}` : "");

function chartNotes(data) {
	if (isPie(data.config.type)) {
		const skipped = data.totals.filter((value) => value === null || value <= 0).length;
		const parts = [hiddenNote(data), otherLeftOutText(data)].filter(Boolean);
		const partial = partialText(data);
		if (partial) parts.push(partial);
		if (data.coverage) parts.push(coverageSentence(data));
		if (data.truncatedCategories) parts.push(`Showing ${data.latestCategories ? "latest" : "first"} ${data.categories.length} categories · ${data.fromCells ? "choose fewer cells" : "narrow the pivot"} to chart the rest`);
		if (skipped) parts.push(`${skipped} ${skipped === 1 ? "category" : "categories"} without a positive value left out`);
		return parts.join(" · ");
	}
	// What a * on the chart means comes first: a short card may cut the rest.
	const parts = [hiddenNote(data), partialText(data), otherLeftOutText(data)].filter(Boolean);
	if (data.truncatedCategories || data.truncatedSeries) parts.push(shownText(data));
	const trend = trendNote(data);
	if (trend) parts.push(trend);
	if (data.coverage) parts.push(coverageSentence(data));
	const outside = targetOutside(data);
	if (outside) parts.push(`Target ${chartValueText(data.config.target, data.measure, true)} is ${outside} every value, so it is not drawn`);
	const beyond = beyondBounds(data);
	if (beyond) parts.push(`${beyond} ${beyond === 1 ? "value is" : "values are"} outside the axis range set for this chart · clear Minimum and Maximum to fit them`);
	return parts.join(" · ");
}

// hasBounds is whether the chart's vertical axis has a minimum or maximum set by hand.
const hasBounds = (data) => Number.isFinite(data.config.axisMin) || Number.isFinite(data.config.axisMax);

// beyondBounds counts the values a minimum or maximum set by hand cuts off
// (they stop at the edge of the plot), so a chart can say so.
export function beyondBounds(data) {
	const outside = (values, low, high) => values.filter((value) => (Number.isFinite(low) && value < low) || (Number.isFinite(high) && value > high)).length;
	const right = data.series.filter((series) => series.secondary).flatMap((series) => series.values).filter((value) => value !== null);
	return (hasBounds(data) ? outside(axisValues(data), data.config.axisMin, data.config.axisMax) : 0) + outside(right, data.config.rightMin, data.config.rightMax);
}

// axisValues are the amounts a chart's main axis must show: every plotted
// value (a stacked bar's stacks), not those on the right-hand axis.
function axisValues(data) {
	if (data.steps) return data.steps.flatMap((step) => [step.from, step.to]);
	if (data.config.type === "stacked_bar") return stackedExtents(data);
	const right = data.config.type !== "horizontal_bar" && data.series.some((series) => series.secondary);
	return data.series.filter((series) => !(right && series.secondary)).flatMap((series) => series.values).filter((value) => value !== null);
}

// targetOutside is "above" or "below" when a chart's target sits so far from
// its values that showing it would squash them against one edge (the values
// would fill less than a third of the axis), as after a pivot is split by
// region under a target for all of them; otherwise "". The target is then
// left off the axis and a note says so, instead of flattening the lines.
export function targetOutside(data) {
	const target = data?.config?.target;
	if (!Number.isFinite(target) || data.config.type === "kpi" || isPie(data.config.type) || data.config.type === "scatter") return "";
	// An axis set by hand shows a target inside its range wherever the values are.
	if (hasBounds(data)) {
		if (Number.isFinite(data.config.axisMax) && target > data.config.axisMax) return "above";
		if (Number.isFinite(data.config.axisMin) && target < data.config.axisMin) return "below";
		return "";
	}
	const values = axisValues(data);
	if (!values.length) return "";
	// A line's axis fits its values; an area, filled to the axis, starts at zero.
	const fromZero = data.config.type !== "line" || data.config.area === true;
	const low = Math.min(...values, ...(fromZero ? [0] : []));
	const high = Math.max(...values, ...(fromZero ? [0] : []));
	const span = high - low || Math.abs(high) || 1;
	if (target > high && target - low > span * 3) return "above";
	if (target < low && high - target > span * 3) return "below";
	return "";
}

// shownTarget is the target a chart draws: null when it has none or it is
// too far from the values (see targetOutside).
const shownTarget = (data) => (Number.isFinite(data.config.target) && !targetOutside(data) ? data.config.target : null);

// chartBodyState decides what a chart card shows: a message, the number tile, or the plot.
export function chartBodyState(matrix, data) {
	if (matrix?.notLoaded) return { kind: "empty", message: matrix.listCut ? cutListMessage : rowsNotLoadedMessage };
	if (matrix?.fromCells) {
		if (!data) return { kind: "empty", message: "The columns this chart plots are not on the sheet. Edit it to choose other cells." };
		if (!matrix.measures.some((measure) => matrix.rows.some((row) => matrix.rowTotals.get(row.key)?.[measure.column] !== null))) return { kind: "empty", message: ["The cells of this chart have no numbers.", leftOutText(data.left)].filter(Boolean).join(" ") };
	}
	if (!matrix) return { kind: "empty", message: "The linked pivot is not available. Build or refresh the pivot to update this chart." };
	if (!data) return { kind: "empty", message: "The selected pivot measure is no longer available. Edit this chart to choose another value." };
	if (data.config.type === "kpi") return { kind: "kpi" };
	if (!data.categories.length || !data.series.length) return { kind: "empty", message: "No pivot values match the current filters." };
	if (isPie(data.config.type)) {
		if (!data.totals.some((value) => value > 0)) return { kind: "empty", message: "A pie chart needs positive values to show." };
		return { kind: "pie" };
	}
	if (data.config.type === "scatter") {
		if (!data.yMeasure || data.config.yMeasureIndex === data.config.measureIndex) return { kind: "empty", message: data.fromCells ? "A scatter chart needs two columns of numbers. Edit this chart to choose them." : "A scatter chart needs two different values. Add a second value to the pivot, then edit this chart." };
		if (!data.points.length) return { kind: "empty", message: data.fromCells ? "No row has a number in both columns." : "No pivot cells have both values." };
		return { kind: "scatter" };
	}
	return { kind: "plot" };
}

// targetLine is where a chart's target line runs, and its label at the right
// end ("Target $25K"), or null for a chart without one.
export function targetLine(data, scale) {
	const target = shownTarget(data);
	if (target === null) return null;
	const y = scale.yFor(target);
	return { y, x1: scale.plot.left, x2: scale.width - scale.plot.right, label: { x: scale.width - scale.plot.right, y: y - 4, text: `Target ${chartValueText(target, data.measure, true)}` } };
}

// horizontalBarLayout places a horizontal bar chart: one band per category,
// top to bottom in the pivot's order (so Largest first reads as a ranking),
// one bar per series in the band, measured along a value axis at the bottom
// that starts at zero. Category names sit at the left, cut to fit; a data
// label sits past the end of its bar; a target is a line up the plot.
export function horizontalBarLayout(size, data) {
	const width = Math.max(280, size.width - 24);
	const height = plotHeightFor(size);
	const longest = Math.max(0, ...data.categories.map((category) => String(category.label).length));
	const labelRoom = Math.min(Math.round(width * .32), Math.max(40, Math.min(22, longest) * 6 + 10));
	const widest = data.config.showLabels ? Math.max(0, ...data.series.flatMap((series) => series.values.filter((value) => value !== null).map((value) => dataLabelWidth(chartLabelText(value, series.measure || data.measure, series.values))))) : 0;
	const changes = periodChanges(data);
	const plot = { left: labelRoom, top: data.config.showLegend ? legendRoom(data, width, size, height, 14) : 14, right: (data.config.showLabels ? Math.max(40, Math.min(width * .25, widest + 6)) : 16) + (changes ? changeWidth : 0), bottom: 24 + noteRoom(data, width, size.height) };
	const plotWidth = Math.max(1, width - plot.left - plot.right);
	const plotHeight = Math.max(1, height - plot.top - plot.bottom);
	const plotted = data.series.flatMap((series) => series.values).filter((value) => value !== null);
	const target = shownTarget(data);
	const values = target !== null ? [...plotted, target] : plotted;
	const axis = values.length ? niceAxis([0, ...values]) : { low: 0, high: 1, ticks: [0, 1] };
	const span = axis.high - axis.low || 1;
	const xFor = (value) => plot.left + (value - axis.low) / span * plotWidth;
	const zero = xFor(Math.min(axis.high, Math.max(axis.low, 0)));
	const bandHeight = plotHeight / Math.max(1, data.categories.length);
	const groupHeight = Math.min(bandHeight * .76, 40);
	const barHeight = Math.max(1, groupHeight / Math.max(1, data.series.length));
	const labelled = Boolean(data.config.showLabels) && barHeight >= 8;
	const bars = [];
	data.categories.forEach((category, categoryIndex) => {
		data.series.forEach((series, seriesIndex) => {
			const value = series.values[categoryIndex];
			if (value === null) return;
			const y = plot.top + bandHeight * categoryIndex + (bandHeight - groupHeight) / 2 + barHeight * seriesIndex;
			const end = xFor(value);
			const x = Math.min(end, zero);
			const barWidth = Math.max(1, Math.abs(end - zero));
			bars.push({
				categoryIndex, seriesIndex, value, x, y, width: barWidth, height: Math.max(1, barHeight - 1),
				label: labelled ? { x: value >= 0 ? x + barWidth + 3 : x - 3, y: y + barHeight / 2 + 3, anchor: value >= 0 ? "start" : "end" } : null,
			});
		});
	});
	// A name every band when they fit (about 11px each), otherwise every few.
	const step = Math.max(1, Math.ceil(11 / Math.max(1, bandHeight)));
	const room = Math.max(3, Math.floor((labelRoom - 8) / 6));
	const categoryLabels = data.categories.flatMap((category, index) => (index % step ? [] : [{
		x: plot.left - 6, y: plot.top + bandHeight * (index + .5) + 3,
		text: String(category.label).length > room ? `${String(category.label).slice(0, room - 1)}…` : String(category.label),
	}]));
	const ticks = axis.ticks.map((value) => ({ x: xFor(value), value }));
	const targetMark = target !== null
		? { x: xFor(target), y1: plot.top, y2: height - plot.bottom, label: { x: xFor(target), y: plot.top - 3, text: `Target ${chartValueText(target, data.measure, true)}` } }
		: null;
	// Each pair's change stands past its longer bar (and that bar's label).
	const marksOfChange = (changes || []).flatMap((change, index) => {
		if (!change) return [];
		const end = Math.max(zero, ...bars.filter((bar) => bar.categoryIndex === index).map((bar) => bar.x + bar.width));
		return [{ x: end + 4 + (labelled ? widest + 4 : 0), y: plot.top + bandHeight * (index + .5) + 3, text: change.text }];
	});
	return { width, height, plot, zero, bars, changes: marksOfChange, categoryLabels, ticks, target: targetMark, axisY: height - plot.bottom };
}

// horizontalBarsHeight is how tall a card of this width has to be for a bar
// chart across to name every category and, when it shows data labels, to have
// room for them; 0 for any other chart.
export function horizontalBarsHeight(width, data) {
	if (data?.config?.type !== "horizontal_bar" || data.config.showTable || !data.categories.length) return 0;
	const inner = Math.max(280, width - 24);
	const roomy = { width, height: maximumChartSize.height };
	const top = data.config.showLegend ? legendRoom(data, inner, roomy, plotHeightFor(roomy), 14) : 14;
	// A label needs a bar of 8px, and bars side by side share at most 40px.
	const band = Math.max(13, data.config.showLabels && data.series.length <= 5 ? 11 * data.series.length : 0);
	return Math.ceil(62 + top + 24 + noteRoom(data, inner, roomy.height) + band * data.categories.length);
}

// legendLayout fits the legend across the top of a card (labels up to 120px
// of 8px text) in at most two lines, so it never takes the plot's room. What
// does not fit is counted in a last "+N more" entry that names the rest.
export const maximumLegendRows = 2;
// A name is cut at legendLabelWidth pixels (whole on hover): "Sum of Net sales
// (Moving average)" fits, so values summing one field stay told apart.
export const legendLabelWidth = 240;
// An 11px bold label is about 6.1px a character.
const legendCharacterWidth = 6.1;
const legendEntryWidth = (label) => 11 + Math.min(legendLabelWidth, String(label).length * legendCharacterWidth) + 8;
export function legendLayout(data, width) {
	const items = legendItems(data);
	const room = Math.max(120, width - 22);
	const shown = [];
	let rows = 1;
	let used = 0;
	for (const item of items) {
		const itemWidth = legendEntryWidth(item.label);
		if (used && used + itemWidth > room) {
			if (rows === maximumLegendRows) break;
			rows += 1;
			used = 0;
		}
		shown.push(item);
		used += itemWidth;
	}
	// The "+N more" entry needs room on the last line too.
	while (shown.length < items.length && shown.length > 1 && used && used + legendEntryWidth(`+${items.length - shown.length} more`) > room) {
		used -= legendEntryWidth(shown.pop().label);
	}
	return { shown, hidden: items.slice(shown.length), rows };
}

// legendRows is how many lines the legend takes, so the plot starts below it.
export function legendRows(data, width) {
	return legendVisible(data) ? legendLayout(data, width).rows : 1;
}

// cartesianScale lays out the plot area and maps values to heights.
export function cartesianScale(size, data) {
	const width = Math.max(280, size.width - 24);
	const height = plotHeightFor(size);
	// Values on the secondary axis are measured at the right on a scale of their own.
	const onRight = data.config.type === "stacked_bar" ? [] : data.series.filter((series) => series.secondary);
	const rightValues = onRight.flatMap((series) => series.values).filter((value) => value !== null);
	// An axis title takes a line of its own beside its axis, and a footnote
	// (partial periods, rows not shown) the lines under it, so they never overlap.
	const note = noteRoom(data, width, size.height);
	// A short card keeps its names close under the axis, to leave the plot room.
	const short = height < shortDrawing;
	const plot = { left: data.config.yTitle ? 64 : 48, top: (data.config.showLegend ? legendRoom(data, width, size, height, 14) : 14) + (periodChanges(data) ? changeRoom : 0), right: rightValues.length ? (data.config.rightTitle ? 68 : 52) : 12, bottom: (short ? 28 : 42) + (data.config.xTitle ? 16 : 0) + note };
	const plotWidth = Math.max(1, width - plot.left - plot.right);
	const plotHeight = Math.max(1, height - plot.top - plot.bottom);
	const plotted = data.steps ? data.steps.flatMap((step) => [step.from, step.to]) : data.config.type === "stacked_bar" ? stackedExtents(data) : data.series.filter((series) => !(rightValues.length && series.secondary)).flatMap((series) => series.values).filter((value) => value !== null);
	// A target line is in view, even above every bar, unless it is too far
	// from the values to show without flattening them (see targetOutside).
	const target = shownTarget(data);
	const trends = data.config.trendline && !data.steps ? trendEnds(data, (series) => !(rightValues.length && series.secondary)) : [];
	const values = [...plotted, ...(plotted.length && target !== null ? [target] : []), ...trends];
	// Round ticks (steps of 1, 2 or 5). Bars and areas stand on zero; a line may
	// leave it out when its values sit far from it, so a weekly trend is not flat.
	// A line's axis fits its values; an area, filled to the axis, starts at zero.
	const fromZero = data.config.type !== "line" || data.config.area === true;
	const automatic = values.length ? niceAxis(fromZero ? [0, ...values] : values) : { low: 0, high: 1, ticks: [0, 1] };
	const axis = boundedAxis(automatic, data.config.axisMin, data.config.axisMax);
	const minimum = axis.low;
	const maximum = axis.high;
	const span = maximum - minimum || 1;
	// A value beyond a bound set by hand stops at the edge of the plot.
	const yFor = (value) => plot.top + (maximum - Math.min(maximum, Math.max(minimum, value))) / span * plotHeight;
	return {
		width, height, plot, plotWidth, plotHeight, ...(short ? { labelDrop: 14 } : {}), minimum, maximum, span, yFor, baseline: yFor(Math.min(maximum, Math.max(minimum, 0))), ticks: axis.ticks,
		axisTitles: axisTitlePlaces(data.config, width, height - note, plot, plotWidth, plotHeight),
		categoryWidth: plotWidth / Math.max(1, data.categories.length),
		secondary: rightValues.length ? secondaryScale(rightValues, onRight, data, plot, plotHeight) : null,
	};
}

// noteRoom is the height the chart's footnote takes at the foot of the card:
// a line of 11px text (about 6px a letter) for each line it wraps to.
export const noteRoom = (data, width, cardHeight) => 15 * noteLines(data, width, cardHeight);

// pictureNote is that footnote in a picture of the chart, without the advice
// on what to change, which is for the person with the chart open.
export const pictureNote = (text) => String(text || "").split(" · ").filter((part) => !/^(Switch rows\/columns|narrow the pivot|choose fewer cells|clear Minimum)/.test(part)).join(" · ");

// noteLines is how many lines the footnote is given: up to three, or two on a
// short card, where the plot needs the room more. The whole of it is read on
// hover.
export function noteLines(data, width, cardHeight = Infinity) {
	const text = truncationText(data);
	if (!text) return 0;
	const most = cardHeight < 270 ? 2 : 3;
	return Math.min(most, Math.ceil((text.length * 6) / Math.max(1, width - 24)));
}

// A drawing shorter than this has its axis names moved up to it.
const shortDrawing = 190;

// axisTitlePlaces is where a chart's axis titles go: the horizontal one
// centred under the category labels, the vertical one turned up beside the
// value labels. Empty when the chart has neither.
export function axisTitlePlaces(config, width, height, plot, plotWidth, plotHeight) {
	const places = [];
	if (config.xTitle) places.push({ text: config.xTitle, x: plot.left + plotWidth / 2, y: height - 6, rotate: 0 });
	if (config.yTitle) places.push({ text: config.yTitle, x: 12, y: plot.top + plotHeight / 2, rotate: -90 });
	if (config.rightTitle && plot.right > 12) places.push({ text: config.rightTitle, x: width - 10, y: plot.top + plotHeight / 2, rotate: 90 });
	return places;
}

// ticksBetween are an axis's ticks, a step apart. They are counted, not summed:
// adding a step to a number of a much greater size leaves it as it was, and a
// sum would never reach the end.
function ticksBetween(first, last, step) {
	const ticks = [];
	for (let at = 0; at <= 20 && first + at * step <= last; at += 1) ticks.push(Number((first + at * step).toPrecision(12)));
	return ticks;
}

// boundedAxis is an automatic axis with the minimum or maximum set by hand put
// in its place. Ticks keep a round step and start from the minimum, as a
// spreadsheet chart's do.
export function boundedAxis(axis, axisMin, axisMax) {
	const setMin = Number.isFinite(axisMin);
	const setMax = Number.isFinite(axisMax);
	if (!setMin && !setMax) return axis;
	let low = setMin ? axisMin : axis.low;
	let high = setMax ? axisMax : axis.high;
	if (low >= high) {
		if (setMin) high = low + Math.abs(low || 1);
		else low = high - Math.abs(high || 1);
	}
	const rough = (high - low) / 4;
	const power = 10 ** Math.floor(Math.log10(rough));
	const step = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough);
	return { low, high, span: high - low, ticks: ticksBetween(low, high + step / 1000, step) };
}

// secondaryScale is the right-hand axis: round ticks for the values plotted on
// it, standing on zero when they are bars, in their own number format.
function secondaryScale(values, series, data, plot, plotHeight) {
	const lines = data.config.type === "line" || series.every((item) => item.line);
	const trends = data.config.trendline ? trendEnds(data, (item) => item.secondary) : [];
	const axis = boundedAxis(niceAxis(lines ? [...values, ...trends] : [0, ...values, ...trends]), data.config.rightMin, data.config.rightMax);
	const span = axis.high - axis.low || 1;
	// A value beyond a bound set by hand stops at the edge of the plot.
	const yFor = (value) => plot.top + (axis.high - Math.min(axis.high, Math.max(axis.low, value))) / span * plotHeight;
	return { minimum: axis.low, maximum: axis.high, ticks: axis.ticks, yFor, baseline: yFor(Math.min(axis.high, Math.max(axis.low, 0))), measure: series[0].measure || data.measure };
}

// trendOf fits a straight line (least squares) through a series' values, each
// category a step along, as a spreadsheet's linear trendline does: the value
// it starts and ends at, and its change per category. Null with fewer than two
// values. `leftOut` says which categories are not counted: partial periods, as
// a month with four days in would tilt the line.
export function trendOf(series, leftOut = () => false) {
	const points = series.values.map((value, index) => [index, value]).filter(([index, value]) => value !== null && !leftOut(index));
	if (points.length < 2) return null;
	const mean = (at) => points.reduce((total, point) => total + point[at], 0) / points.length;
	const [middle, average] = [mean(0), mean(1)];
	const slope = points.reduce((total, [index, value]) => total + (index - middle) * (value - average), 0) / points.reduce((total, [index]) => total + (index - middle) ** 2, 0);
	const at = (index) => average + slope * (index - middle);
	const [first, last] = [points[0][0], points.at(-1)[0]];
	return { first, last, from: at(first), to: at(last), slope };
}
const seriesTrend = (data, seriesIndex) => trendOf(data.series[seriesIndex], (index) => Boolean(partialAt(data, index, seriesIndex)));
const trendEnds = (data, picked) => data.series.flatMap((series, index) => {
	const trend = picked(series) ? seriesTrend(data, index) : null;
	return trend ? [trend.from, trend.to] : [];
});

// trendsDrawn is whether a chart draws a trendline over any series.
const hasTrends = (data) => data.config.trendline === true && !data.steps && ["bar", "line"].includes(data.config.type);
export const trendsDrawn = (data) => hasTrends(data) && data.series.some((_, index) => seriesTrend(data, index));

// trendNote says beside the partial periods that the trendline leaves them
// out, and that a series left with fewer than two whole ones has none.
function trendNote(data) {
	if (!hasTrends(data) || !data.series.some((series, at) => series.values.some((value, index) => value !== null && partialAt(data, index, at)))) return "";
	const drawn = data.series.filter((_, index) => seriesTrend(data, index)).length;
	if (!drawn) return "No trendline: it needs two whole periods";
	const several = data.series.length > 1;
	return `${several ? "Trendlines leave" : "The trendline leaves"} partial periods out${drawn < data.series.length ? "; a series with fewer than two whole ones has none" : ""}`;
}

// trendLines places each series' trendline, cut where it leaves an axis whose
// bounds were set by hand.
export function trendLines(data, scale) {
	if (!data.config.trendline) return [];
	return data.series.flatMap((series, seriesIndex) => {
		const trend = seriesTrend(data, seriesIndex);
		if (!trend) return [];
		const axis = seriesScale(scale, series);
		const measure = series.measure || data.measure;
		const inside = (value) => Math.min(axis.maximum, Math.max(axis.minimum, value));
		const end = (index, value) => {
			const kept = inside(value);
			return { x: scale.plot.left + scale.categoryWidth * ((trend.slope ? index + (kept - value) / trend.slope : index) + .5), y: axis.yFor(kept) };
		};
		if (Math.max(trend.from, trend.to) < axis.minimum || Math.min(trend.from, trend.to) > axis.maximum) return [];
		const [from, to] = [end(trend.first, trend.from), end(trend.last, trend.to)];
		const partial = series.values.some((value, index) => value !== null && partialAt(data, index, seriesIndex)) ? " Partial periods are left out." : "";
		return [{ seriesIndex, x1: from.x, y1: from.y, x2: to.x, y2: to.y, title: `${data.valueLabel || series.label}: linear trend from ${chartValueText(trend.from, measure, true)} to ${chartValueText(trend.to, measure, true)}.${partial}` }];
	});
}

// seriesScale is the axis a series is measured on: the right one when it is on
// the secondary axis, otherwise the left.
export const seriesScale = (scale, series) => (series?.secondary && scale.secondary ? scale.secondary : scale);

// secondaryTicks are the right-hand axis's labels, top down, or none.
export function secondaryTicks(scale) {
	if (!scale.secondary) return [];
	return [...scale.secondary.ticks].reverse().map((value) => ({ y: scale.secondary.yFor(value), value, x: scale.width - scale.plot.right + 6 }));
}

// stackedExtents are the top and bottom of every stacked bar: positive values
// stack up from zero and negative ones down.
function stackedExtents(data) {
	return data.categories.flatMap((_, categoryIndex) => {
		let up = 0;
		let down = 0;
		for (const series of data.series) {
			const value = series.values[categoryIndex];
			if (value === null) continue;
			if (series.line) {
				// A line over stacked bars is drawn at its own height, not stacked.
				up = Math.max(up, value);
				down = Math.min(down, value);
				continue;
			}
			if (value >= 0) up += value;
			else down += value;
		}
		return [up, down];
	});
}

// axisTicks are the grid lines, top down, at the scale's round values.
// On a short plot (a small card with a footnote) every other tick is left
// out, keeping zero, so the value labels are a line of text apart.
export function axisTicks(scale) {
	const ticks = [...scale.ticks];
	const gap = ticks.length > 1 ? Math.abs(scale.yFor(ticks[0]) - scale.yFor(ticks[1])) : Infinity;
	const every = gap >= 14 ? 1 : Math.ceil(14 / Math.max(1, gap));
	const zero = Math.max(0, ticks.indexOf(0));
	const kept = every === 1 ? ticks : ticks.filter((_, index) => (index - zero) % every === 0);
	return kept.reverse().map((value) => ({ y: scale.yFor(value), value }));
}

// labelsSuggested says a new bar chart starts with its data labels on: few
// enough bars to read each value (up to suggestedLabelBars), or values so
// close that the bars, standing on zero, look the same height (within
// nearlyEqualShare of each other). The axis is never cut to tell them apart.
export const suggestedLabelBars = 12;
export const nearlyEqualShare = .05;
const barValues = (data) => (!data || !["bar", "horizontal_bar"].includes(data.config?.type) ? [] : data.series.filter((series) => !series.line).flatMap((series) => series.values).filter((value) => Number.isFinite(value)));
export function labelsSuggested(data) {
	const values = barValues(data);
	if (!values.length) return false;
	return values.length <= suggestedLabelBars || (values.length <= maximumChartCategories && nearlyEqual(values));
}

function nearlyEqual(values) {
	const high = Math.max(...values.map(Math.abs));
	return values.length > 1 && high > 0 && Math.max(...values) - Math.min(...values) <= high * nearlyEqualShare;
}

// A chart that sets two periods side by side (Aug beside Sep, as a pivot that
// compares with the previous month draws) writes the change above each pair:
// bars from zero barely differ for a small change, and the axis is never cut to
// show it. periodChanges is, per category, { value, text } or null where there
// is nothing to compare; null for any other chart.
export function periodChanges(data) {
	if (!["bar", "horizontal_bar"].includes(data?.config?.type) || data.series?.length !== 2) return null;
	const [before, after] = data.series;
	const measure = data.measure || {};
	if (before.line || after.line || before.measureIndex !== after.measureIndex || measure.format === "percent" || (measure.showAs && measure.showAs !== "normal")) return null;
	// Parts of periods are not compared: a month so far is not a fall.
	if (before.partial || after.partial || before.partialPoints || after.partialPoints) return null;
	const step = (series) => series.path?.at?.(-1) || {};
	const period = /@(?!weekday$|monthofyear$|by[\d.])/;
	if (step(before).dimension !== step(after).dimension || !period.test(String(step(before).dimension || "")) || !(String(step(before).value) < String(step(after).value))) return null;
	const changes = data.categories.map((_, index) => {
		const [from, to] = [before.values[index], after.values[index]];
		if (from === null || to === null || from === undefined || to === undefined || !Number(from)) return null;
		const value = (to - from) / Math.abs(from);
		const shown = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.abs(value));
		return { value, text: `${Number(value.toFixed(3)) > 0 ? "+" : Number(value.toFixed(3)) < 0 ? "\u2212" : ""}${shown}` };
	});
	return changes.some(Boolean) ? changes : null;
}

// The height of a line of those changes, and their width beside a bar across.
export const changeRoom = 13;
export const changeWidth = 46;

// changeLabels places each change over its pair of upright bars.
export function changeLabels(data, scale, marks) {
	const changes = periodChanges(data);
	// Too narrow a pair to hold its text is left to the table.
	if (!changes || scale.categoryWidth < 38) return [];
	return changes.flatMap((change, index) => {
		if (!change) return [];
		const pair = marks.filter((mark) => mark.categoryIndex === index);
		const top = Math.min(scale.baseline, ...pair.map((mark) => Math.min(mark.y, mark.label ? mark.label.y - 9 : mark.y)));
		return [{ x: scale.plot.left + scale.categoryWidth * (index + .5), y: top - 4, text: change.text }];
	});
}

// closeBarsNote says, in the chart's settings, why bars of nearly equal values
// look the same and what tells them apart. "" for others, and once the axis has
// a minimum of its own.
export function closeBarsNote(data) {
	if (!nearlyEqual(barValues(data)) || Number.isFinite(data.config.axisMin)) return "";
	const read = periodChanges(data) ? "The change is written beside each pair" : data.config.showLabels ? "Their data labels tell them apart" : "Tick Show data labels to tell them apart";
	return `Bars start at zero, so values within ${nearlyEqualShare * 100}% of each other look the same. ${read}${data.config.type === "bar" ? ", or type a Minimum under Vertical axis" : ""}.`;
}

// secondaryAxisSuits says a chart's values are percentages on one side and
// amounts on the other (revenue beside its % of total), so on one scale the
// percentages lie flat along zero. `data` is the chart with its also-plotted
// values on the secondary axis.
export function secondaryAxisSuits(data) {
	if (!data || !["bar", "line"].includes(data.config?.type)) return false;
	const percent = (series) => (series.measure || data.measure)?.format === "percent";
	const left = new Set(data.series.filter((series) => !series.secondary).map(percent));
	const right = new Set(data.series.filter((series) => series.secondary).map(percent));
	return left.size === 1 && right.size === 1 && [...left][0] !== [...right][0];
}

const showsLabel = (data, scale) => Boolean(data.config.showLabels) && scale.categoryWidth >= 34;

// barMarks places every bar: grouped by category, one per series, down from zero for negatives.
// A series drawn as a line over the bars (a combo chart) takes no bar's room.
// With data labels, the bars widen to hold them where the categories have room.
export function barMarks(data, scale) {
	const bars = data.series.map((series, seriesIndex) => ({ series, seriesIndex })).filter(({ series }) => !series.line);
	const labelled = Boolean(data.config.showLabels);
	const labelWidth = (series, value) => dataLabelWidth(chartLabelText(value, series.measure || data.measure, series.values));
	const widest = labelled ? Math.max(0, ...bars.flatMap(({ series }) => series.values.filter((value) => value !== null).map((value) => labelWidth(series, value)))) : 0;
	const groupWidth = Math.max(Math.min(scale.categoryWidth * .76, 60), Math.min(scale.categoryWidth * .94, bars.length * (widest + 2)));
	const barWidth = Math.max(1, groupWidth / Math.max(1, bars.length));
	const marks = [];
	data.categories.forEach((category, categoryIndex) => {
		bars.forEach(({ series, seriesIndex }, slot) => {
			const value = series.values[categoryIndex];
			if (value === null) return;
			const x = scale.plot.left + scale.categoryWidth * categoryIndex + (scale.categoryWidth - groupWidth) / 2 + barWidth * slot;
			const axis = seriesScale(scale, series);
			const y = value >= 0 ? axis.yFor(value) : axis.baseline;
			const height = Math.max(1, Math.abs(axis.yFor(value) - axis.baseline));
			marks.push({
				categoryIndex, seriesIndex, value, x, y, width: Math.max(1, barWidth - 1), height,
				label: labelled ? { x: x + barWidth / 2, y: value >= 0 ? y - 4 : y + height + 10, width: labelWidth(series, value) } : null,
			});
		});
	});
	if (labelled) fitBarLabels(marks, scale);
	return marks;
}

// fitBarLabels keeps the bar labels that can be read: side by side where they
// fit, else every second one a line higher (as beside a Top 10's far taller
// Other bar), else only those that run into no label before them. Fewer than
// half of them would read as a mistake, so then none is drawn; the chart
// settings say so (dataLabelsDrawn).
function fitBarLabels(marks, scale) {
	const meets = (left, right) => (left.width + right.width) / 2 > Math.abs(right.x - left.x) && Math.abs(left.y - right.y) < 11;
	const covers = (label, mark) => label !== mark.label && label.y > mark.y + 1 && label.y - 10 < mark.y + mark.height
		&& Math.min(label.x + label.width / 2, mark.x + mark.width) - Math.max(label.x - label.width / 2, mark.x) > 5;
	const inside = (label) => label.x - label.width / 2 >= 0 && label.x + label.width / 2 <= scale.width;
	// Each label only meets those near it, so a wide chart is not compared all with all.
	const near = (index) => marks.slice(Math.max(0, index - 12), index + 13);
	const fits = (label, index, others) => inside(label) && !others.some((other) => other && other !== label && meets(label, other)) && !near(index).some((mark) => covers(label, mark));
	const settled = (labels) => labels.every((label, index) => fits(label, index, labels.slice(Math.max(0, index - 12), index + 13)));
	const level = marks.map((mark) => mark.label);
	const lifted = level.map((label, index) => (index % 2 ? { ...label, y: label.y + (marks[index].value >= 0 ? -12 : 12) } : label));
	let chosen = level;
	if (!settled(level)) {
		if (settled(lifted) && lifted.every((label) => label.y >= scale.plot.top - 2)) chosen = lifted;
		else {
			const kept = [];
			level.forEach((label, index) => { kept.push(fits(label, index, kept.slice(-12)) ? label : null); });
			chosen = kept.filter(Boolean).length * 2 >= kept.length ? kept : kept.map(() => null);
		}
	}
	marks.forEach((mark, index) => { mark.label = chosen[index] ? { x: chosen[index].x, y: chosen[index].y } : null; });
}

// dataLabelsDrawn counts the values a chart draws at a size and those that
// get their data label, for the settings to say when labels do not fit.
// Null for a chart without value labels (a scatter chart, a number).
export function dataLabelsDrawn(size, data) {
	if (!data?.config?.showLabels) return null;
	const type = data.config.type;
	let marks = [];
	if (type === "horizontal_bar") marks = horizontalBarLayout(size, data).bars;
	else if (type === "waterfall") {
		const waterfall = waterfallData(data);
		marks = waterfallMarks(waterfall, cartesianScale(size, waterfall)).marks;
	} else if (["bar", "stacked_bar", "line"].includes(type)) {
		const scale = cartesianScale(size, data);
		marks = [...(type === "bar" ? barMarks(data, scale) : type === "stacked_bar" ? stackedBarMarks(data, scale) : []), ...linePoints(data, scale).flatMap((line) => line.points)];
	} else return null;
	return { values: marks.length, labels: marks.filter((mark) => mark.label).length };
}

// dataLabelsNote says, beside Show data labels, that the labels do not fit.
export function dataLabelsNote(size, data) {
	const drawn = dataLabelsDrawn(size, data);
	if (!drawn?.values || drawn.labels === drawn.values) return "";
	// A stacked bar's thin segments have never had one: only none at all is told.
	if (drawn.labels && data.config.type === "stacked_bar") return "";
	const why = drawn.labels ? "Some data labels do not fit at this size and are left out." : "The data labels do not fit at this size, so none is drawn.";
	return `${why} Make the chart larger, or choose ${data.config.type === "horizontal_bar" ? "fewer rows" : "Horizontal bar or fewer categories"}.`;
}

// dataLabelWidth is about how wide a data label is: 10px monospaced text.
export const dataLabelWidth = (text) => String(text).length * 6.1;

// stackedBarMarks places one bar per category made of one segment per series,
// positives stacked up from zero and negatives down. A segment is labelled only
// when it is tall enough to hold the label.
export function stackedBarMarks(data, scale) {
	const barWidth = Math.max(1, Math.min(scale.categoryWidth * .6, 48));
	const marks = [];
	data.categories.forEach((category, categoryIndex) => {
		let up = 0;
		let down = 0;
		const x = scale.plot.left + scale.categoryWidth * categoryIndex + (scale.categoryWidth - barWidth) / 2;
		data.series.forEach((series, seriesIndex) => {
			const value = series.values[categoryIndex];
			if (series.line || value === null || value === 0) return;
			const from = value >= 0 ? up : down;
			const to = from + value;
			if (value >= 0) up = to;
			else down = to;
			const y = Math.min(scale.yFor(from), scale.yFor(to));
			const height = Math.max(1, Math.abs(scale.yFor(to) - scale.yFor(from)));
			marks.push({
				categoryIndex, seriesIndex, value, x, y, width: barWidth, height,
				label: showsLabel(data, scale) && height >= 14 ? { x: x + barWidth / 2, y: y + height / 2 + 3 } : null,
			});
		});
	});
	return marks;
}

// --- Waterfall --------------------------------------------------------------

// The colours of a waterfall's bars: rises and falls in the gain and loss
// colours numbers use, starting and ending balances in the first series colour.
export const waterfallColors = { start: "var(--series-1)", increase: "var(--positive)", decrease: "var(--negative)", total: "var(--series-1)" };
export const waterfallKindLabels = { start: "Start", increase: "Increase", decrease: "Decrease", total: "Total" };

// waterfallData turns a chart's data into a waterfall: each row's total is a
// step up or down from where the last one ended, and a Total bar at the end
// stands on zero at the sum. With "First value is the starting balance" the
// first row is a bar of its own from zero, as in a bridge from budget to actual.
// A row with no value is left out of the running total.
export function waterfallData(data) {
	const fromStart = data.config.waterfallStart === true;
	let running = 0;
	const steps = [];
	data.totals.forEach((value, categoryIndex) => {
		if (value === null) return;
		if (fromStart && !steps.length) {
			running = value;
			steps.push({ categoryIndex, kind: "start", from: 0, to: value, value });
			return;
		}
		const from = running;
		running += value;
		steps.push({ categoryIndex, kind: value >= 0 ? "increase" : "decrease", from, to: running, value });
	});
	const totalIndex = data.categories.length;
	steps.push({ categoryIndex: totalIndex, kind: "total", from: 0, to: running, value: running });
	return {
		...data,
		categories: [...data.categories, { key: "\u001etotal", label: waterfallKindLabels.total, path: [], total: true }],
		series: [{ key: "waterfall", label: data.series[0]?.label || "", path: [], measure: data.measure, values: [...data.totals, running] }],
		steps,
	};
}

// waterfallMarks places a waterfall's bars, with a thin connector from the end
// of each bar to the start of the next. A label is the change, signed
// (+$1.2M, −$0.4M), or the balance on a start or total bar.
export function waterfallMarks(data, scale) {
	const barWidth = Math.max(1, Math.min(scale.categoryWidth * .6, 48));
	const marks = data.steps.map((step) => {
		const x = scale.plot.left + scale.categoryWidth * step.categoryIndex + (scale.categoryWidth - barWidth) / 2;
		const top = scale.yFor(Math.max(step.from, step.to));
		const bottom = scale.yFor(Math.min(step.from, step.to));
		const height = Math.max(1, bottom - top);
		// A label sits past the end a bar points to: above a rise, below a fall.
		const below = step.kind === "increase" || step.kind === "decrease" ? step.to < step.from : step.value < 0;
		return {
			...step, x, y: top, width: barWidth, height, color: waterfallColors[step.kind],
			label: showsLabel(data, scale) ? { x: x + barWidth / 2, y: below ? top + height + 10 : top - 4 } : null,
		};
	});
	const connectors = marks.slice(0, -1).map((mark, index) => ({ x1: mark.x + mark.width, x2: marks[index + 1].x, y: scale.yFor(mark.to) }));
	return { marks, connectors };
}

// waterfallCategoryLabels are the names under a waterfall's bars, as any
// chart's, except that the Total is always named: when names are skipped for
// room, the one nearest it gives way.
export function waterfallCategoryLabels(data, scale) {
	const labels = categoryLabels(data, scale);
	const total = { x: scale.plot.left + scale.categoryWidth * (data.categories.length - .5), y: categoryLabelY(scale), text: waterfallKindLabels.total };
	if (labels.at(-1)?.text === total.text && Math.abs(labels.at(-1).x - total.x) < 1) return labels;
	return [...labels.slice(0, -1).filter((label) => total.x - label.x >= 60), total];
}

// waterfallLabelText is a bar's label: a change with its sign, or a balance.
export function waterfallLabelText(step, measure) {
	if (step.kind === "start" || step.kind === "total") return chartValueText(step.value, measure, true);
	const text = chartValueText(Math.abs(step.value), measure, true);
	return step.value < 0 ? `\u2212${text}` : `+${text}`;
}

// waterfallTitle is a bar's hover text: "West · Increase: $1,234 (running total $5,678)".
export function waterfallTitle(data, step) {
	const label = data.categories[step.categoryIndex]?.label ?? "";
	const value = chartValueText(step.value, data.measure);
	if (step.kind === "total") return `${label}: ${value}`;
	if (step.kind === "start") return `${label} · ${waterfallKindLabels.start}: ${value}`;
	return `${label} · ${waterfallKindLabels[step.kind]}: ${step.value < 0 ? "\u2212" : "+"}${chartValueText(Math.abs(step.value), data.measure)} (running total ${chartValueText(step.to, data.measure)})`;
}

function arcPoint(cx, cy, radius, angle) {
	return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
}

// slicePath is the outline of one slice (or ring segment when inner > 0).
function slicePath(cx, cy, radius, inner, start, end) {
	// A whole circle cannot be one arc, so it is drawn as two halves.
	if (end - start >= Math.PI * 2 - 1e-9) {
		const half = start + Math.PI;
		return `${slicePath(cx, cy, radius, inner, start, half)} ${slicePath(cx, cy, radius, inner, half, start + Math.PI * 2)}`;
	}
	const large = end - start > Math.PI ? 1 : 0;
	const outerStart = arcPoint(cx, cy, radius, start);
	const outerEnd = arcPoint(cx, cy, radius, end);
	if (!inner) return `M ${cx} ${cy} L ${outerStart.x} ${outerStart.y} A ${radius} ${radius} 0 ${large} 1 ${outerEnd.x} ${outerEnd.y} Z`;
	const innerEnd = arcPoint(cx, cy, inner, end);
	const innerStart = arcPoint(cx, cy, inner, start);
	return `M ${outerStart.x} ${outerStart.y} A ${radius} ${radius} 0 ${large} 1 ${outerEnd.x} ${outerEnd.y} L ${innerEnd.x} ${innerEnd.y} A ${inner} ${inner} 0 ${large} 0 ${innerStart.x} ${innerStart.y} Z`;
}

// pieSlices lays out one slice per category from its total, clockwise from the
// top. Zero, negative and missing totals cannot be a slice and are counted in
// `skipped`. A donut is a pie with its middle cut out.
export function pieSlices(data, size) {
	const width = Math.max(280, size.width - 24);
	const height = plotHeightFor(size);
	// The pie sits below its legend rather than under it.
	const top = legendVisible(data) ? legendRoom(data, width, size, height, 6) : 0;
	const radius = Math.max(20, Math.min(width, height - top) / 2 - 10);
	const inner = data.config.type === "donut" ? radius * .58 : 0;
	const cx = width / 2;
	const cy = top + (height - top) / 2;
	const positive = data.totals.map((value, categoryIndex) => ({ value, categoryIndex })).filter(({ value }) => value !== null && value > 0);
	const sum = positive.reduce((total, { value }) => total + value, 0);
	let angle = -Math.PI / 2;
	const slices = positive.map(({ value, categoryIndex }) => {
		const share = value / sum;
		const start = angle;
		const end = angle + share * Math.PI * 2;
		angle = end;
		const middle = (start + end) / 2;
		const labelAt = arcPoint(cx, cy, inner ? (radius + inner) / 2 : radius * .66, middle);
		return {
			categoryIndex, value, share, color: seriesColor(data, categoryIndex), path: slicePath(cx, cy, radius, inner, start, end),
			label: data.config.showLabels && share >= .04 ? { x: labelAt.x, y: labelAt.y + 3, text: `${Math.round(share * 100)}%` } : null,
		};
	});
	return { width, height, cx, cy, radius, inner, sum, slices, skipped: data.totals.length - positive.length };
}

// niceAxis picks round tick values (steps of 1, 2 or 5 times a power of ten)
// that cover the values. The axis starts at zero unless the values sit far
// from it, as when every value is within a sixth of the largest.
export function niceAxis(values) {
	let low = Math.min(...values);
	let high = Math.max(...values);
	if (low >= 0 && low < high * 5 / 6) low = 0;
	if (high <= 0 && high > low * 5 / 6) high = 0;
	if (low === high) {
		const pad = Math.abs(low) * .1 || 1;
		low -= pad;
		high += pad;
	}
	const rough = (high - low) / 4;
	const power = 10 ** Math.floor(Math.log10(rough));
	// Shares that add up to 1.0000000000000002 still end the axis at 100%.
	const step = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough * (1 - 1e-9));
	const first = Math.floor(low / step + 1e-9) * step;
	const last = Math.ceil(high / step - 1e-9) * step;
	return { low: first, high: last, span: last - first || 1, ticks: ticksBetween(first, last + step / 2, step) };
}

// denseMarkers says whether a line's points sit closer than 8 pixels apart, too
// close for each to show a marker.
export function denseMarkers(scale, data) {
	const across = scale.width - scale.plot.left - scale.plot.right;
	return data.categories.length > 1 && across / data.categories.length < 8;
}

// axisTickTexts labels a row of ticks as briefly as possible while keeping
// neighbouring ticks distinct: compact form with up to three decimal places,
// then the full number with as many as it takes. Ticks of one size have the
// same decimals ($14.62, $14.60, $14.58), as an axis's do.
export function axisTickTexts(values, measure) {
	const distinct = (texts) => new Set(texts).size === texts.length;
	const places = (text) => /\.(\d+)/.exec(text)?.[1].length || 0;
	const size = (text) => /[KMBT%]?$/.exec(text)[0];
	const even = (texts) => {
		const most = new Map();
		for (const text of texts) most.set(size(text), Math.max(most.get(size(text)) || 0, places(text)));
		return texts.map((text, index) => (values[index] === 0 || places(text) === most.get(size(text)) ? text : chartValueText(values[index], { ...measure, decimals: most.get(size(text)) }, true, true)));
	};
	const unit = billionsCode(measure, values);
	if (unit && (measure.decimals === undefined || measure.decimals === null || measure.decimals === "")) {
		const write = unitTexts(values, unit, 0);
		return values.map(write);
	}
	let texts = values.map((value) => chartValueText(value, measure, true));
	if (distinct(texts)) return even(texts);
	// Thousands with three decimals are no shorter than the number: $29,502, not $29.502K.
	const most = Math.max(...values.map(Math.abs)) < 1e6 ? 2 : 3;
	for (let decimals = 1; decimals <= most; decimals++) {
		texts = values.map((value) => chartValueText(value, { ...measure, decimals }, true));
		if (distinct(texts)) return even(texts);
	}
	for (let decimals = 0; decimals <= 6; decimals++) {
		texts = values.map((value) => chartValueText(value, { ...measure, decimals }, false));
		if (distinct(texts)) return texts;
	}
	return texts;
}

// scatterLayout maps each point's two values onto the plot, with round ticks
// on each axis.
export function scatterLayout(data, size) {
	const width = Math.max(280, size.width - 24);
	const height = plotHeightFor(size);
	const plot = { left: 60, top: legendVisible(data) ? legendRoom(data, width, size, height, 14) : 14, right: 16, bottom: 40 };
	const plotWidth = Math.max(1, width - plot.left - plot.right);
	const plotHeight = Math.max(1, height - plot.top - plot.bottom);
	const xAxis = niceAxis(data.points.map((point) => point.x));
	const yAxis = niceAxis(data.points.map((point) => point.y));
	const xFor = (value) => plot.left + (value - xAxis.low) / xAxis.span * plotWidth;
	const yFor = (value) => plot.top + (yAxis.high - value) / yAxis.span * plotHeight;
	const xTexts = axisTickTexts(xAxis.ticks, data.measure);
	const yTexts = axisTickTexts(yAxis.ticks, data.yMeasure);
	return {
		width, height, plot, plotWidth, plotHeight,
		xTicks: xAxis.ticks.map((value, index) => ({ x: xFor(value), value, text: xTexts[index] })),
		yTicks: yAxis.ticks.map((value, index) => ({ y: yFor(value), value, text: yTexts[index] })),
		points: data.points.map((point) => ({ ...point, cx: xFor(point.x), cy: yFor(point.y) })),
	};
}

// linePoints places each series' line and its points: every series of a line
// chart, and on a bar chart the series drawn as lines over the bars. On an
// area chart each line also has `area`, the space between it and the zero
// line, filled.
export function linePoints(data, scale) {
	return data.series.map((series, seriesIndex) => ({ series, seriesIndex })).filter(({ series }) => data.config.type === "line" || series.line).map(({ series, seriesIndex }) => {
		let path = "";
		// A step to or from a period the data covers only in part is drawn
		// dashed, so a short month does not read as a fall.
		let partialPath = "";
		const points = [];
		const axis = seriesScale(scale, series);
		series.values.forEach((value, categoryIndex) => {
			if (value === null) return;
			const x = scale.plot.left + scale.categoryWidth * (categoryIndex + .5);
			const y = axis.yFor(value);
			const partial = Boolean(partialAt(data, categoryIndex, seriesIndex));
			const before = points.at(-1);
			if (before && (partial || before.partial)) {
				partialPath += ` M ${before.x} ${before.y} L ${x} ${y}`;
				path += ` M ${x} ${y}`;
			} else path += `${path ? " L" : "M"} ${x} ${y}`;
			points.push({ categoryIndex, value, x, y, ...(partial ? { partial: true } : {}), label: showsLabel(data, scale) ? { x, y: y - 7 } : null });
		});
		const filled = data.config.type === "line" && data.config.area === true && points.length > 1;
		const area = filled ? `M ${points[0].x} ${axis.baseline} ${points.map((point) => `L ${point.x} ${point.y}`).join(" ")} L ${points.at(-1).x} ${axis.baseline} Z` : "";
		return { seriesIndex, path: path.trim(), points, ...(partialPath ? { partialPath: partialPath.trim() } : {}), ...(area ? { area } : {}) };
	});
}

// sharedLeadingWords is the phrase every label starts with when it ends in
// "of" ("Week of "), or "". A shared word such as "North" in "North East" is
// part of the name and stays.
export function sharedLeadingWords(labels) {
	if (labels.length < 2) return "";
	let shared = String(labels[0]);
	for (const label of labels.slice(1)) {
		let length = 0;
		while (length < shared.length && length < label.length && shared[length] === label[length]) length += 1;
		shared = shared.slice(0, length);
	}
	const words = /^(.*\bof )/i.exec(shared)?.[1] || "";
	if (!words) return "";
	return labels.every((label) => String(label).length > words.length) ? words : "";
}

// categoryLabels are the axis labels: every nth category so they do not
// collide, shortened if long. Words every label starts with ("Week of ") are
// left out of the axis, so the part that differs shows; the hover text keeps
// the whole label.
// categoryLabelY is where the names under the axis sit: just below it, above
// any axis title and footnote the plot leaves room for.
export const categoryLabelY = (scale) => scale.height - scale.plot.bottom + (scale.labelDrop ?? 23);

// A bar chart with few enough bars names every bar, as a spreadsheet's does:
// a name too long for its bar wraps onto a second line. Bars narrower than
// this take every nth name instead.
export const everyBarLabelWidth = 30;
// A 9px axis label is about 5px a character.
const axisCharacterWidth = 5;

// The names of the months and weekdays in full, before a partial one's asterisk.
const calendarName = /^(?:January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(?=\*?$)/;

export function categoryLabels(data, scale) {
	const leading = sharedLeadingWords(data.categories.map((category) => String(category.label)));
	const everyBar = alongAxis.has(data.config.type) && scale.categoryWidth >= everyBarLabelWidth;
	const step = everyBar ? 1 : Math.max(1, Math.ceil(data.categories.length / Math.max(1, Math.floor(scale.plotWidth / 75))));
	// Spaced 75px or more apart, a name takes up to 16 letters on one line.
	const perLine = step === 1 && scale.categoryWidth < 75 ? Math.max(3, Math.floor((scale.categoryWidth - 4) / axisCharacterWidth)) : 16;
	const labels = [];
	const names = data.categories.map((category) => String(category.label).slice(leading.length));
	// Months and weekdays too long for their bars are all cut to three letters
	// (Sep, Oct*), as a calendar writes them, not to "Septem…".
	const short = names.some((name) => name.length > perLine) && names.every((name) => calendarName.test(name) || name.length <= perLine);
	data.categories.forEach((category, index) => {
		if (index % step) return;
		const label = short ? names[index].replace(calendarName, (name) => name.slice(0, 3)) : names[index];
		const lines = perLine < 16 ? wrappedLabel(label, perLine) : [label.length > 16 ? `${label.slice(0, 15)}…` : label];
		labels.push({
			x: scale.plot.left + scale.categoryWidth * (index + .5),
			y: categoryLabelY(scale),
			text: lines.join(" "),
			...(lines.length > 1 ? { lines } : {}),
		});
	});
	return labels;
}

// wrappedLabel breaks a name into at most two lines of `width` letters at a
// space, the second cut short with "…" when the name runs on. A word too long
// for the line is cut short rather than split.
export function wrappedLabel(label, width) {
	if (label.length <= width) return [label];
	const cut = (text) => (text.length > width ? `${text.slice(0, width - 1)}…` : text);
	const space = label.lastIndexOf(" ", width);
	if (space <= 0) return [cut(label)];
	const rest = label.slice(space).trim();
	return rest ? [label.slice(0, space), cut(rest)] : [label.slice(0, space)];
}

// markTitle is the hover text of a bar or point.
// With bars coloured by the target it also says how far above or below it the bar is.
export function markTitle(data, categoryIndex, seriesIndex, value) {
	const series = data.series[seriesIndex];
	const measure = series.measure || data.measure;
	const text = `${data.categories[categoryIndex].label} · ${series.label}: ${chartValueText(value, measure)}`;
	if (!targetColoured(data) || series.line || !Number.isFinite(Number(value))) return text;
	const gap = Number(value) - data.config.target;
	return `${text} · ${gap === 0 ? "on target" : `${chartValueText(Math.abs(gap), measure)} ${gap > 0 ? "above" : "below"} target`}`;
}

// sliceTitle is the hover text of a pie slice: its value and share.
export const sliceTitle = (data, slice) => `${data.categories[slice.categoryIndex].label}: ${chartValueText(slice.value, data.measure)} (${Math.round(slice.share * 1000) / 10}%)`;

// pointTitle is the hover text of a scatter point: both values.
export function pointTitle(data, point, xLabel, yLabel) {
	const name = data.series.length > 1 ? `${data.categories[point.categoryIndex].label} · ${data.series[point.seriesIndex].label}` : data.categories[point.categoryIndex].label;
	return `${name}: ${xLabel} ${chartValueText(point.x, data.measure)}, ${yLabel} ${chartValueText(point.y, data.yMeasure)}`;
}

// dockPadding is the space around the cards inside the chart dock.
export const dockPadding = 10;

// dockCardSize is the size a card is drawn at inside the dock's card area: its
// saved width, but never wider than the area or narrower than the minimum, and as
// tall as the area allows.
export function dockCardSize(chart, area) {
	const room = (area.width || chart.size.width + dockPadding * 2) - dockPadding * 2;
	// A chart alone in the dock that nobody has sized takes its whole width.
	const wanted = area.alone && chart.size.width === defaultChartSize.width ? Math.min(maximumChartSize.width, room) : chart.size.width;
	return {
		width: Math.max(minimumChartSize.width, Math.min(wanted, room)),
		height: Math.max(minimumChartSize.height - 60, (area.height || minimumChartSize.height) - dockPadding),
	};
}

// dockToggleLabel is the text of the button that collapses and expands the dock.
export const dockToggleLabel = (count, collapsed) => `${collapsed ? "▸" : "▾"} Charts (${count})`;

// The dock is never shorter than a card at its smallest (160px) under the
// Charts bar and padding, so a card is never cut off at its foot.
export const minimumDockHeight = 200;

// resizedDockHeight is the dock's height after dragging its top edge up by
// `deltaUp` pixels, between a usable minimum and most of the window.
export function resizedDockHeight(startHeight, deltaUp, available) {
	const { min, max } = dockHeightBounds(available);
	return Math.round(Math.max(min, Math.min(max, startHeight + deltaUp)));
}

// grownDockHeight is the dock's height for its cards to be `wanted` tall when
// nobody has sized it, given its height now and its cards': taller when they
// need it, up to three fifths of the space it shares with the grid. 0 leaves
// it as it is.
export function grownDockHeight(current, cards, wanted, available) {
	const height = Math.min(Math.floor(available * 0.6), Math.ceil(current + wanted - cards));
	return height > current ? height : 0;
}

// dockHeightBounds is the range the dock can be resized in: from a usable
// minimum to most of the space it shares with the grid.
export function dockHeightBounds(available) {
	return { min: minimumDockHeight, max: Math.max(minimumDockHeight, Math.floor(available * 0.7)) };
}

// keyedDockHeight is the dock's height after a key on its resize handle, as
// a window splitter: ArrowUp taller and ArrowDown shorter by a step, Home
// its smallest and End its largest.
export function keyedDockHeight(key, current, available, step = 24) {
	const { min, max } = dockHeightBounds(available);
	if (key === "Home") return min;
	if (key === "End") return max;
	return resizedDockHeight(current, key === "ArrowUp" ? step : key === "ArrowDown" ? -step : 0, available);
}

// resizedWidth is a card's width after dragging its right edge, within the allowed range.
export function resizedWidth(startWidth, deltaX) {
	return Math.round(Math.max(minimumChartSize.width, Math.min(maximumChartSize.width, startWidth + deltaX)));
}

// dialogOptions: a number tile has neither legend nor data labels, a scatter
// chart has no data labels, and only a scatter chart asks for a second value.
export const dialogOptions = (type) => ({ legendDisabled: type === "kpi", labelsDisabled: type === "kpi" || type === "scatter", secondValue: type === "scatter", sortDisabled: !["bar", "horizontal_bar", "stacked_bar", "pie", "donut"].includes(type) });

// clampedMeasureIndex keeps a saved value choice inside the pivot's current values.
export const clampedMeasureIndex = (index, measureCount) => Math.min(index || 0, Math.max(0, measureCount - 1));

// donutCentreTitle says what the donut's centre adds up: the slices shown,
// and the grand total when the slices are only part of it.
export function donutCentreTitle(sum, grandTotal, measure) {
	const shown = `Total of the slices shown: ${chartValueText(sum, measure)}`;
	if (!Number.isFinite(grandTotal) || Math.abs(grandTotal - sum) <= Math.abs(grandTotal) * 1e-9) return shown;
	return `${shown} · Grand total of every row: ${chartValueText(grandTotal, measure)}`;
}

// axisFields names what a chart draws along its axis and as series, for its
// settings: `rows`, `columns` and `values` are the names of the pivot's
// fields and of the values plotted. They are the pivot's rows and columns, the
// other way round once switched; without column fields the series are the
// values, and a line of two row fields draws the last along the axis and a
// line for each of the others, as buildChartData does.
export function axisFields(config, { rows, columns, values }) {
	const names = (fields) => fields.join(" → ");
	const perValue = (text) => (values.length > 1 ? `${text}, for each value` : text);
	if (["pie", "donut", "waterfall"].includes(config.type)) return { categories: names(rows) || "Grand total", series: values[0] };
	if (config.switched) return { categories: names(columns) || "Grand total", series: perValue(names(rows) || values.join(", ")) };
	if (config.type === "line" && !columns.length && rows.length > 1) return { categories: rows.at(-1), series: perValue(names(rows.slice(0, -1))) };
	return { categories: names(rows) || "Grand total", series: columns.length ? perValue(names(columns)) : values.join(", ") };
}
