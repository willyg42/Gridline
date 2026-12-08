// What the column statistics panel shows, worked out from the selection and
// from the server's answer. Pure functions; no DOM, no state.
import { formatDateValue, formatNumericValue, formatSummaryNumber, number } from "./format.js";

// statisticsColumn is the column whose statistics can be shown: exactly one
// whole column selected by its letter, on a plain data view (not a pivot).
export function statisticsColumn(selection, page, pivotResult) {
	if (pivotResult || !page?.columns?.length || selection?.mode !== "columns") return null;
	if (selection.anchorColumn !== selection.focusColumn) return null;
	return page.columns[selection.focusColumn] || null;
}

// statisticsDefinition is the request: the column over the worksheet's current
// search, filters and calculated columns.
export function statisticsDefinition({ source, search, filters, calculatedColumns }, column) {
	return {
		source, column: column.key, search: search || "", filters: filters || [],
		calculatedColumns: (calculatedColumns || []).map(({ key, name, expression, type }) => ({ key, name, expression, type })),
	};
}

const numberKinds = ["number", "currency", "percent"];

function formatNumber(value, column) {
	return ["currency", "percent"].includes(column.type) ? formatNumericValue(value, column.type) : formatSummaryNumber(value);
}

export function formatStatisticValue(value, kind, column) {
	if (value === null || value === undefined || value === "") return "—";
	if (kind === "date") return formatDateValue(value) || String(value);
	if (kind === "number" && numberKinds.includes(column.type)) {
		const numeric = Number(value);
		if (Number.isFinite(numeric)) return formatNumber(numeric, column);
	}
	return String(value);
}

function share(count, rows) {
	if (!rows) return "";
	const percent = (count / rows) * 100;
	const text = percent > 0 && percent < 0.1 ? "<0.1" : formatSummaryNumber(Math.round(percent * 10) / 10);
	return ` (${text}%)`;
}

// statisticsSummary lists the label/value pairs at the top of the panel.
export function statisticsSummary(result, column) {
	return [
		{ label: "Rows", value: number.format(result.rows) },
		{ label: "Blank", value: `${number.format(result.blank)}${share(result.blank, result.rows)}` },
		{
			label: "Distinct values", value: `${result.distinctApproximate ? "≈ " : ""}${number.format(result.distinct)}`,
			title: result.distinctApproximate ? "Estimated by Snowflake; accurate to within a few percent" : "",
		},
		{ label: "Minimum", value: formatStatisticValue(result.minimum, result.kind, column) },
		{ label: "Maximum", value: formatStatisticValue(result.maximum, result.kind, column) },
	];
}

function bound(value, kind, column) {
	if (kind === "date") return formatDateValue(new Date(value * 1000).toISOString());
	return formatNumber(value, column);
}

// statisticsBars is the chart under the summary: a histogram for numbers and
// dates, the most common values for text. Each bar's width is its share of
// the largest bar.
export function statisticsBars(result, column) {
	if (result.kind === "text") {
		const values = result.topValues || [];
		const largest = Math.max(1, ...values.map((item) => item.count));
		return {
			title: "Most common values",
			bars: values.map((item) => ({ label: String(item.value), count: item.count, width: item.count / largest })),
		};
	}
	const buckets = result.histogram || [];
	const largest = Math.max(1, ...buckets.map((bucket) => bucket.count));
	return {
		title: "Distribution",
		bars: buckets.map((bucket) => ({
			label: bucket.low === bucket.high ? bound(bucket.low, result.kind, column) : `${bound(bucket.low, result.kind, column)} – ${bound(bucket.high, result.kind, column)}`,
			count: bucket.count, width: bucket.count / largest,
		})),
	};
}
