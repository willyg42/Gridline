// A frozen pack: every connected table of the workbook reads as it was at one time, so a
// month-end pack can be opened later and give the same numbers. There is no separate setting.
// The pack is the pins themselves: it is frozen when every table that has a source is pinned
// to the same time, and it stops being frozen the moment one table is changed. That keeps the
// saved workbook as it is and means a half-pinned workbook is never called frozen.

// readableTables lists the connected tables that read from a source, in every worksheet.
export function readableTables(worksheets) {
	return (worksheets || []).flatMap((sheet) => (sheet.objects || []).filter((object) => object.type === "connectedTable" && object.source));
}

// frozenAt is the time the whole workbook is pinned to, or "" when it is not frozen.
export function frozenAt(worksheets) {
	const tables = readableTables(worksheets);
	if (!tables.length) return "";
	const first = tables[0].asOf;
	if (!first || Number.isNaN(Date.parse(first))) return "";
	return tables.every((table) => table.asOf && Date.parse(table.asOf) === Date.parse(first)) ? new Date(first).toISOString() : "";
}

// pinTime is "now" for a pin: a moment just in the past, because Snowflake reads only a
// time that has already gone by.
export function pinTime(now = new Date()) {
	return new Date(now.getTime() - 2000).toISOString();
}

// pinAll pins every readable table to one time. Every table but the one being shown drops
// the pages it had read, so showing it again reads it as of the new time. It returns how
// many tables were pinned and how many had a different pin that was replaced.
export function pinAll(worksheets, iso, activeTableId) {
	let pinned = 0;
	let replaced = 0;
	for (const table of readableTables(worksheets)) {
		if (table.asOf && Date.parse(table.asOf) !== Date.parse(iso)) replaced += 1;
		table.asOf = iso;
		if (table.id !== activeTableId) table.runtime = null;
		pinned += 1;
	}
	return { pinned, replaced };
}

// unpinAll returns every readable table to live data, dropping stored pages the same way.
export function unpinAll(worksheets, activeTableId) {
	let unpinned = 0;
	for (const table of readableTables(worksheets)) {
		if (!table.asOf) continue;
		table.asOf = "";
		if (table.id !== activeTableId) table.runtime = null;
		unpinned += 1;
	}
	return unpinned;
}

// frozenText is what the bar says about a frozen workbook.
export function frozenText(iso, tableCount, locale) {
	const time = new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
	const tables = tableCount === 1 ? "the table reads" : `all ${tableCount} tables read`;
	return `Frozen pack: ${tables} as it was at ${time}.`;
}

// freezeMessage is the toast after freezing.
export function freezeMessage({ pinned, replaced }, iso, locale) {
	const time = new Date(iso).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
	const tables = pinned === 1 ? "the table" : `${pinned} tables`;
	const earlier = replaced ? ` An earlier pin on ${replaced === 1 ? "one table was" : `${replaced} tables were`} replaced.` : "";
	return `Pinned ${tables} to ${time}.${earlier}`;
}
