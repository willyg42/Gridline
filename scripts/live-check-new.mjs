// The real-account checks of SQL that had only run against the demo or a
// stand-in database: custom sort order, MATCH positions, conditional median and
// percentile, several conditional totals in one query, grouped summaries, a
// larger pivot, scheduled report sheets, table rules and the data's age.
// scripts/live-check.mjs runs them against a local-mode server whose own folder
// is a temporary one, so rules, schedules and their files stay there.
//
// Everything is READ-ONLY in the warehouse. Each check compares its answer with
// another shape of query, or with how the test table is built. About 40
// warehouse queries in all.
import fs from "node:fs";
import path from "node:path";

// table describes what is checked: the test table, or with --demo the demo's
// big one, which only shows that the script itself works.
export const realTable = {
	source: '"GRIDLINE_TEST"."DATA"."ORDERS_BIG"', rows: 5_000_000, key: (name) => name,
	// Row n (from 1) by Order ID is ORD- and n-1.
	firstNumber: 0, thenById: true, allPositions: true, probe: 1_234_567, restaurant: { id: "R1891", rows: 4965 },
};
// The demo loses the first sort key when the Order ID follows it, so it is not
// asked for that second key, and it does not keep ties in Order ID order. It
// gives a row's place only for the first match in its own order.
export const demoTable = {
	source: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", rows: 1_248_395_172, key: (name) => name.toLowerCase(),
	firstNumber: 1, thenById: false, allPositions: false, probe: 1_234_567, restaurant: null,
};

