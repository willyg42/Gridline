// What a pivot leaves out of a comparison: kept to its own rows (one
// restaurant beside its region's targets), it has no row for a month with a
// target and no sales. That month is what a reader may look for, so the line
// above the pivot names it; a file's record and its email say the same
// (internal/server/pivot_compare_left_out.go). Pure functions.
import { periodName } from "./partial-periods.js";

const dayMs = 86400000;
const mostNamed = 4;
const splitField = (field) => {
	const at = field.lastIndexOf("@");
	return at > 0 ? { key: field.slice(0, at), bucket: field.slice(at + 1).toLowerCase() } : { key: field, bucket: "" };
};
const textOf = (value) => (value === null || value === undefined ? "" : String(value));
const dateText = (value, bucket) => (/^(week|day|month|quarter|year)$/.test(bucket) ? textOf(value).slice(0, 10) : textOf(value));
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] || "");

// nounOf is what the values of a field are called: "months", or "values of Region".
function nounOf(bucket, label, count) {
	const plural = count > 1 ? "s" : "";
	const fiscal = { y: "year", q: "quarter", p: "period" }[/^f([yqp])\d+$/.exec(bucket)?.[1]];
	if (fiscal) return `fiscal ${fiscal}${plural}`;
	return /^(month|quarter|year|week|day)$/.test(bucket) ? `${bucket}${plural}` : `value${plural} of ${label}`;
}

const nameOf = (value, bucket) => {
	if (value === "") return "(blank)";
	if (bucket === "week") return `Week of ${periodName(value, "week").replace(/^week of /, "")}`;
	return /^(month|quarter|year)$/.test(bucket) ? periodName(value, bucket) : value;
};

// leftOutText is "2 months (Apr 2026 and Sep 2026) have values in
// SALES_TARGETS and no rows here, so they are left out", or "" with nothing
// left out. `own` and `theirs` are the cells of the pivot and of the compared
// table; `matches` pairs their fields; `keys` are its values. What is missing
// whole is named by its field, the rest are combinations. With `spread` ("week"
// or "day") a match's months are those its weeks have days of; `cover` is the
// days a date filter keeps (pivot-blend-cover.js).
export function leftOutText({ own, theirs, matches, keys, table, labelOf = (key) => key, cover = null }) {
	if (!own || !theirs || own.truncated || theirs.truncated || !matches.length) return "";
	const bucketOf = (match) => (match.spread ? "month" : splitField(match.field).bucket);
	const join = (values) => values.join("\u001f");
	const lines = new Map();
	const has = matches.map(() => new Map());
	for (const row of theirs.rows || []) {
		if (!keys.some((key) => row[key] !== null && row[key] !== undefined && row[key] !== "")) continue;
		const values = matches.map((match) => (match.spread ? textOf(row[match.other]).slice(0, 7) : dateText(row[match.other], bucketOf(match))));
		const at = matches.findIndex((match) => match.spread);
		if (cover && !cover.mixed && at >= 0 && !cover.share(values[at]).covered) continue;
		lines.set(join(values), values);
		values.forEach((value, index) => has[index].set(value, false));
	}
	const see = (values) => {
		lines.delete(join(values));
		values.forEach((value, index) => { if (has[index].has(value)) has[index].set(value, true); });
	};
	for (const row of own.rows || []) {
		const values = matches.map((match) => dateText(row[match.field], match.spread || bucketOf(match)));
		const at = matches.findIndex((match) => match.spread);
		if (at < 0) {
			see(values);
			continue;
		}
		const start = Date.parse(`${values[at]}T00:00:00Z`);
		if (!Number.isFinite(start)) continue;
		for (let offset = 0; offset < (matches[at].spread === "week" ? 7 : 1); offset += 1) {
			const time = start + offset * dayMs;
			if (cover && !cover.mixed && !cover.covers(time)) continue;
			see(values.map((value, index) => (index === at ? new Date(time).toISOString().slice(0, 7) : value)));
		}
	}
	if (!lines.size) return "";
	const count = (value) => value.toLocaleString("en-US");
	const parts = [];
	let total = 0;
	matches.forEach((match, index) => {
		const missing = [...has[index]].filter(([, seen]) => !seen).map(([value]) => value).sort((left, right) => (left < right ? -1 : 1));
		if (!missing.length) return;
		total += missing.length;
		const bucket = bucketOf(match);
		const names = missing.length > mostNamed ? "" : ` (${listed(missing.map((value) => nameOf(match.spread ? `${value}-01` : value, bucket)))})`;
		parts.push(`${count(missing.length)} ${nounOf(bucket, labelOf(splitField(match.field).key), missing.length)}${names}`);
	});
	const combinations = [...lines.values()].filter((values) => values.every((value, index) => has[index].get(value))).length;
	if (combinations) {
		total += combinations;
		parts.push(`${count(combinations)} combination${combinations > 1 ? "s" : ""} of ${listed(matches.map((match) => labelOf(splitField(match.field).key)))}`);
	}
	return `${listed(parts)} ${total === 1 ? "has" : "have"} values in ${table} and no rows here, so ${total === 1 ? "it is" : "they are"} left out`;
}
