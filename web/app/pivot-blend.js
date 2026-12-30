// Comparing a pivot with a second table, such as its targets or budget: the
// other table's columns, fetched once each, and its values added to the
// pivot's result. The rules are in pivot-blend-model.js.
import { state } from "./state.js";
import { aggregateKey, api } from "./globals.js";
import { leftOutText } from "./pivot-left-out.js";
import { heldAnswer } from "./pivot-scope.js";
import { oldestRead, stampReads } from "./pivot-timing.js";
import { byItsMonth, byMonth, coverText, cutMonthsRequest, dateCover, probeRequest, shareAnswer, underCover } from "./pivot-blend-cover.js";
import { blendResults, cellsToAddUp, keepsSomeRows, keptToOwnRows, matchFields, narrowedOnlyHere, notReachedText, otherRequest, totalsRequest, wholeGroupsDepth, withTotalsOf, withWholeTotals } from "./pivot-blend-model.js";

const columnCache = new Map();

// otherTableColumns are a table's columns, as the table picker lists them.
export async function otherTableColumns(source, signal) {
	if (!columnCache.has(source)) {
		const pending = api(`/api/v1/source-columns?${new URLSearchParams({ source })}`, { signal, fallbackMessage: "Could not read the other table's columns" })
			.then(({ columns = [] }) => columns)
			.catch((error) => { columnCache.delete(source); throw error; });
		columnCache.set(source, pending);
	}
	return columnCache.get(source);
}

// otherTableName is the short name of a table: SALES_TARGETS for DEMO.PUBLIC.SALES_TARGETS.
export const otherTableName = (source) => String(source || "").split(".").at(-1);

// comparedSource is the table a pivot takes values from besides its own, if any.
export const comparedSource = (pivot) => (pivot?.measures || []).find((measure) => measure.from)?.from || "";

// comparedPivot is what a pivot request needs from the table the pivot is
// compared with: that table's pivot request, its columns and how the fields
// match. null when the pivot compares with no table; { problem, columns }
// when a field has no match there. depth is how many of the leading row
// fields it matches, and missing names the first row field it has not.
// `own`, the pivot's own result, keeps the other table to its rows when the
// pivot's table is narrowed by more than the other can be (ownRowsOnly). Under
// a Top N those are the rows the pivot has without it, which `readAll` reads,
// as its totals cover them too; a result shown already knows them (ownRows).
export async function comparedPivot(request, signal, own = null, readAll = null, shape = state.pivot) {
	const source = comparedSource(state.pivot);
	if (!source) return null;
	const name = otherTableName(source);
	const columns = await otherTableColumns(source, signal);
	const { matches, problem, depth, missing, missingLabel } = matchFields(shape, state.availableColumns, columns, name);
	if (problem) return { problem, columns };
	// Filters on a field both tables have narrow the other table too: West's sales, West's target.
	const filterMatches = [...matches];
	for (const column of state.availableColumns) {
		const other = columns.find((candidate) => candidate.key.toLowerCase() === column.key.toLowerCase() || candidate.label.toLowerCase() === column.label.toLowerCase());
		if (other && !filterMatches.some((match) => match.field === column.key)) filterMatches.push({ field: column.key, other: other.key });
	}
	// Each summary once, as for the pivot's own values.
	const seen = new Set();
	const measures = state.pivot.measures.filter((measure) => measure.from === source && !seen.has(aggregateKey(measure)) && seen.add(aggregateKey(measure)));
	const asked = otherRequest(request, { source, measures }, filterMatches);
	// Beside a pivot that hides small groups it hides its own, over its own
	// fields; it is then always read whole, as its values for some rows less
	// those for all would give away what it hides.
	const hides = request.hideSmall;
	if (hides) {
		const mapped = new Map(matchFields(state.pivot, state.availableColumns, columns, name).matches.map((match) => [match.field, match.other]));
		const theirs = (fields) => fields.filter((field) => mapped.has(field)).map((field) => mapped.get(field));
		asked.hideSmall = { below: hides.below, rows: theirs(hides.rows), columns: theirs(hides.columns) };
	}
	const ownRowsOnly = Boolean(own) && narrowedOnlyHere(request, filterMatches);
	let ownRows = [];
	if (ownRowsOnly && !hides) {
		ownRows = own.ownRows ?? keptToOwnRows(keepsSomeRows(request) && readAll ? await readAll() : own, request, matches);
		asked.filters = [...asked.filters, ...ownRows];
	}
	return { source, name, columns, matches, depth, missing, missingLabel, ownRowsOnly, ownRows, dates: datesBoth(filterMatches, columns), hasOther: (key) => filterMatches.some((match) => ownColumn(match.field) === key), notReached: notReachedText(request, filterMatches, state.availableColumns, name), request: asked };
}

