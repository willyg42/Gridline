// "Compare rows": which rows were added, removed or changed since the person
// last looked. They name the column or columns that identify a row, and
// Snowflake reads the table now and as it was then (time travel), matches rows
// on those columns and sends back counts and a few sample rows. It reads the
// whole table twice, so it runs only when asked, from the change notice.
import { api } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { openDocked } from "./docked-panels.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { activeConnectedTable } from "./workbook-access.js";
import { canCompare, diffSummary, diffWarning, rememberedKeys, rememberKeys } from "./row-diff-text.js";

const cell = (value) => (value === null || value === undefined ? "" : String(value));

function sampleTable(columns, rows, { marked = [], pairs = null } = {}) {
	const table = document.createElement("table");
	table.className = "row-diff-table";
	const head = table.createTHead().insertRow();
	for (const column of columns) {
		const th = document.createElement("th");
		th.textContent = column.label || column.key;
		head.appendChild(th);
	}
	const body = table.createTBody();
	rows.forEach((row, index) => {
		const tr = body.insertRow();
		columns.forEach((column, position) => {
			const td = tr.insertCell();
			td.textContent = cell(row[position]);
			if (marked[index]?.includes(column.key)) {
				td.className = "row-diff-changed";
				if (pairs) td.title = `Was: ${cell(pairs[index][position])}`;
			}
		});
	});
	return table;
}

function section(title, count, table) {
	const wrap = document.createElement("section");
	const heading = document.createElement("h3");
	heading.textContent = `${title} (${number.format(count)})`;
	wrap.appendChild(heading);
	if (count > table.tBodies[0].rows.length) {
		const note = document.createElement("p");
		note.textContent = `Showing the first ${number.format(table.tBodies[0].rows.length)}, in key order.`;
		wrap.appendChild(note);
	}
	wrap.appendChild(table);
	return wrap;
}

export function renderDiff(diff) {
	const out = elements.rowDiffResult;
	out.replaceChildren();
	out.hidden = false;
	const summary = document.createElement("p");
	summary.textContent = diffSummary(diff);
	out.appendChild(summary);
	const warning = diffWarning(diff);
	if (warning) {
		const note = document.createElement("p");
		note.className = "field-error";
		note.textContent = warning;
		out.appendChild(note);
	}
	if (diff.added) out.appendChild(section("Added", diff.added, sampleTable(diff.columns, diff.addedRows)));
	if (diff.removed) out.appendChild(section("Removed (as they were)", diff.removed, sampleTable(diff.columns, diff.removedRows)));
	if (diff.changed) {
		const rows = diff.changedRows.map((row) => row.now);
		out.appendChild(section("Changed (hover a highlighted cell to see what it was)", diff.changed, sampleTable(diff.columns, rows, { marked: diff.changedRows.map((row) => row.columns), pairs: diff.changedRows.map((row) => row.then) })));
	}
}

function sourceColumns() {
	const columns = state.page?.availableColumns?.length ? state.page.availableColumns : state.availableColumns;
	return (columns || []).filter((column) => !column.calculated);
}

function open(storage) {
	const table = activeConnectedTable();
	const dialog = elements.rowDiffDialog;
	if (!table || !dialog?.show) return;
	const remembered = rememberedKeys(storage, table.source);
	elements.rowDiffKeys.replaceChildren();
	for (const column of sourceColumns()) {
		const label = document.createElement("label");
		const box = document.createElement("input");
		box.type = "checkbox";
		box.value = column.key;
		box.checked = remembered.includes(column.key);
		label.append(box, ` ${column.label || column.key}`);
		elements.rowDiffKeys.appendChild(label);
	}
	elements.rowDiffResult.hidden = true;
	elements.rowDiffError.hidden = true;
	setUnavailable(elements.rowDiffRun, "");
	elements.rowDiffRun.textContent = "Compare";
	openDocked(dialog, "row-diff");
	elements.rowDiffKeys.querySelector("input")?.focus();
}

async function run(storage) {
	const table = activeConnectedTable();
	const since = elements.changeNotice?.dataset.since;
	const keys = [...elements.rowDiffKeys.querySelectorAll("input:checked")].map((box) => box.value);
	const problem = canCompare(keys);
	elements.rowDiffError.hidden = !problem;
	elements.rowDiffError.textContent = problem || "";
	if (problem || !table || !since) return;
	rememberKeys(storage, table.source, keys);
	setUnavailable(elements.rowDiffRun, "Comparing the rows in Snowflake…");
	elements.rowDiffRun.textContent = "Comparing…";
	elements.rowDiffResult.hidden = true;
	try {
		const diff = await api("/api/v1/row-diff", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ source: table.source, since, keys }),
			fallbackMessage: "The rows could not be compared",
		});
		renderDiff({ ...diff, since });
	} catch (error) {
		elements.rowDiffError.textContent = error.message;
		elements.rowDiffError.hidden = false;
	}
	setUnavailable(elements.rowDiffRun, "");
	elements.rowDiffRun.textContent = "Compare again";
}

export function registerRowDiffEvents(storage = globalThis.localStorage) {
	elements.changeNoticeRows?.addEventListener("click", () => open(storage));
	elements.rowDiffRun?.addEventListener("click", () => run(storage));
	elements.rowDiffClose?.addEventListener("click", () => elements.rowDiffDialog.close());
}
