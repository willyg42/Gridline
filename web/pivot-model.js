(function initializePivotModel(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlinePivot = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function pivotModelFactory() {
	"use strict";

	function aggregateKey(measure) {
		// A value from another table the pivot is compared with is kept apart
		// from the same summary of this table's rows (see app/pivot-blend-model.js).
		if (measure?.from) return `__from__${aggregateKey({ ...measure, from: undefined })}`;
		let key = `__aggregate__${String(measure.function || "").toLowerCase()}__${measure.column || "rows"}`;
		// A ratio names its denominator, and a sum combined across time its rule and date field.
		if (measure.denominator) key += `__per__${measure.denominator}`;
		if (measure.timeRule) key += `__over__${String(measure.timeRule).toLowerCase()}__${measure.timeColumn || ""}`;
		// A value limited to rows that meet a condition has its own key, the same one the server uses.
		const when = measure.when;
		if (when && when.column && when.operator) {
			key += `__if__${when.column}__${when.operator}`;
			// The operators that take no value: blanks, and spans counted from today
			// (as relativeDateOperators in app/filter-model.js and the server).
			if (!["is_blank", "is_not_blank", "today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "year_to_date"].includes(when.operator)) {
				key += `__${when.value ?? ""}`;
				if (when.operator === "between" || when.operator === "not_between") key += `__${when.valueTo ?? ""}`;
			}
		}
		return key;
	}

	function tupleKey(values) {
		return JSON.stringify(values.map((value) => value ?? null));
	}

	// tupleReader reads a row's values of some fields as { key, tuple }, each
	// combination worked out once however many of a large pivot's cells have it.
	function tupleReader(fields) {
		const known = new Map();
		return (row) => {
			let level = known;
			for (const field of fields.slice(0, -1)) {
				const value = row[field] ?? null;
				if (!level.has(value)) level.set(value, new Map());
				level = level.get(value);
			}
			const last = fields.length ? row[fields.at(-1)] ?? null : null;
			let place = level.get(last);
			if (!place) {
				const tuple = fields.map((field) => row[field] ?? null);
				level.set(last, place = { key: tupleKey(tuple), tuple });
			}
			return place;
		};
	}

	function pathFor(fields, row) {
		return fields.map((field) => ({ dimension: field, value: row[field] ?? null }));
	}

	// calendarNames name the days of the week, from Monday as weeks start, and
	// the months of the year: the server sends their places ("1", "01").
	const calendarNames = {
		weekday: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
		monthofyear: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
	};

	const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

	// The page says how a number reads as a label (number-labels.js): a band of
	// a grouped number, or one in its column's own format.
	let numberNames = null;
	const nameNumbersWith = (name) => { numberNames = name; };

	// periodText is how a date grouped by month, quarter, year or week reads:
	// Oct 2025, Q4 2025, 2025, Week of Oct 27, 2025. The warehouse sends the
	// period's first day; a day of the week or month of the year is named
	// (Monday, January); other values, and fiscal periods (already named), are
	// left as they are (null).
	function periodText(value, dimension) {
		const named = value === null || value === undefined || value === "" ? null : numberNames?.(value, dimension);
		if (named) return named;
		const bucket = String(dimension || "").split("@")[1];
		if (Object.hasOwn(calendarNames, bucket || "")) return calendarNames[bucket][Number(value) - 1] ?? null;
		const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
		if (!bucket || !match) return null;
		const [, year, month, day] = match;
		const name = monthNames[Number(month) - 1];
		switch (bucket) {
		case "month": return `${name} ${year}`;
		case "quarter": return `Q${Math.floor((Number(month) - 1) / 3) + 1} ${year}`;
		case "year": return year;
		case "week": return `Week of ${name} ${Number(day)}, ${year}`;
		default: return null;
		}
	}

	// valueText is how one field's value reads in a heading.
	function valueText(value, dimension) {
		if (value === null || value === "") return "Blank";
		return periodText(value, dimension) ?? String(value);
	}

	function labelFor(path) {
		return path.map(({ value, dimension }) => valueText(value, dimension)).join(" · ");
	}

	function buildRowTree(rowTuples, fields) {
		// With no row fields (columns only) there is one row holding the totals.
		if (!fields.length) return [{ key: tupleKey([]), level: 0, label: "Total", path: [], children: [], leaf: true }];
		const roots = [];
		const known = new Map();
		for (const tuple of rowTuples) {
			let siblings = roots;
			const path = [];
			for (let level = 0; level < fields.length; level += 1) {
				path.push({ dimension: fields[level], value: tuple[level] });
				const key = tupleKey(path.map(({ value }) => value));
				let node = known.get(key);
				if (!node) {
					// sortLabel keeps the value itself, so Oct 2025 still sorts before Apr 2026.
					node = { key, level, label: valueText(tuple[level], fields[level]), sortLabel: tuple[level] === null || tuple[level] === "" ? "Blank" : String(tuple[level]), path: path.map((part) => ({ ...part })), children: [], leaf: level === fields.length - 1 };
					siblings.push(node);
					known.set(key, node);
				}
				siblings = node.children;
			}
		}
		return roots;
	}

	function leafKeys(node) {
		return node.children.length ? node.children.flatMap(leafKeys) : [node.key];
	}

	// A pivot that hides small groups is sent marks in their place, never the
	// values: "hidden", for a group of too few rows and for one hidden with it. Whatever is worked out from a hidden value is hidden, not zero or blank.
	const hiddenValue = "hidden";
	const isHidden = (value) => value === hiddenValue;

	// hiddenFrom is the mark of a value worked out from others, the first its
	// own, or "" when none of them is hidden.
	const hiddenFrom = (own, ...others) => (isHidden(own) ? own : others.some(isHidden) ? hiddenValue : "");

	// rollup combines the values of child rows for a parent row. Counts and sums
	// add up, minimum and maximum take the extreme; an average cannot be rebuilt
	// from averages, so it is left blank rather than shown wrong.
	function rollup(rows, measures) {
		const totals = {};
		for (const measure of measures) {
			const key = aggregateKey(measure);
			if (rows.some((row) => isHidden(row?.[key]))) {
				if (rollsUp(measure)) totals[key] = hiddenValue;
				continue;
			}
			const values = rows.map((row) => Number(row?.[key])).filter(Number.isFinite);
			if (!values.length) continue;
			switch (String(measure.function).toLowerCase()) {
			case "count": totals[key] = values.reduce((total, value) => total + value, 0); break;
			// A balance at its last or first date, or averaged per date, cannot be
			// added up from its children; nor can a ratio. They are left blank.
			case "sum": if (!measure.timeRule) totals[key] = values.reduce((total, value) => total + value, 0); break;
			case "min": totals[key] = Math.min(...values); break;
			case "max": totals[key] = Math.max(...values); break;
			}
		}
		return totals;
	}

	// rollsUp says whether rollup can work a value out.
	const rollsUp = (measure) => ({ count: true, sum: !measure.timeRule, min: true, max: true })[String(measure.function).toLowerCase()] === true;

	// showAsFraction turns a value into its share of a total, for "show values as":
	// "percentOfGrand", "percentOfRow" or "percentOfColumn", or of the group one
	// level above its row or column (parentsOf). The totals are the grand total,
	// the row's total, the column's total and the groups' of the same value.
	// It returns null when the share is undefined (no total, or a total of zero).
	function showAsFraction(kind, value, totals) {
		const of = { percentOfGrand: totals?.grand, percentOfRow: totals?.row, percentOfColumn: totals?.column, percentOfParentRow: totals?.parentRow, percentOfParentColumn: totals?.parentColumn }[kind];
		const hidden = hiddenFrom(value, of);
		if (hidden) return hidden;
		const denominator = Number(of);
		const number = Number(value);
		if (!Number.isFinite(number) || !Number.isFinite(denominator) || denominator === 0) return null;
		return number / denominator;
	}

	// varianceKinds are the "show values as" choices that compare a value with another one:
	// with a second value in the same cell, or with the same value in the column before or
	// the row before.
	const varianceKinds = ["diffFromValue", "percentDiffFromValue", "percentOfValue", "diffFromPreviousColumn", "percentDiffFromPreviousColumn", "diffFromPreviousRow", "percentDiffFromPreviousRow", "diffFromPriorYear", "percentDiffFromPriorYear"];

	// comparesWithValue says whether a variance kind compares with a second value
	// in the same cell, rather than the previous column, row or year.
	const comparesWithValue = (kind) => kind.endsWith("FromValue") || kind === "percentOfValue";

	// measuresUnder are the values a pivot shows under its column at place `at`
	// of `count` (-1 for the total): not a change from the previous column where
	// there is none before it, as in the first column and the total, which would
	// be blank in every row. They stay where the column would have nothing left,
	// and in the only column, so that each value is somewhere. A file leaves out
	// the same ones (withoutBlankChanges in internal/server/pivot_layout.go).
	function measuresUnder(measures, at, count) {
		if (at > 0 || (at === 0 && count === 1)) return measures;
		const shown = measures.filter((measure) => !String(measure?.showAs || "").endsWith("FromPreviousColumn"));
		return shown.length ? shown : measures;
	}

	// periodPlace is where a row's own value lies in time, and where the period
	// after it starts, or null for a value that is not a period or a date.
	function periodPlace(node) {
		const { dimension, value } = node.path?.at(-1) || {};
		if (value === null || value === undefined || value === "") return null;
		const bucket = /@(weekday|monthofyear)$/.exec(String(dimension));
		if (bucket) return Number.isFinite(Number(value)) ? { start: Number(value), next: Number(value) + 1 } : null;
		const item = timeItem(dimension, value, 1);
		if (item) return { start: item.start, next: item.start + item.span };
		if (String(dimension).includes("@") || !/^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(String(value))) return null;
		const day = Date.parse(String(value)) / 86400000;
		return Number.isFinite(day) ? { start: day, next: day + 1 } : null;
	}

	// previousRows maps each row of the hierarchy to the row before it among its
	// siblings, for "difference from the previous row"; the first of a group has
	// none. Rows that are periods (weeks, months, dates) are compared with the
	// period before, whatever order they are shown in: sorting weeks by their
	// sales does not make "WoW %" a comparison of sizes. Others (regions) are
	// compared with the row above. `among` are the rows before a filter in the
	// browser hid some. With `gaps`, rows may have been left out by a Top N or
	// value filter: a period is then compared only with the one right before it.
	function previousRows(nodes, { among = nodes, gaps = false } = {}) {
		const into = new Map();
		const every = among === nodes ? null : siblingGroups(among);
		const visit = (shown) => {
			if (!shown?.length) return;
			const siblings = every?.get(shown[0].key) || shown;
			const placed = siblings.map((node) => ({ node, place: periodPlace(node), blank: node.sortLabel === "Blank" }));
			if (placed.some((item) => item.place) && placed.every((item) => item.place || item.blank)) {
				const inTime = placed.filter((item) => item.place).sort((left, right) => left.place.start - right.place.start);
				inTime.forEach(({ node, place }, index) => {
					const before = inTime[index - 1];
					if (before && (!gaps || before.place.next === place.start)) into.set(node.key, before.node);
				});
			} else {
				shown.forEach((node, index) => { if (index > 0) into.set(node.key, shown[index - 1]); });
			}
			for (const node of shown) visit(node.children);
		};
		visit(nodes);
		return into;
	}

	// ruleLeavesOut says whether a pivot's Top N or value filter may have left
	// out rows of its innermost field, rather than whole outer groups.
	function ruleLeavesOut(rule, rowFields) {
		return Boolean(rule && (rule.limit > 0 || rule.operator) && !(rule.field && rule.field !== rowFields.at(-1)));
	}

	// subtotalCovers says what the subtotals of the row field at `level` add up
	// under a Top N or value filter: "shown", only the rows the rule keeps, when
	// it leaves rows out inside those groups and they are added up here; "all",
	// every row of the group, when the subtotals came with the result; and ""
	// when the rule leaves nothing out inside them.
	function subtotalCovers(rule, rowFields, level, fromResult) {
		if (!rule || !(rule.limit > 0 || rule.operator)) return "";
		const at = rule.field ? rowFields.indexOf(rule.field) : -1;
		if (level >= (at < 0 ? rowFields.length - 1 : at)) return "";
		return fromResult ? "all" : "shown";
	}

	// otherInGroups is the place among the row fields of the one whose items a
	// Top N leaves out are added up as an Other row in each group (the rest of
	// each region's restaurants), or 0 when none are. A value filter can leave a
	// whole group out, with no row to show its Other in; and only a ranking the
	// query makes, of this table's own values, comes with each group's totals.
	function otherInGroups(config) {
		const rule = config?.rowRule;
		if (!rule?.other || !(rule.limit > 0) || rule.operator || !rule.field) return 0;
		const measures = config.measures || [];
		const kind = measures[rule.measureIndex]?.showAs;
		if ((kind && kind !== "normal") || measures.some((measure) => measure?.from)) return 0;
		return Math.max(0, (config.rows || []).indexOf(rule.field));
	}

	// rankKinds are the "show values as" choices that rank a value among its
	// row's siblings (the employees of one department, or the regions), 1 for
	// the largest or for the smallest; the "All" ones rank it among every row
	// at its level, across the groups (every store of every region).
	const rankKinds = ["rankLargest", "rankSmallest", "rankLargestAll", "rankSmallestAll"];
	const ranksAcross = (kind) => kind === "rankLargestAll" || kind === "rankSmallestAll";

	// levelGroups maps each row of the hierarchy to every row at its depth.
	function levelGroups(nodes) {
		const into = new Map();
		let level = nodes || [];
		while (level.length) {
			for (const node of level) into.set(node.key, level);
			level = level.flatMap((node) => node.children || []);
		}
		return into;
	}

	// siblingGroups maps each row of the hierarchy to the rows it is ranked
	// among: those under the same parent.
	function siblingGroups(nodes, into = new Map()) {
		(nodes || []).forEach((node) => {
			into.set(node.key, nodes);
			siblingGroups(node.children, into);
		});
		return into;
	}

	// rankOf is a value's rank among others (itself included): 1 for the
	// largest ("rankLargest") or the smallest; ties share a rank. Null when the
	// value is not a number.
	function rankOf(kind, value, others) {
		if (isHidden(value)) return value;
		const number = Number(value);
		if (value === null || value === undefined || value === "" || !Number.isFinite(number)) return null;
		const numbers = others.filter((other) => other !== null && other !== undefined && other !== "" && Number.isFinite(Number(other))).map(Number);
		const smallest = kind === "rankSmallest" || kind === "rankSmallestAll";
		return 1 + numbers.filter((other) => (smallest ? other < number : other > number)).length;
	}

	// timeKinds are the "show values as" choices worked out along a time field: year to date,
	// quarter to date and the trailing twelve months (running totals), the same period a
	// year earlier, and the change from it (a variance kind, see above).
	const timeKinds = ["runningTotal", "yearToDate", "quarterToDate", "trailingTwelveMonths", "movingAverage3", "movingAverage4", "movingAverage6", "movingAverage7", "movingAverage12", "movingAverage13", "priorYear", "diffFromPriorYear", "percentDiffFromPriorYear"];

	// timeItem places the value of a date field on a line of months or of days. A month,
	// quarter, year or fiscal year, quarter or period goes on the month line: where it starts
	// (months since year 0) and how many months it spans. A day or a week (its first day) goes
	// on the day line: days since 1970, spanning 1 or 7. Either way it carries the start of
	// the fiscal year and quarter it falls in for a year starting in fiscalStart, and a year
	// earlier is lastYear back: 12 months, or 364 days (52 weeks, so a week is compared with
	// the same week, and a day with the same weekday). It returns null for a value that is
	// not such a period.
	function timeItem(dimension, value, fiscalStart) {
		const position = String(dimension).lastIndexOf("@");
		const bucket = position > 0 ? String(dimension).slice(position + 1) : "";
		const text = String(value ?? "");
		let start;
		let span;
		let startMonth = fiscalStart || 1;
		const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
		if ((bucket === "day" || bucket === "week") && date) {
			const [year, month, day] = [Number(date[1]), Number(date[2]), Number(date[3])];
			const dayNumber = (y, m, d) => Date.UTC(y, m, d) / 86400000;
			const fiscalYear = month < startMonth ? year - 1 : year;
			const monthsIn = (year * 12 + month - 1) - (fiscalYear * 12 + startMonth - 1);
			return {
				unit: "day",
				start: dayNumber(year, month - 1, day),
				span: bucket === "week" ? 7 : 1,
				yearStart: dayNumber(fiscalYear, startMonth - 1, 1),
				quarterStart: dayNumber(fiscalYear, startMonth - 1 + Math.floor(monthsIn / 3) * 3, 1),
				lastYear: 364,
				twelveMonths: 364,
				// The same date a year before (29 February a year on is 28
				// February), for dates further apart than days: month-end or
				// first-of-month figures read as days.
				...(bucket !== "week" ? { sameDateLastYear: dayNumber(year - 1, month - 1, Math.min(day, new Date(Date.UTC(year - 1, month, 0)).getUTCDate())) } : {}),
			};
		}
		if (["month", "quarter", "year"].includes(bucket) && date) {
			start = Number(date[1]) * 12 + Number(date[2]) - 1;
			span = { month: 1, quarter: 3, year: 12 }[bucket];
		} else {
			const fiscal = /^f([yqp])(1[0-2]|[1-9])$/.exec(bucket);
			const label = /^FY(\d{4})(?: Q([1-4])| P(0[1-9]|1[0-2]))?$/.exec(text);
			if (!fiscal || !label) return null;
			startMonth = Number(fiscal[2]);
			const yearStart = (Number(label[1]) - (startMonth > 1 ? 1 : 0)) * 12 + startMonth - 1;
			if (fiscal[1] === "y" && !label[2] && !label[3]) [start, span] = [yearStart, 12];
			else if (fiscal[1] === "q" && label[2]) [start, span] = [yearStart + (Number(label[2]) - 1) * 3, 3];
			else if (fiscal[1] === "p" && label[3]) [start, span] = [yearStart + Number(label[3]) - 1, 1];
			else return null;
		}
		const yearStart = Math.floor((start - (startMonth - 1)) / 12) * 12 + (startMonth - 1);
		return { unit: "month", start, span, yearStart, quarterStart: yearStart + Math.floor((start - yearStart) / 3) * 3, lastYear: 12, twelveMonths: 12 };
	}

	// buildTimeSeries finds the time field of a pivot (the last row field, else the last column
	// field, when it is grouped by day, week, month, quarter, year or a fiscal period) and returns
	// compute(kind, rowNode, column, key) for the cells along it. A running total is the sum
	// of the periods of the same year (or quarter, or the twelve months) up to this one, per
	// combination of the other fields; it is left empty, with the reason, when the pivot does not
	// reach back to the start of that span, since it would then add up the wrong figure. Only
	// sums and counts add up across periods. The result is { axis, problem, compute }.
	function buildTimeSeries(matrix, fiscalStart) {
		const own = matrix;
		const rowField = matrix.rowFields.at(-1);
		const columnField = matrix.columnFields.at(-1);
		const isTime = (field) => /@(day|week|month|quarter|year|f[yqp](1[0-2]|[1-9]))$/.test(String(field || ""));
		const axis = isTime(rowField) ? "rows" : isTime(columnField) ? "columns" : null;
		const needsTime = "Put a date field grouped by day, week, month, quarter, year or a fiscal period last in Rows or Columns.";
		if (!axis) return { axis: null, problem: needsTime, compute: () => ({ reason: needsTime }) };
		const field = axis === "rows" ? rowField : columnField;
		const leaves = (nodes) => nodes.flatMap((node) => (node.children.length ? leaves(node.children) : [node]));
		const lines = axis === "rows" ? leaves(matrix.rows).filter((node) => node.leaf) : matrix.columns;
		const itemOf = (line) => timeItem(field, line.path.at(-1)?.value, fiscalStart);
		const known = lines.map((line) => [line, itemOf(line)]).filter(([, item]) => item);
		const earliest = Math.min(...known.map(([, item]) => item.start));
		const groups = new Map();
		const groupKey = (line, other) => `${line.path.slice(0, -1).map(({ value }) => value).join("\u001e")}\u001f${other}`;
		const additive = (aggKey) => /^__aggregate__(sum|count)__/.test(aggKey);
		// With the periods across the columns, a subtotal row reads its own
		// subtotals and the grand total row (rowNode null) the column totals.
		const grandRow = "\u001egrand";
		// With the periods down the rows, the row-total column reads each row's total.
		const rowTotalColumn = { key: "\u001erowtotal", path: [] };
		const valueAt = (line, other, aggKey, matrix = own) => {
			let source;
			if (axis === "rows" && other === rowTotalColumn.key) source = matrix.rowTotals.get(line.key);
			else if (axis === "rows") source = matrix.cells.get(`${line.key}\u001f${other}`);
			else if (other === grandRow) source = matrix.columnTotals.get(line.key);
			else source = matrix.cells.get(`${other}\u001f${line.key}`) ?? matrix.parentCells?.get(`${other}\u001f${line.key}`);
			if (isHidden(source?.[aggKey])) return source[aggKey];
			const value = Number(source?.[aggKey]);
			return Number.isFinite(value) ? value : null;
		};
		const seriesFor = (line, other) => {
			const id = groupKey(line, other);
			if (!groups.has(id)) groups.set(id, known.filter(([candidate]) => groupKey(candidate, other) === id).map(([candidate, item]) => ({ line: candidate, item })));
			return groups.get(id);
		};
		const compute = (kind, rowNode, column, aggKey, sameDays = false) => {
			const line = axis === "rows" ? rowNode : column;
			if (!line) return { reason: "Not a period" };
			const other = axis === "rows" ? column.key : rowNode ? rowNode.key : grandRow;
			if (axis === "rows" && !rowNode.leaf) return { reason: "Not shown for subtotals" };
			const item = itemOf(line);
			if (!item) return { reason: "Not a period" };
			const series = seriesFor(line, other);
			// Past the cell limit a missing cell was not read: a figure that needs it is not given.
			const unread = (entries) => Boolean(matrix.cutShort) && entries.some((entry) => valueAt(entry.line, other, aggKey) === null);
			const cutReason = "The pivot stopped at its cell limit before these periods; raise the limit to see this";
			const within = (from, to) => series.filter((entry) => entry.item.start >= from && entry.item.start <= to);
			// So is one that needs a hidden figure.
			const hides = (entries) => entries.some((entry) => isHidden(valueAt(entry.line, other, aggKey)));
			const total = (from, to) => (hides(within(from, to)) ? hiddenValue : within(from, to).reduce((sum, entry) => sum + (valueAt(entry.line, other, aggKey) ?? 0), 0));
			// Each value also names the other periods it drew on (`drew`, their lines),
			// so a period the data covers only in part can be flagged on the values it
			// moves, not only its own.
			const others = (entries) => entries.filter((entry) => entry.line !== line).map((entry) => entry.line);
			if (kind === "priorYear" || kind === "diffFromPriorYear" || kind === "percentDiffFromPriorYear") {
				const covered = earliest <= item.start - item.lastYear;
				// Along days, the same weekday 52 weeks back, or, for dates that
				// are not every day (the first of each month), the same date.
				const before = series.find((entry) => entry.item.start === item.start - item.lastYear && entry.item.span === item.span)
					|| (item.sameDateLastYear !== undefined ? series.find((entry) => entry.item.start === item.sameDateLastYear && entry.item.span === item.span) : undefined);
				// The latest period, partial, against the same days of it last year.
				const days = sameDays && matrix.sameDays?.field === field && matrix.sameDays.period === String(line.path.at(-1)?.value).slice(0, 10) ? matrix.sameDays : null;
				// Days the pivot does not have are not compared with the ones it has.
				if (days && !days.matrix) return { reason: days.text };
				if (days && before) {
					const value = valueAt(before.line, other, aggKey, days.matrix);
					if (value === null && days.matrix.cutShort) return { reason: cutReason };
					if (value === null && !additive(aggKey)) return { reason: "No values on the same days last year" };
					return { ...(kind === "priorYear" ? { value: value ?? 0 } : { value: valueAt(line, other, aggKey), base: value ?? 0 }), drew: [], sameDays: days.text };
				}
				const prior = before ? valueAt(before.line, other, aggKey) : covered ? 0 : null;
				if (prior === null) return { reason: "The pivot does not go back a year" };
				const drew = before ? [before.line] : [];
				return kind === "priorYear" ? { value: prior, drew } : { value: valueAt(line, other, aggKey), base: prior, drew };
			}
			// A moving average is the mean of this period and the ones before it, of
			// the same length. A period missing from the pivot had no rows, so it adds
			// nothing to a sum or count and is left out of other averages.
			const moving = /^movingAverage(\d+)$/.exec(kind);
			if (moving) {
				const periods = Number(moving[1]);
				const from = item.start - (periods - 1) * item.span;
				if (earliest > from) return { reason: `The pivot has fewer than ${periods} periods up to this one` };
				const window = series.filter((entry) => entry.item.span === item.span && entry.item.start >= from && entry.item.start <= item.start);
				if (unread(window)) return { reason: cutReason };
				if (hides(window)) return { value: hiddenValue, drew: others(window) };
				const values = window.map((entry) => valueAt(entry.line, other, aggKey)).filter((value) => value !== null);
				const count = additive(aggKey) ? periods : values.length;
				if (!count) return { reason: "No values in these periods" };
				return { value: values.reduce((sum, value) => sum + value, 0) / count, drew: others(window) };
			}
			if (!additive(aggKey)) return { reason: "Running totals need a Sum or Count value" };
			// A running total adds up every period of the pivot up to this one.
			if (kind === "runningTotal") return unread(within(earliest, item.start)) ? { reason: cutReason } : { value: total(earliest, item.start), drew: others(within(earliest, item.start)) };
			let from;
			if (kind === "yearToDate") from = item.yearStart;
			else if (kind === "quarterToDate") from = item.quarterStart;
			else from = item.start + item.span - item.twelveMonths;
			// A week counts in the year it starts in, so the first week of a year may
			// start a few days after the year does.
			const reaches = item.unit === "day" ? earliest < from + item.span : earliest <= from;
			if (!reaches) return { reason: kind === "trailingTwelveMonths" ? "The pivot has less than twelve months before this period" : "The pivot does not reach back to the start of the period" };
			if (unread(within(from, item.start))) return { reason: cutReason };
			return { value: total(from, item.start), drew: others(within(from, item.start)) };
		};
		return { axis, problem: "", compute, rowTotalColumn };
	}

	// differenceOf is value - base kept to the 15 significant digits its larger
	// side holds, as a file writes it: two totals to the cent differ by an
	// amount to the cent (-399297614.6), not by float noise (-399297614.599976).
	function differenceOf(value, base) {
		const difference = value - base;
		const scale = Math.max(Math.abs(value), Math.abs(base));
		if (!Number.isFinite(difference) || scale === 0) return difference;
		const places = Math.min(100, Math.max(0, 15 - (Math.floor(Math.log10(scale)) + 1)));
		return Number(difference.toFixed(places));
	}

	// varianceOf compares a value with a base. amount is the difference, or the difference as
	// a share of the base's size for a percent kind. favourable says whether the change is
	// good: a rise is good when higher is better (the default, like revenue), a fall is good
	// when lower is better (like cost), and neither is when direction is "neither" (like a
	// headcount); no change is neither. flagged is true when the change
	// is at least flagAbove percent of the base. onPlan is true when the change is within
	// tolerance percent of the base either way (on plan): neither favourable nor not. It
	// returns null when there is nothing to compare, or when a percentage has a base of zero.
	function varianceOf(kind, value, base, { direction = "higher", flagAbove = null, tolerance = null } = {}) {
		const hidden = hiddenFrom(value, base);
		if (hidden) return { amount: hidden, hidden: true, favourable: null, flagged: false };
		const blank = (item) => item === null || item === undefined || item === "";
		if (blank(value) || blank(base)) return null;
		const current = Number(value);
		const reference = Number(base);
		if (!Number.isFinite(current) || !Number.isFinite(reference)) return null;
		const difference = differenceOf(current, reference);
		const onPlan = Number.isFinite(Number(tolerance)) && tolerance !== null && Number(tolerance) > 0 && reference !== 0 && Math.abs(difference / reference) * 100 <= Number(tolerance);
		const favourable = difference === 0 || onPlan || direction === "neither" ? null : direction === "lower" ? difference < 0 : difference > 0;
		// "% of another value" is the value as a share of the other (attainment:
		// 92.5% of target), not a change, so it carries no sign.
		if (kind === "percentOfValue") {
			if (reference === 0) return null;
			return {
				amount: current / reference,
				ratio: true,
				favourable,
				...(onPlan ? { onPlan } : {}),
				flagged: Number.isFinite(Number(flagAbove)) && flagAbove !== null && Math.abs(difference / reference) * 100 >= Number(flagAbove) && difference !== 0,
			};
		}
		const percent = kind.startsWith("percent");
		if (percent && reference === 0) return null;
		const change = reference === 0 ? (difference === 0 ? 0 : Infinity) : Math.abs(difference / reference);
		return {
			amount: percent ? difference / Math.abs(reference) : difference,
			favourable,
			...(onPlan ? { onPlan } : {}),
			flagged: Number.isFinite(Number(flagAbove)) && flagAbove !== null && change * 100 >= Number(flagAbove) && difference !== 0,
		};
	}

	// Custom sort orders. A field's values sort in the order given for it, such
	// as Low, Mid, High, and values it does not list after them; without one,
	// days of the week and months of the year sort as the calendar runs.
	const weekdayOrder = calendarNames.weekday;
	const monthOrder = calendarNames.monthofyear;
	const compared = (value) => String(value ?? "").trim().toLowerCase();

	// calendarOrder is the order of the days or months, when every value that is
	// not blank is one of their names or three-letter forms and there are at
	// least two; null otherwise.
	function calendarOrder(values) {
		for (const names of [weekdayOrder, monthOrder]) {
			const forms = [names.map(compared), names.map((name) => compared(name.slice(0, 3)))];
			const seen = new Set();
			let short = 0;
			let full = 0;
			const all = values.every((value) => {
				const text = compared(value);
				if (!text) return true;
				seen.add(text);
				// "May" reads the same either way, so it says neither.
				if (text === "may") return forms[0].includes(text);
				if (forms[0].includes(text)) full += 1;
				else if (forms[1].includes(text)) short += 1;
				else return false;
				return true;
			});
			if (all && seen.size >= 2) return short > full ? names.map((name) => name.slice(0, 3)) : [...names];
		}
		return null;
	}

	// orderPlaces maps each listed value to its place.
	const orderPlaces = (order) => new Map(order.map((value, index) => [compared(value), index]));

	// The page says which order a column was given (sort-order.js): a list, an
	// empty one for "as usual", or undefined for none.
	let givenOrder = null;
	const orderValuesWith = (lookup) => { givenOrder = lookup; };

	// fieldPlaces is how a field's values are placed, or null to leave them as
	// they come. A date grouped into periods keeps its own order.
	function fieldPlaces(field, values) {
		if (String(field).includes("@")) return null;
		const order = givenOrder?.(field) ?? (values.every((value) => value === null || value === undefined || typeof value === "string") ? calendarOrder(values) : null);
		return order?.length ? orderPlaces(order) : null;
	}

	// byPlace puts listed items in their order, ahead of the others, which keep theirs.
	function byPlace(places, items, valueOf) {
		const place = (item) => places.get(compared(valueOf(item))) ?? places.size;
		return [...items].sort((left, right) => place(left) - place(right));
	}

	// applyFieldOrders puts the rows and columns in their fields' custom orders.
	// The rows a Top N or value filter ranks stay in the order of their values.
	function applyFieldOrders(rows, columns, rowFields, columnFields, rule) {
		const rankedRows = rule?.limit > 0 || rule?.operator || rule?.direction;
		const ranked = !rankedRows ? -1 : rule.field ? rowFields.indexOf(rule.field) : null;
		const atLevel = rowFields.map(() => []);
		const collect = (nodes) => nodes.forEach((node) => { atLevel[node.level]?.push(node.path.at(-1)?.value); collect(node.children); });
		collect(rows);
		const places = rowFields.map((field, level) => fieldPlaces(field, atLevel[level]));
		const order = (nodes) => {
			const level = nodes[0]?.level;
			const known = places[level];
			const value = (node) => node.path.at(-1)?.value;
			if (known) {
				for (const node of nodes) {
					const listed = known.get(compared(value(node)));
					if (listed !== undefined) node.listed = listed;
				}
			}
			const ordered = known && ranked !== null && ranked !== level ? byPlace(known, nodes, value) : nodes;
			for (const node of ordered) if (node.children.length) node.children = order(node.children);
			return ordered;
		};
		const across = columnFields.map((field, level) => fieldPlaces(field, columns.map((column) => column.tuple[level])));
		let sortedColumns = columns;
		if (across.some(Boolean)) {
			// Where each group of columns first stands, so a field with no order of
			// its own keeps the order it came in.
			const first = columnFields.map(() => new Map());
			const groupOf = (column, level) => JSON.stringify(column.tuple.slice(0, level + 1));
			columns.forEach((column, index) => columnFields.forEach((_, level) => { if (!first[level].has(groupOf(column, level))) first[level].set(groupOf(column, level), index); }));
			const place = (column, level) => across[level]?.get(compared(column.tuple[level])) ?? across[level]?.size ?? 0;
			sortedColumns = [...columns].sort((left, right) => {
				for (let level = 0; level < columnFields.length; level += 1) {
					if (left.tuple[level] === right.tuple[level]) continue;
					return place(left, level) - place(right, level) || first[level].get(groupOf(left, level)) - first[level].get(groupOf(right, level));
				}
				return 0;
			});
		}
		return { rows: rowFields.length ? order(rows) : rows, columns: sortedColumns };
	}

	// sortRowNodes orders the row hierarchy by label at every level ("asc" or
	// "desc"); any other direction keeps the server's order. Blank sorts last.
	function sortRowNodes(nodes, direction) {
		if (direction !== "asc" && direction !== "desc") return nodes;
		const sign = direction === "asc" ? 1 : -1;
		const blank = (node) => node.label === "Blank";
		return [...nodes].sort((a, b) => {
			if (blank(a) !== blank(b)) return blank(a) ? 1 : -1;
			// A custom order's values come in it, or the other way round, ahead of the others.
			if (a.listed !== undefined || b.listed !== undefined) {
				if (a.listed === undefined || b.listed === undefined) return a.listed === undefined ? 1 : -1;
				if (a.listed !== b.listed) return sign * (a.listed - b.listed);
			}
			// Numbers by their size, those below zero first.
			const [left, right] = [a, b].map((node) => (/^-?\d+(\.\d+)?$/.test(node.sortLabel ?? "") ? Number(node.sortLabel) : Number.NaN));
			if (left !== right && Number.isFinite(left) && Number.isFinite(right)) return sign * (left - right);
			return sign * (a.sortLabel ?? a.label).localeCompare(b.sortLabel ?? b.label, undefined, { numeric: true, sensitivity: "base" });
		}).map((node) => (node.children.length ? { ...node, children: sortRowNodes(node.children, direction) } : node));
	}

	// sortRowNodesByValue orders each group of sibling rows by `valueOf(node)`,
	// largest first for "desc", as a value shown as a % difference or a share
	// is ranked by what it shows rather than by the amount Snowflake ordered
	// by. Rows with no value come last, either way; a group with none keeps
	// its order.
	function sortRowNodesByValue(nodes, valueOf, direction) {
		if (direction !== "asc" && direction !== "desc") return nodes;
		const sign = direction === "asc" ? 1 : -1;
		const values = nodes.map(valueOf).map((value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value)));
		const compare = (a, b) => (a.value === null || b.value === null ? Number(a.value === null) - Number(b.value === null) : sign * (a.value - b.value)) || a.index - b.index;
		const ordered = nodes.map((node, index) => ({ node, value: values[index], index })).sort(compare).map(({ node }) => node);
		return ordered.map((node) => (node.children.length ? { ...node, children: sortRowNodesByValue(node.children, valueOf, direction) } : node));
	}

	// parentKinds are the shares of the group one level above.
	const parentKinds = ["percentOfParentRow", "percentOfParentColumn"];

	function buildPivotMatrix(result, config) {
		const rowFields = Array.isArray(config?.rows) ? config.rows : [];
		const columnFields = Array.isArray(config?.columns) ? config.columns : [];
		const measures = Array.isArray(config?.measures) ? config.measures : [];
		const leafRows = Array.isArray(result?.leaf?.rows) ? result.leaf.rows : [];
		const rowTupleMap = new Map();
		const columnTupleMap = new Map();
		const cells = new Map();
		// The rows the cells were read for, and the cells read of the last one:
		// the warehouse returns a row's cells together, so a pivot cut short
		// stopped within that row, and every row after it was not read.
		const readRows = new Set();
		const lastRead = { row: null, columns: new Set() };
		for (const row of result?.rowTotals?.rows || []) {
			const tuple = rowFields.map((field) => row[field] ?? null);
			rowTupleMap.set(tupleKey(tuple), tuple);
		}
		for (const row of result?.columnTotals?.rows || []) {
			const tuple = columnFields.map((field) => row[field] ?? null);
			columnTupleMap.set(tupleKey(tuple), tuple);
		}
		const rowPlace = tupleReader(rowFields);
		const columnPlace = tupleReader(columnFields);
		for (const row of leafRows) {
			const { key: rowKey, tuple: rowTuple } = rowPlace(row);
			const { key: columnKey, tuple: columnTuple } = columnPlace(row);
			if (!rowTupleMap.has(rowKey)) rowTupleMap.set(rowKey, rowTuple);
			if (!columnTupleMap.has(columnKey)) columnTupleMap.set(columnKey, columnTuple);
			cells.set(`${rowKey}\u001f${columnKey}`, row);
			readRows.add(rowKey);
			if (rowKey !== lastRead.row) lastRead.columns = new Set();
			lastRead.row = rowKey;
			lastRead.columns.add(columnKey);
		}
		const rowTotals = new Map((result?.rowTotals?.rows || []).map((row) => [tupleKey(rowFields.map((field) => row[field] ?? null)), row]));
		const columnTotals = new Map((result?.columnTotals?.rows || []).map((row) => [tupleKey(columnFields.map((field) => row[field] ?? null)), row]));
		let columns = [...columnTupleMap.entries()].map(([key, tuple]) => ({ key, tuple, path: columnFields.map((field, index) => ({ dimension: field, value: tuple[index] })), label: columnFields.length ? labelFor(pathFor(columnFields, Object.fromEntries(columnFields.map((field, index) => [field, tuple[index]])))) : "Total" }));
		// The last column read of the last row read.
		let lastReadAt = null;
		let rows = buildRowTree([...rowTupleMap.values()], rowFields);
		// The order the warehouse sent the columns in: where it was cut short.
		const sentAt = new Map(columns.map((column, index) => [column.key, index]));
		({ rows, columns } = applyFieldOrders(rows, columns, rowFields, columnFields, config?.rowRule));
		const columnPlaces = new Map(columns.map((column, index) => [column.key, index]));
		const placeOf = (columnKey) => columnPlaces.get(columnKey) ?? -1;
		// Parent rows (the outer levels of an outline) show the rolled-up values of
		// their children, unless the result was cut short and would add up wrong.
		// The warehouse's own subtotals of an outer level (levelTotals) are right
		// whatever was cut short, and cover averages and distinct counts too;
		// they take the place of the rolled-up values where they came back. Each
		// group that came back is whole, even when the list of groups was cut
		// short, so they are used wherever they are found.
		const complete = !result?.leaf?.truncated && !result?.rowTotals?.truncated;
		const levels = new Map();
		for (const level of result?.levelTotals || []) {
			const fields = rowFields.slice(0, level.depth);
			const keyOf = (row) => tupleKey(fields.map((field) => row[field] ?? null));
			levels.set(level.depth, {
				rows: new Map((level.rows?.rows || []).map((row) => [keyOf(row), row])),
				cells: new Map((level.cells?.rows || []).map((row) => [`${keyOf(row)}\u001f${tupleKey(columnFields.map((field) => row[field] ?? null))}`, row])),
			});
		}
		// Outer groups the subtotals name but no row came back for: the pivot
		// stopped before them, unless a Top N or value rule left them out.
		const rule = config?.rowRule;
		const outer = result?.leaf?.truncated && rowFields.length > 1 && !(rule?.limit > 0 || rule?.operator) ? levels.get(1) : null;
		const listed = new Set(rows.map((node) => node.key));
		const missingGroups = outer ? buildRowTree([...outer.rows.values()].map((row) => [row[rowFields[0]] ?? null]), rowFields.slice(0, 1)).filter((node) => !listed.has(node.key)).map((node) => node.label) : [];
		const parentTotals = new Map();
		const parentCells = new Map();
		// Over rows a Top N keeps, a compared table's subtotals would cover the
		// whole group beside the sum of the rows shown: its values are added up
		// from the rows shown too, where those have them.
		// With an Other row in each group its subtotals are the group's own, whole,
		// as the query sent them: never the rows shown added up.
		const wholeAbove = Array.isArray(result?.groupOthers) ? otherInGroups(config) : 0;
		const covers = (level) => {
			if (level < wholeAbove) return complete ? "" : "all";
			return subtotalCovers(rule, rowFields, level, Boolean(result?.rankedHere && levels.has(level + 1)));
		};
		const leafValues = new Set([...rowTotals.values()].flatMap((row) => Object.keys(row).filter((key) => row[key] !== null && row[key] !== undefined)));
		// allRows are the group's own averages, distinct counts and the like over
		// every one of its rows, where its sums are of the rows shown: they cannot
		// be added up from those, so the grid shows them and says which they are.
		const allRows = new Map();
		const overAll = measures.filter((measure) => !rollsUp(measure) && !measure.from && (measure.showAs || "normal") === "normal").map(aggregateKey);
		const withLevel = (node, rowsUnder, own, at) => {
			if (node.level < wholeAbove) return own ?? {};
			const shownOnly = covers(node.level) === "shown";
			// The warehouse's own subtotal needs nothing added up under it.
			if (own && !shownOnly && (!complete || rolledKeys.every((key) => key in own))) return own;
			const rolled = complete ? rollup(rowsUnder(), measures) : {};
			if (!own) return rolled;
			if (!shownOnly) return { ...rolled, ...own };
			const kept = overAll.filter((key) => leafValues.has(key) && own[key] !== null && own[key] !== undefined);
			if (kept.length) allRows.set(at, Object.fromEntries(kept.map((key) => [key, own[key]])));
			return { ...rolled, ...Object.fromEntries(Object.entries(own).filter(([key]) => !leafValues.has(key))) };
		};
		const rolledKeys = measures.filter(rollsUp).map(aggregateKey);
		const summarize = (nodes) => {
			for (const node of nodes) {
				if (!node.children.length) continue;
				summarize(node.children);
				const level = levels.get(node.level + 1);
				if (!complete && !level) continue;
				const keys = leafKeys(node);
				parentTotals.set(node.key, withLevel(node, () => keys.map((key) => rowTotals.get(key)), level?.rows.get(node.key), node.key));
				for (const column of columns) {
					const cell = `${node.key}\u001f${column.key}`;
					parentCells.set(cell, withLevel(node, () => keys.map((key) => cells.get(`${key}\u001f${column.key}`)), level?.cells.get(cell), cell));
				}
			}
		};
		summarize(rows);
		// shownValue is a value as its "show values as" setting shows it in the
		// grid: a share of a total, or a difference from another value or from
		// the previous column. Values worked out along the time field are not
		// reworked here and come back as they are, as do plain values.
		const grandTotal = result?.grandTotal?.rows?.[0] || {};
		const previousRow = previousRows(rows, { gaps: ruleLeavesOut(rule, rowFields) });
		const siblings = siblingGroups(rows);
		let rowLevels = null;
		const rankedAmong = (kind, rowKey) => (ranksAcross(kind) ? (rowLevels ??= levelGroups(rows)) : siblings).get(rowKey) || [];
		// A value worked out along the time field (a moving average, a running
		// total, the change from last year) comes from the same series as the
		// grid's, built when first asked for.
		let series = null;
		let nodeByKey = null;
		const nodeOf = (rowKey) => {
			if (!nodeByKey) {
				nodeByKey = new Map();
				const visit = (nodes) => nodes.forEach((node) => { nodeByKey.set(node.key, node); visit(node.children); });
				visit(rows);
			}
			return nodeByKey.get(rowKey);
		};
		// parentsOf finds what a cell's shares of its parents divide by, as
		// { parentRow, parentColumn }: records of values, like a row's total. It is
		// null in a pivot that shows none. `node` is the row (null for the grand
		// total row), `columnKey` its column (null for the total column), `total`
		// the row's total and `cellAt` its cells, for a row the matrix does not
		// have (Other).
		//
		// The parent of a row is the subtotal of its group in the same column, as
		// its line shows it: of every row in it, or, where a Top N or value
		// filter leaves rows out inside the group, the "total of rows shown". An
		// outermost row's is the grand total. The parent of a column is the row's total over the columns of its
		// group, or over all of them for an outermost one. A total is all of itself.
		const sharesParent = parentKinds.map((kind) => measures.some((measure) => measure?.showAs === kind));
		const wholeRows = sharesParent[0] && result?.parents?.rows ? buildPivotMatrix(result.parents.rows, { ...config, rows: result.parents.rows.rows || rowFields.slice(0, -1), rowRule: null }) : null;
		const wholeColumns = sharesParent[1] && result?.parents?.columns ? buildPivotMatrix({ ...result.parents.columns, rankedHere: result.rankedHere }, { ...config, columns: columnFields.slice(0, -1) }) : null;
		const parentRowsFound = new Map();
		const parentRow = (node, columnKey) => {
			const above = node && rowFields.length ? node.level - 1 : -1;
			if (above < 0) return columnKey === null ? grandTotal : columnTotals.get(columnKey);
			const key = tupleKey(node.path.slice(0, above + 1).map(({ value }) => value));
			const at = columnKey === null ? key : `${key}\u001f${columnKey}`;
			if (parentRowsFound.has(at)) return parentRowsFound.get(at);
			const own = columnKey === null ? parentTotals.get(key) : parentCells.get(at);
			const whole = wholeRows && covers(above) !== "shown" && (columnKey === null ? wholeRows.rowTotals.get(key) ?? wholeRows.parentTotals.get(key) : wholeRows.cells.get(at) ?? wholeRows.parentCells.get(at));
			const found = own && whole ? { ...whole, ...own } : own ?? whole ?? undefined;
			parentRowsFound.set(at, found);
			return found;
		};
		const columnGroups = new Map();
		const parentColumn = (node, columnKey, total, cellAt) => {
			if (columnKey === null || columnFields.length < 2) return total;
			const group = tupleKey(columns[placeOf(columnKey)]?.tuple.slice(0, -1) || []);
			const at = `${node?.key}\u001f${group}`;
			const read = !wholeColumns || node?.other ? undefined : node ? wholeColumns.cells.get(at) ?? wholeColumns.parentCells.get(at) : wholeColumns.columnTotals.get(group);
			// Sums and counts add up across the group's columns when every cell was read.
			const adds = result?.leaf?.truncated ? [] : measures.filter((measure) => measure?.showAs === "percentOfParentColumn" && ["sum", "count"].includes(String(measure.function).toLowerCase()) && !(read && aggregateKey(measure) in read));
			if (!adds.length || !cellAt) return read;
			if (!columnGroups.size) for (const column of columns) {
				const of = tupleKey(column.tuple.slice(0, -1));
				columnGroups.set(of, [...(columnGroups.get(of) || []), column.key]);
			}
			return { ...rollup((columnGroups.get(group) || []).map(cellAt), adds), ...read };
		};
		const parentsOf = (node, columnKey, total, cellAt) => (sharesParent[0] || sharesParent[1] ? {
			parentRow: sharesParent[0] ? parentRow(node, columnKey) : undefined,
			parentColumn: sharesParent[1] ? parentColumn(node, columnKey, total, cellAt) : undefined,
		} : null);
		// fractionOf is a value as the share of a total its setting asks for.
		const fractionOf = (kind, key, value, totals, parents) => showAsFraction(kind, value, { ...totals, parentRow: parents?.parentRow?.[key], parentColumn: parents?.parentColumn?.[key] });
		function timeValue(measure, rowKey, columnKey) {
			series ??= buildTimeSeries(matrix, config?.fiscalStart || 1);
			const column = columnKey === series.rowTotalColumn?.key ? series.rowTotalColumn : columns.find((candidate) => candidate.key === columnKey);
			const node = nodeOf(rowKey);
			if (!column || !node) return null;
			const shown = series.compute(measure.showAs, node, column, aggregateKey(measure), measure.sameDays);
			if (!shown || shown.reason || shown.value === undefined || shown.value === null) return null;
			if (!measure.showAs.includes("iffFrom")) return shown.value;
			return varianceOf(measure.showAs, shown.value, shown.base)?.amount ?? null;
		}
		function shownValue(measure, rowKey, columnKey) {
			const key = aggregateKey(measure);
			// An outer row (a region over its months) uses its subtotals.
			const cellAt = (at) => cells.get(`${rowKey}\u001f${at}`) ?? parentCells.get(`${rowKey}\u001f${at}`);
			const cell = cellAt(columnKey);
			const value = cell?.[key];
			const kind = measure?.showAs;
			if (!kind || kind === "normal") return value;
			if (rankKinds.includes(kind)) {
				const valueOf = (node) => (node.children?.length ? parentCells : cells).get(`${node.key}\u001f${columnKey}`)?.[key];
				const group = rankedAmong(kind, rowKey);
				const own = group.find((node) => node.key === rowKey);
				return own ? rankOf(kind, valueOf(own), group.map(valueOf)) : null;
			}
			if (timeKinds.includes(kind)) return timeValue(measure, rowKey, columnKey);
			if (varianceKinds.includes(kind)) {
				let base;
				if (comparesWithValue(kind)) base = cell?.[measure.compareTo];
				else if (kind.endsWith("PreviousRow")) {
					const before = previousRow.get(rowKey);
					base = before ? (before.children?.length ? parentCells : cells).get(`${before.key}\u001f${columnKey}`)?.[key] : undefined;
				} else {
					const index = placeOf(columnKey);
					base = index > 0 ? cellAt(columns[index - 1].key)?.[key] : undefined;
				}
				return varianceOf(kind, value, base)?.amount ?? null;
			}
			const total = rowTotals.get(rowKey) ?? parentTotals.get(rowKey);
			return fractionOf(kind, key, value, { grand: grandTotal[key], row: total?.[key], column: columnTotals.get(columnKey)?.[key] }, parentsOf(nodeOf(rowKey), columnKey, total, cellAt));
		}
		// shownRowTotal is a row's total as its "show values as" setting shows
		// it, as the row-total column does: a share of the grand total (a row's
		// own total is all of its row), or a difference from another value or
		// from the row before. A difference from the previous column has none,
		// so it is blank.
		// An outer row (a region over its months) uses its subtotal.
		function shownRowTotal(measure, rowKey) {
			const key = aggregateKey(measure);
			const total = rowTotals.get(rowKey) ?? parentTotals.get(rowKey);
			const value = total?.[key];
			const kind = measure?.showAs;
			if (!kind || kind === "normal") return value;
			if (rankKinds.includes(kind)) {
				const totalOf = (node) => (rowTotals.get(node.key) ?? parentTotals.get(node.key))?.[key];
				return rankOf(kind, value, rankedAmong(kind, rowKey).map(totalOf));
			}
			// As in the grid, a time value's row total is the row's one value with
			// no column fields; with them, and the periods down the rows, it is
			// worked out from each row's own totals.
			if (timeKinds.includes(kind)) {
				if (!columnFields.length) return timeValue(measure, rowKey, columns[0]?.key);
				series ??= buildTimeSeries(matrix, config?.fiscalStart || 1);
				return series.axis === "rows" ? timeValue(measure, rowKey, series.rowTotalColumn.key) : null;
			}
			if (varianceKinds.includes(kind)) {
				if (comparesWithValue(kind)) return varianceOf(kind, value, total?.[measure.compareTo])?.amount ?? null;
				const before = kind.endsWith("PreviousRow") ? previousRow.get(rowKey) : null;
				return before ? (varianceOf(kind, value, (before.children?.length ? parentTotals : rowTotals).get(before.key)?.[key])?.amount ?? null) : null;
			}
			return fractionOf(kind, key, value, { grand: grandTotal[key], row: value, column: grandTotal[key] }, parentsOf(nodeOf(rowKey), null, total));
		}
		// shownAsPercent is whether shownValue gives a fraction to show as a percentage.
		const shownAsPercent = (measure) => {
			const kind = measure?.showAs;
			if (!kind || kind === "normal" || rankKinds.includes(kind)) return false;
			return varianceKinds.includes(kind) || timeKinds.includes(kind) ? kind.startsWith("percent") : true;
		};
		const valueTypes = new Map((result?.leaf?.columns || []).map((column) => [column.key, column.type]));
		const matrix = {
			// valueType is the type the warehouse gave a value's column, such as currency.
			valueType: (key) => valueTypes.get(key),
			rowFields,
			columnFields,
			measures,
			// measuresAt are the values shown under a column, by its place, or -1
			// for the total: all of them in a pivot without column fields.
			measuresAt: (at) => (columnFields.length ? measuresUnder(measures, at, columns.length) : measures),
			// sameDays is the pivot again over last year's same days as the
			// latest, partial period, when a value asks for them. Without a
			// matrix the pivot does not go back to those days.
			sameDays: result?.sameDays ? { ...result.sameDays, matrix: result.sameDays.result ? buildPivotMatrix(result.sameDays.result, config) : null } : null,
			rows,
			parentTotals,
			parentCells,
			allRows,
			// subtotalCovers says what the subtotals at a level cover (see above).
			subtotalCovers: covers,
			// parentsOf is what a cell's shares of its parents divide by (see above).
			parentsOf,
			columns,
			cells,
			rowTotals,
			columnTotals,
			grandTotal: result?.grandTotal?.rows?.[0] || {},
			// cutShort says the cells stopped at the cell limit: a cell that is not
			// there may not have been read, rather than had no rows.
			cutShort: Boolean(result?.leaf?.truncated),
			// missingGroups are the outer groups it stopped before, by name.
			missingGroups,
			// unread says a leaf cell has no value because the pivot stopped at its
			// cell limit before it, not because no rows have it.
			unread: (rowKey, columnKey) => {
				if (!result?.leaf?.truncated || cells.has(`${rowKey}\u001f${columnKey}`)) return false;
				if (!readRows.has(rowKey)) return true;
				if (rowKey !== lastRead.row) return false;
				lastReadAt ??= Math.max(-1, ...[...lastRead.columns].map((key) => sentAt.get(key) ?? -1));
				return (sentAt.get(columnKey) ?? -1) > lastReadAt;
			},
			aggregateKey,
			labelFor,
			shownValue,
			shownRowTotal,
			shownAsPercent,
		};
		return matrix;
	}

	return { aggregateKey, hiddenFrom, hiddenValue, isHidden, measuresUnder, otherInGroups, previousRows, ruleLeavesOut, subtotalCovers, buildPivotMatrix, buildTimeSeries, labelFor, nameNumbersWith, periodText, rankKinds, rankOf, showAsFraction, sortRowNodes, sortRowNodesByValue, calendarOrder, orderValuesWith, timeItem, timeKinds, tupleKey, varianceKinds, varianceOf };
});