const ownColumn = (field) => (field.includes("@") ? field.slice(0, field.lastIndexOf("@")) : field);

// datesBoth are the date columns both tables have, as { own, other }.
function datesBoth(matches, columns) {
	const isDate = (list, key) => list.find((column) => column.key === key)?.type === "date";
	const pairs = matches.map((match) => ({ own: ownColumn(match.field), other: ownColumn(match.other) }));
	return pairs.filter(({ own, other }, index) => isDate(state.availableColumns, own) && isDate(columns, other) && pairs.findIndex((pair) => pair.own === own) === index);
}

// monthsCovered is which days the pivot's date filters and its data keep, when
// they cut a month and the compared table is by month (one date a month); else
// null.
async function monthsCovered(request, compared, spread, read) {
	for (const { own, other } of compared.dates) {
		// The dates the whole table has, whatever the pivot is filtered to.
		const whole = await read({ source: request.source, ...(request.calculatedColumns ? { calculatedColumns: request.calculatedColumns } : {}), filters: [], rows: [`${own}@month`], columns: [], measures: [{ function: "count" }], limit: 1, spansOnly: true });
		const cover = dateCover(request, own, other, compared.hasOther, new Date(), whole.grandTotal?.spans?.[0]);
		if (!cover) continue;
		if (spread) return cover;
		const dates = await read(probeRequest(compared.request, cover));
		if (byMonth((dates.leaf?.rows || []).map((row) => row[`${other}@day`]))) return cover;
	}
	return null;
}