export async function newChecks({ check, assert, call, table, scheduleRoot }) {
	const { source, rows: ROWS } = table;
	const [ID, DATE, REGION, RESTAURANT, SALES, TRANSACTIONS, STATUS] = ["ORDER_ID", "BUSINESS_DATE", "REGION", "RESTAURANT", "NET_SALES", "TRANSACTIONS", "STATUS"].map(table.key);
	const columns = [ID, DATE, REGION, RESTAURANT, SALES, TRANSACTIONS, STATUS];
	const idAt = (row) => `ORD-${String(row - 1 + table.firstNumber).padStart(10, "0")}`;
	const rowOfId = (id) => Number(String(id).slice(4)) + 1 - table.firstNumber;
	const close = (got, want, what) => assert(got !== null && got !== undefined && got !== "" && Math.abs(Number(got) - Number(want)) <= Math.max(0.005, Math.abs(Number(want)) * 1e-9), `${what}: ${got} should be ${want}`);

	const spec = (extra = {}) => ({ source, limit: 100, sort: "", direction: "asc", search: "", filters: [], columns, ...extra });
	const is = (column, value) => ({ column, operator: "equals", value, group: "group-1", groupLogic: "and" });
	const pivot = (body) => call("POST", "/pivot", { source, search: "", filters: [], rows: [], columns: [], limit: 500, ...body });
	const measure = (fn, column = "", when) => ({ function: fn, column, ...(when ? { when } : {}) });
	// keysOf are a pivot part's value columns, in the order of the measures.
	const keysOf = (part, measures) => part.columns.slice(-measures).map((column) => column.key);
	const tieBreak = table.thenById ? { thenBy: [{ column: ID, direction: "asc" }] } : {};
	const withSession = async (body, fn) => {
		const session = await call("POST", "/query-sessions", body);
		const at = `/query-sessions/${session.id}`;
		try {
			return await fn({
				page: (row) => call("GET", `${at}/pages?row=${row}`),
				totals: (request) => call("POST", `${at}/totals`, request),
				lookup: (request) => call("POST", `${at}/lookup`, request),
			});
		} finally {
			await call("DELETE", at).catch(() => {});
		}
	};
	const firstRow = (extra) => withSession(spec({ limit: 25, ...extra }), async (session) => (await session.page(1)).rows[0]);
	const refused = async (promise) => {
		try {
			const answer = await promise;
			return answer?.unavailable ? String(answer.reason || "unavailable") : "";
		} catch (error) {
			return error.message;
		}
	};

	// What later checks compare with, filled in by the earlier ones.
	const known = {};
	const need = (name) => { assert(known[name] !== undefined, `not checked: the earlier check that finds ${name} failed`); return known[name]; };

	await check("custom sort order: pages, block edges and the last page, in both directions", async () => {
		const counted = await pivot({ rows: [STATUS], measures: [measure("count")] });
		const [key] = keysOf(counted.rowTotals, 1);
		const count = new Map(counted.rowTotals.rows.map((record) => [record[STATUS], Number(record[key])]));
		const statuses = [...count.keys()].sort();
		assert(statuses.length >= 2 && statuses.every((value) => typeof value === "string" && value), `at least two statuses, none blank: ${JSON.stringify(statuses)}`);
		assert([...count.values()].reduce((a, b) => a + b, 0) === ROWS, "the statuses add up to the table");
		// All but one status is listed, back to front; the other sorts after
		// them whichever way the column is sorted.
		const unlisted = statuses[Math.floor((statuses.length - 1) / 2)];
		const listed = statuses.filter((value) => value !== unlisted).reverse();
		const sortOrders = [{ column: STATUS, values: listed }];
		const orderOf = { asc: [...listed, unlisted], desc: [...[...listed].reverse(), unlisted] };
		const statusAt = (direction, row) => {
			let before = 0;
			return orderOf[direction].find((value) => row <= (before += count.get(value)));
		};
		const sorted = (direction) => spec({ sort: STATUS, direction, ...tieBreak, sortOrders });
		const readAt = async (session, direction, row) => {
			const page = await session.page(row);
			page.rows.forEach((record, index) => assert(record[STATUS] === statusAt(direction, page.startRow + index), `${direction} row ${page.startRow + index} should be ${statusAt(direction, page.startRow + index)}, got ${record[STATUS]}`));
			const ids = page.rows.map((record) => record[ID]);
			ids.forEach((id, index) => assert(!table.thenById || !index || page.rows[index - 1][STATUS] !== page.rows[index][STATUS] || ids[index - 1] < id, `${direction}: Order IDs run upward within a status: ${ids[index - 1]} then ${id}`));
			assert(page.startRow <= row && row < page.startRow + page.rows.length, `row ${row} is on the page read`);
			return page.rows[row - page.startRow];
		};
		for (const direction of ["asc", "desc"]) {
			await withSession(sorted(direction), async (session) => {
				const first = await readAt(session, direction, 1);
				const last = await readAt(session, direction, ROWS);
				if (direction === "asc") {
					await readAt(session, direction, count.get(listed[0]) + 1);
					known.ascFirst = first[ID];
					known.ascLast = last[ID];
				}
				assert(last[STATUS] === unlisted, `the last row (${direction}) is the unlisted status`);
			});
		}
		const lowest = await firstRow({ sort: ID, filters: [is(STATUS, listed[0])] });
		const highest = await firstRow({ sort: ID, direction: "desc", filters: [is(STATUS, unlisted)] });
		assert(!table.thenById || known.ascFirst === lowest[ID], `the first row ${known.ascFirst} should be the first ${listed[0]} order, ${lowest[ID]}`);
		assert(!table.thenById || known.ascLast === highest[ID], `the last row ${known.ascLast} should be the last ${unlisted} order, ${highest[ID]}`);
		Object.assign(known, { count, listed, unlisted, sortOrders, lastUnlisted: highest[ID] });
		console.log(`       ${statuses.length} statuses; "${unlisted}" left unlisted`);
	});

	await check("MATCH and XMATCH: a value's place in the order shown, first and last", async () => {
		const [count, listed, unlisted, sortOrders] = ["count", "listed", "unlisted", "sortOrders"].map(need);
		const at = table.probe;
		const question = (column, value, extra = {}) => ({ column, value, returns: [ID], position: true, ...extra });
		await withSession(spec({ sort: ID }), async (session) => {
			const found = await session.lookup(question(ID, idAt(at), { returns: [ID, SALES] }));
			assert(found.found && found.position === at, `${idAt(at)} should be at row ${at}: ${JSON.stringify(found)}`);
			const page = await session.page(at);
			const record = page.rows[at - page.startRow];
			assert(record[ID] === idAt(at), `the page at row ${at} holds ${record[ID]}`);
			close(found.values[1], record[SALES], `the sales MATCH returns for row ${at}`);
			known.probe = { row: at, id: idAt(at), sales: record[SALES] };
			const last = table.allPositions && await session.lookup(question(STATUS, unlisted, { last: true }));
			assert(!table.allPositions || last.found && last.position === rowOfId(need("lastUnlisted")), `the last ${unlisted} row should be ${rowOfId(need("lastUnlisted"))}: ${JSON.stringify(last)}`);
		});
		if (!table.allPositions) return;
		await withSession(spec({ sort: ID, direction: "desc" }), async (session) => {
			const found = await session.lookup(question(ID, idAt(at)));
			assert(found.found && found.position === ROWS - at + 1, `descending, ${idAt(at)} should be at row ${ROWS - at + 1}: ${JSON.stringify(found)}`);
		});
		if (listed.length < 2) return;
		await withSession(spec({ sort: STATUS, ...tieBreak, sortOrders }), async (session) => {
			const found = await session.lookup(question(STATUS, listed[1]));
			assert(found.found && found.position === count.get(listed[0]) + 1, `under the custom order, the first ${listed[1]} row should be ${count.get(listed[0]) + 1}: ${JSON.stringify(found)}`);
		});
	});

	await check("median and percentile of the rows meeting a condition have the right share of them at or below", async () => {
		const regions = await pivot({ rows: [REGION], measures: [measure("count"), measure("sum", SALES)] });
		const [countKey, sumKey] = keysOf(regions.rowTotals, 2);
		known.regions = regions.rowTotals.rows.map((record) => ({ name: record[REGION], rows: Number(record[countKey]), sum: Number(record[sumKey]) }));
		assert(known.regions.reduce((sum, region) => sum + region.rows, 0) === ROWS, "the regions add up to the table");
		const region = known.regions[0];
		const totals = await withSession(spec(), (session) => session.totals({ columns: [SALES], when: [{ column: REGION, criterion: region.name }], percentiles: [0.5, 0.9] }));
		assert(totals.rows === region.rows, `the condition keeps ${region.rows} rows: ${totals.rows}`);
		const [median, ninetieth] = totals.percentiles;
		const shares = await pivot({ rows: [REGION], filters: [is(REGION, region.name)], measures: [median, ninetieth].flatMap((value) => ["less_than_or_equal", "less_than"].map((operator) => measure("count", "", { column: SALES, operator, value: String(value) }))) });
		const figures = keysOf(shares.grandTotal, 4).map((key) => Number(shares.grandTotal.rows[0][key]) / region.rows);
		const slack = totals.percentilesApproximate ? 0.02 : 0.001;
		[[0.5, median, figures[0], figures[1]], [0.9, ninetieth, figures[2], figures[3]]].forEach(([share, value, atOrBelow, below]) => {
			assert(atOrBelow >= share - slack && below <= share + slack, `${share} of ${region.name} is ${value}, with ${below} below and ${atOrBelow} at or below it`);
		});
		known.median = { region: region.name, value: median, approximate: totals.percentilesApproximate === true };
		console.log(`       ${region.name}: median ${median}, 90th ${ninetieth}${totals.percentilesApproximate ? " (estimates)" : ""}`);
	});

	await check("totals for several criteria in one query equal the pivot's totals of each", async () => {
		const regions = need("regions");
		const answer = await withSession(spec(), (session) => session.totals({ columns: [SALES], each: regions.map((region) => [{ column: REGION, criterion: region.name }]) }));
		assert(answer.each?.length === regions.length, `one answer for each of ${regions.length} regions: ${JSON.stringify(answer).slice(0, 200)}`);
		regions.forEach((region, index) => {
			assert(answer.each[index].rows === region.rows, `${region.name}: ${answer.each[index].rows} rows, expected ${region.rows}`);
			close(answer.each[index].sum, region.sum, `${region.name} sum`);
		});
	});

	await check("grouped summaries: GROUPBY's median and PIVOTBY's cells agree with other queries", async () => {
		const [regions, median] = [need("regions"), need("median")];
		const summary = { search: "", filters: [], limit: 25_000 };
		const grouped = await pivot({ ...summary, rows: [REGION], measures: [measure("median", SALES)] });
		const [medianKey] = keysOf(grouped.leaf, 1);
		assert(grouped.leaf.rows.length === regions.length, "one group for each region");
		const group = grouped.leaf.rows.find((record) => record[REGION] === median.region);
		if (median.approximate) assert(Math.abs(Number(group[medianKey]) / median.value - 1) < 0.02, `GROUPBY median ${group[medianKey]} should be near ${median.value}`);
		else close(group[medianKey], median.value, `GROUPBY median of ${median.region}`);
		const crossed = await pivot({ ...summary, rows: [REGION], columns: [STATUS], measures: [measure("sum", SALES)] });
		const [key] = keysOf(crossed.leaf, 1);
		for (const region of regions) {
			close(crossed.leaf.rows.filter((record) => record[REGION] === region.name).reduce((sum, record) => sum + Number(record[key]), 0), region.sum, `PIVOTBY cells of ${region.name}`);
			close(crossed.rowTotals.rows.find((record) => record[REGION] === region.name)?.[key], region.sum, `PIVOTBY total of ${region.name}`);
		}
		close(crossed.grandTotal.rows[0][key], regions.reduce((sum, region) => sum + region.sum, 0), "PIVOTBY grand total");
	});

	await check("a larger pivot of three values keeps its totals over every row", async () => {
		const measures = [measure("count"), measure("sum", SALES), measure("sum", TRANSACTIONS)];
		const large = await pivot({ rows: [RESTAURANT], columns: [`${DATE}@week`], measures, limit: 100_000 });
		const [countKey, salesKey] = keysOf(large.grandTotal, 3);
		assert(Number(large.grandTotal.rows[0][countKey]) === ROWS, `the grand total counts ${ROWS} rows`);
		close(large.grandTotal.rows[0][salesKey], need("regions").reduce((sum, region) => sum + region.sum, 0), "grand total of sales");
		for (const [name, part] of [["cells", large.leaf], ["restaurant totals", large.rowTotals], ["week totals", large.columnTotals]]) {
			assert(part.rows.length <= 100_000, `${name} stay within the limit: ${part.rows.length}`);
			if (!part.truncated) assert(part.rows.reduce((sum, record) => sum + Number(record[countKey]), 0) === ROWS, `the ${name} count every row once`);
		}
		if (table.restaurant) {
			const one = large.rowTotals.rows.find((record) => record[RESTAURANT] === table.restaurant.id);
			assert(Number(one?.[countKey]) === table.restaurant.rows, `${table.restaurant.id} has ${table.restaurant.rows} rows: ${one?.[countKey]}`);
		}
		console.log(`       ${large.leaf.rows.length} cells, ${large.rowTotals.rows.length} restaurants${large.leaf.truncated ? " (cut)" : ""}`);
	});

	await check("the data's first and last dates agree with the column's statistics", async () => {
		const dated = await pivot({ rows: [`${DATE}@month`], measures: [measure("count")], limit: 1, spansOnly: true });
		const span = dated.grandTotal?.spans?.find((item) => item.column === DATE);
		assert(span?.first && span.last, `a span of ${DATE}: ${JSON.stringify(dated).slice(0, 300)}`);
		const statistics = await call("POST", "/column-statistics", { source, column: DATE, search: "", filters: [] });
		const day = (value) => String(value).slice(0, 10);
		assert(day(statistics.minimum) === span.first && day(statistics.maximum) === span.last, `${span.first} to ${span.last}, but the column runs ${day(statistics.minimum)} to ${day(statistics.maximum)}`);
		console.log(`       ${span.first} to ${span.last}`);
	});

	// The scheduled report: one formula to a row of column A, then a list.
	const scheduled = async () => {
		if (known.schedule) return known.schedule;
		const listing = await call("GET", "/export-schedules");
		const folder = path.resolve(listing.folder || "");
		// Run now writes a file: only ever inside this script's own folder.
		assert(listing.folder && !path.relative(scheduleRoot, folder).startsWith("..") && !path.isAbsolute(path.relative(scheduleRoot, folder)), `scheduled files would be written to ${listing.folder}, outside this run's folder: not running any`);
		const [probe, regions, median, sortOrders] = ["probe", "regions", "median", "sortOrders"].map(need);
		const [first, second] = regions;
		const formulas = [
			`=SUMIFS(T!E:E,T!C:C,"${first.name}")`, `=SUMIFS(T!E:E,T!C:C,"${second.name}")`,
			`=XLOOKUP("${probe.id}",T!A:A,T!E:E)`, `=MATCH("${probe.id}",T!A:A,0)`, `=INDEX(T!E:E,MATCH("${probe.id}",T!A:A,0))`,
			`=MEDIAN(FILTER(T!E:E,T!C:C="${median.region}"))`, `=GETPIVOTDATA("Sales",P!A1,"Region","${first.name}")`,
		];
		const report = {
			sheet: "Summary",
			cells: [...formulas.map((formula, index) => ({ cell: `A${index + 1}`, formula })), { cell: `A${formulas.length + 1}`, formula: "=SORT(UNIQUE(T!G:G))" }],
			tables: [{ sheet: "T", source, columns, sort: ID, direction: "asc", sortOrders }],
			pivots: [{ sheet: "P", spec: { source, search: "", filters: [], rows: [REGION], columns: [], measures: [measure("sum", SALES)], limit: 500 }, fields: [{ dimension: REGION, names: ["Region"] }], values: [{ names: ["Sales"], measure: 0 }] }],
		};
		const made = await call("POST", "/export-schedules", { name: "live-check", every: "day", at: "03:00", export: { format: "csv", report } });
		known.schedule = { id: made.id, folder, count: formulas.length };
		return known.schedule;
	};
	const run = async () => {
		const { id, folder } = await scheduled();
		const before = (await call("GET", "/export-schedules")).schedules.find((item) => item.id === id);
		await call("POST", `/export-schedules/${id}/run`);
		for (let waited = 0; waited < 180_000; waited += 500) {
			await new Promise((resolve) => setTimeout(resolve, 500));
			const item = (await call("GET", "/export-schedules")).schedules.find((each) => each.id === id);
			if (item?.lastOutcome && item.lastRun !== before?.lastRun) {
				assert(item.lastOutcome === "Written", `the run ended "${item.lastOutcome}"`);
				return fs.readFileSync(path.join(folder, item.lastFile), "utf8").replace(/^\ufeff/, "").split(/\r?\n/).map((line) => line.split(",")[0].replace(/^"(.*)"$/, "$1"));
			}
		}
		throw new Error("the scheduled run did not end within three minutes");
	};

	await check("a scheduled report sheet, run now, works out lists, lookups, medians and pivot values from the warehouse", async () => {
		const lines = await run();
		const [first, second] = need("regions");
		const probe = need("probe");
		close(lines[0], first.sum, `SUMIFS of ${first.name}`);
		close(lines[1], second.sum, `SUMIFS of ${second.name}`);
		close(lines[2], probe.sales, "XLOOKUP");
		close(lines[3], probe.row, "MATCH");
		close(lines[4], probe.sales, "INDEX with MATCH");
		if (need("median").approximate) assert(Math.abs(Number(lines[5]) / need("median").value - 1) < 0.02, `MEDIAN(FILTER): ${lines[5]} should be near ${need("median").value}`);
		else close(lines[5], need("median").value, "MEDIAN(FILTER)");
		close(lines[6], first.sum, "the pivot's value");
		const list = lines.slice(known.schedule.count).filter(Boolean);
		const order = [...need("listed"), need("unlisted")];
		assert(JSON.stringify(list) === JSON.stringify(order), `the list is in the custom order ${order}: ${list}`);
	});

	await check("a column restricted for everyone leaves pages, pivots, totals, lookups and a scheduled sheet", async () => {
		const probe = need("probe");
		const rule = (restricted) => call("POST", "/table-rules", { source, column: SALES, restricted });
		await rule(true);
		try {
			await withSession(spec({ sort: ID, limit: 25 }), async (session) => {
				const page = await session.page(1);
				assert(page.restricted?.includes(SALES) && !page.columns.some((column) => column.key === SALES) && page.rows.every((record) => !(SALES in record)), `the page leaves ${SALES} out: ${JSON.stringify(page.restricted)}`);
				assert(await refused(session.totals({ columns: [SALES] })), "totals of the restricted column are refused");
				assert(await refused(session.lookup({ column: ID, value: probe.id, returns: [SALES] })), "a lookup of the restricted column is refused");
			});
			assert(await refused(pivot({ rows: [REGION], measures: [measure("sum", SALES)] })), "a pivot of the restricted column is refused");
			const counted = await pivot({ rows: [REGION], measures: [measure("count")] });
			const [key] = keysOf(counted.grandTotal, 1);
			assert(Number(counted.grandTotal.rows[0][key]) === ROWS, "a pivot that does not read the column still counts every row");
			if (known.schedule) {
				const lines = await run();
				for (const index of [0, 1, 2, 4, 5, 6]) assert(lines[index] === "restricted", `the scheduled sheet's A${index + 1} reads "${lines[index]}", not restricted`);
				close(lines[3], probe.row, "MATCH, which reads no restricted column");
			}
		} finally {
			await rule(false);
		}
		const after = await firstRow({ sort: ID });
		assert(SALES in after, "lifting the restriction brings the column back");
	});

	if (known.schedule) await call("DELETE", `/export-schedules/${known.schedule.id}`).catch(() => {});
}
