// Large exports in the page: the choice between a direct download and a file
// prepared in Snowflake, and the File › Exports list. The jobs live on the
// server, so the list survives a reload; it is polled only while one is
// preparing. Wording and API calls are in large-export-client.js.
import { elements } from "./elements.js";
import { nextClose } from "./dialog-close.js";
import { setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { saveDownload } from "./download-file.js";
import { currentMatching, matchingFiltered } from "./row-count.js";
import { scopedFetch } from "./connection-scope.js";
import {
	anyPreparing, createLargeExportClient, describeLargeExport, downloadPath, exportRows, formatBytes, largeExportChoiceText, newlyReady, offerLargeExport, recordFileName, recordPath,
} from "./large-export-client.js";

const client = createLargeExportClient({ fetchImpl: (url, init) => scopedFetch(url, init) });
const formatNumber = (value) => number.format(value);
// Polling is quicker while the list is open.
const pollOpenMs = 3000;
const pollClosedMs = 10000;

let settings = { enabled: false };
let jobs = [];
let pollTimer = 0;

// chooseExport decides how to export all rows: "direct" streams the file now,
// "prepare" has Snowflake write it, and "cancel" does neither. It asks only
// when more rows are known to match than a direct download holds.
export function chooseExport(format, pivotShowing) {
	const rows = exportRows({ filtered: matchingFiltered(), matching: currentMatching(), tableRows: state.exactCount });
	if (!offerLargeExport({ settings, format, pivotShowing, rows })) return Promise.resolve("direct");
	const dialog = elements.largeExportChoiceDialog;
	elements.largeExportChoiceText.textContent = largeExportChoiceText({ rows, settings }, formatNumber);
	elements.largeExportChoiceDirect.textContent = `Download the first ${formatNumber(settings.streamLimit)}`;
	return new Promise((resolve) => {
		let answer = "cancel";
		const answers = [
			[elements.largeExportChoiceCancel, "cancel"], [elements.largeExportChoiceDirect, "direct"], [elements.largeExportChoicePrepare, "prepare"],
		];
		const listeners = answers.map(([button, value]) => {
			const listener = () => { answer = value; dialog.close(); };
			button.addEventListener("click", listener);
			return [button, listener];
		});
		nextClose(dialog).then(() => {
			for (const [button, listener] of listeners) button.removeEventListener("click", listener);
			resolve(answer);
		});
		dialog.showModal();
		elements.largeExportChoicePrepare.focus();
	});
}

// prepareExport starts a file in Snowflake for an export definition.
export async function prepareExport(definition) {
	try {
		const job = await client.start(definition);
		jobs = [job, ...jobs.filter((existing) => existing.id !== job.id)];
		actions.showToast(`Preparing ${job.fileName} in Snowflake. It appears in File › Exports when it is ready.`);
		elements.largeExportsButton.hidden = false;
		schedulePoll();
	} catch (error) {
		actions.showToast(error.message);
	}
}

async function refresh() {
	const before = jobs;
	jobs = await client.list();
	for (const job of newlyReady(before, jobs)) actions.showToast(`${job.fileName} is ready. Download it from File › Exports.`);
	if (elements.largeExportsDialog.open) renderList();
}

function schedulePoll() {
	clearTimeout(pollTimer);
	pollTimer = 0;
	if (!anyPreparing(jobs)) return;
	pollTimer = setTimeout(async () => {
		try {
			await refresh();
		} catch (error) {
			if (elements.largeExportsDialog.open) setStatus(error.message, true);
		}
		schedulePoll();
	}, elements.largeExportsDialog.open ? pollOpenMs : pollClosedMs);
}

function setStatus(text, error = false) {
	elements.largeExportsStatus.textContent = text;
	elements.largeExportsStatus.dataset.error = String(error);
}

async function showList() {
	elements.fileMenu.open = false;
	elements.largeExportsDialog.showModal();
	renderList();
	setStatus(jobs.length ? "" : "Loading your exports…");
	try {
		await refresh();
		setStatus("");
	} catch (error) {
		setStatus(error.message, true);
	}
	renderList();
	schedulePoll();
}

function renderList() {
	const list = elements.largeExportsList;
	list.replaceChildren(...jobs.map(exportItem));
	if (!jobs.length && elements.largeExportsStatus.dataset.error !== "true") {
		setStatus("No exports. Large exports you prepare in Snowflake are listed here for 24 hours.");
	}
}

function exportItem(job) {
	const item = document.createElement("li");
	item.className = "with-action";
	// Parts are numbered in their names, so name order is part order.
	if (Array.isArray(job.files)) job.files.sort((left, right) => left.name.localeCompare(right.name));
	const { detail, actions: available } = describeLargeExport(job, formatNumber);
	const info = document.createElement("div");
	info.className = "stacked large-export-info";
	const name = document.createElement("span");
	name.textContent = job.fileName;
	const line = document.createElement("span");
	line.className = "detail";
	line.textContent = detail;
	info.append(name, line);
	item.append(info);
	for (const action of available) {
		if (action === "download") {
			const count = job.files?.length || 0;
			// One button per file when the result was split across several.
			if (count > 1) job.files.forEach((file, index) => item.append(rowAction(`Part ${index + 1}`, `Download ${file.name} (${formatBytes(file.size)})`, () => download(job, index))));
			else item.append(rowAction("Download", `Download ${job.fileName}`, () => download(job)));
		}
		if (action === "record") item.append(rowAction("Record", `Save a note of where ${job.fileName} came from`, () => saveDownload(recordPath(job), recordFileName(job.fileName))));
		if (action === "delete") item.append(rowAction("Delete", `Delete ${job.fileName} from Snowflake`, () => remove(job)));
		if (action === "remove") item.append(rowAction("Remove", `Remove ${job.fileName} from the list`, () => remove(job)));
		if (action === "cancel") item.append(rowAction("Cancel", `Stop preparing ${job.fileName}`, () => remove(job)));
	}
	return item;
}

function rowAction(label, title, run) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "row-action";
	button.textContent = label;
	button.title = title;
	button.addEventListener("click", async () => {
		setUnavailable(button, "Working…");
		try {
			await run();
		} finally {
			setUnavailable(button, "");
		}
	});
	return button;
}

function download(job, index = 0) {
	const path = downloadPath(job, index);
	if (!path) return;
	// A single file keeps the name the person chose; parts keep their own.
	saveDownload(path, (job.files?.length || 0) > 1 ? job.files[index].name : job.fileName);
}

async function remove(job) {
	try {
		await client.remove(job.id);
		jobs = jobs.filter((existing) => existing.id !== job.id);
		renderList();
	} catch (error) {
		setStatus(error.message, true);
	}
}

export async function registerLargeExportEvents() {
	elements.largeExportsButton.addEventListener("click", showList);
	elements.largeExportsClose.addEventListener("click", () => elements.largeExportsDialog.close());
	settings = await client.settings();
	if (!settings.enabled) return;
	elements.largeExportsButton.hidden = false;
	// Pick up exports started before a reload, and tell when they finish.
	try {
		jobs = await client.list();
	} catch {
		jobs = [];
	}
	schedulePoll();
}