// blendPivot adds the compared table's values to a pivot's result. When a
// pivot field has no match in that table the result comes back as it is, with
// blendProblem saying why, and its values show as blank.
// `fresh` reads that table again too. `shape` has the fields the result is by,
// when they are not all of the pivot's.
export async function blendPivot(result, request, signal, fresh = false, shape = state.pivot) {
	const read = async (body, fallbackMessage) => stampReads(heldAnswer(await api("/api/v1/pivot", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ...body, ...(fresh ? { fresh } : {}), ...(request.heldOnly ? { heldOnly: true } : {}) }),
		signal,
		fallbackMessage,
	})));
	// The pivot without its Top N, read once and only where it is needed: its
	// cells are added up, so as many as a pivot may have of any values.
	let all = null;
	const readAll = () => (all ??= read({ ...request, rowRule: undefined, limit: Math.max(request.limit || 0, cellsToAddUp) }, "Could not read the pivot's totals"));
	const compared = await comparedPivot(request, signal, result, readAll, shape);
	if (!compared) return result;
	if (request.hideSmall && compared.source === request.source) return { ...result, blendProblem: "A pivot that hides small groups cannot be compared with its own table: two views of the same rows can give a hidden one away" };
	if (compared.problem) return { ...result, blendProblem: compared.problem };
	const { ownRowsOnly, depth, matches } = compared;
	const readPlain = (body) => read(body, `Could not read ${compared.name}`);
	const spread = matches.some((match) => match.spread);
	const cover = await monthsCovered(request, compared, spread, readPlain);
	if (cover && request.hideSmall) cover.hides = true;
	// The months a date filter cuts are read whole and shared by its days.
	const readOther = async (body) => {
		if (!cover) return readPlain(body);
		const whole = underCover(body, cover);
		const cut = cutMonthsRequest(whole, cover, cellsToAddUp);
		const own = byItsMonth(whole, cover);
		const [answer, parts] = await Promise.all([readPlain(whole), !own && cut && !cover.hides ? readPlain(cut) : null]);
		const cells = !own ? parts?.leaf : answer.leaf?.truncated && cut ? (await readPlain(cut)).leaf : answer.leaf;
		return shareAnswer(answer, cells || null, cover, { rows: whole.rows, columns: whole.columns, spread });
	};
	const reads = [];
	let blended;
	if (!keepsSomeRows(request)) {
		reads.push(await readOther(compared.request));
		blended = blendResults(result, reads[0], matches, depth, { ownRowsOnly, cover });
	} else if (request.hideSmall) {
		const whole = await readOther({ ...compared.request, limit: Math.max(compared.request.limit || 0, cellsToAddUp) });
		reads.push(whole);
		blended = blendResults(result, whole, matches, depth, { ownRowsOnly, keptRowsOnly: true, cover });
		if (ownRowsOnly || matches.some((match) => match.spread)) blended = withTotalsOf(blended, blendResults(await readAll(), whole, matches, depth, { ownRowsOnly, cover }), wholeGroupsDepth(request));
	} else {
		// A Top N keeps some rows, and its totals and Other cover them all: the
		// other table is read for the rows kept, and again for the totals.
		const groups = wholeGroupsDepth(request);
		const addsUp = ownRowsOnly || spread;
		const kept = { ...compared.request, filters: [...compared.request.filters, ...keptToOwnRows(result, request, matches)] };
		reads.push(...await Promise.all([readOther(kept), readOther(addsUp ? { ...compared.request, limit: Math.max(compared.request.limit || 0, cellsToAddUp) } : totalsRequest(compared.request, groups))]));
		const options = { ownRowsOnly, keptRowsOnly: true, cover };
		blended = addsUp
			? withTotalsOf(blendResults(result, reads[0], matches, depth, options), blendResults(await readAll(), reads[1], matches, depth, { ownRowsOnly, cover }), groups)
			: blendResults(result, withWholeTotals(reads[0], reads[1], groups, depth), matches, depth, options);
	}
	const [other] = reads;
	// What that table has and the pivot no row for: read for every row, not
	// only the pivot's own.
	const leavesOut = shape === state.pivot && (ownRowsOnly || spread);
	const everyOne = !leavesOut ? null : ownRowsOnly && compared.ownRows.length
		? await readOther({ ...compared.request, filters: compared.request.filters.filter((filter) => !compared.ownRows.includes(filter)), limit: Math.max(compared.request.limit || 0, cellsToAddUp) })
		: reads.at(-1);
	const ownCells = leavesOut && keepsSomeRows(request) ? (await readAll()).leaf : result.leaf;
	const leftOut = leavesOut ? leftOutText({
		own: ownCells, theirs: everyOne.leaf, matches, table: compared.name, cover,
		keys: (everyOne.leaf?.columns || []).map((column) => column.key).filter((key) => key.startsWith("__aggregate__")),
		labelOf: (key) => state.availableColumns.find((column) => column.key === key)?.label || key,
	}) : "";
	const sharedText = cover && (!spread || cover.mixed || other.shared?.tooMany) ? coverText(cover, compared.name, other.shared) : "";
	// The read of the other table is a query of its own, for the Query history.
	const parts = reads.flatMap((answer) => [answer?.leaf, answer?.rowTotals, answer?.columnTotals, answer?.grandTotal]).filter((part) => part && !part.cached && Number.isFinite(part.elapsedMs));
	return {
		...blended,
		...(ownRowsOnly ? { ownRows: compared.ownRows } : {}),
		comparedRead: { name: compared.name, elapsedMs: parts.length ? parts.reduce((total, part) => total + part.elapsedMs, 0) : undefined, queryId: other?.leaf?.queryId || "", cached: !parts.length && Boolean(other?.leaf?.cached), readAt: Math.min(...reads.map((answer) => oldestRead(answer) ?? Infinity)) },
		blendedWith: compared.source,
		...(sharedText ? { blendShared: sharedText } : {}),
		...(leftOut ? { blendLeftOut: leftOut } : {}),
		...(reads.some((answer) => answer?.hidden?.values) ? { comparedHides: compared.name } : {}),
		...(compared.notReached ? { blendNotReached: compared.notReached } : {}),
		...(compared.missing ? { blendMissing: { problem: compared.missing, label: compared.missingLabel } } : {}),
		...(compared.matches.some((match) => match.spread) ? { blendSpread: compared.matches.find((match) => match.spread).spread, blendSpreadField: compared.matches.find((match) => match.spread).field } : {}),
	};
}
