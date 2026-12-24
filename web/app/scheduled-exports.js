// File › Scheduled exports: exports of a view or a pivot that Gridline writes
// to a folder on this computer at a time of day, while it runs. The server
// keeps the schedules and runs them; this dialog lists them and adds the view
// that is showing. Local runs only: the menu item stays hidden elsewhere.
import { scopedFetch } from "./connection-scope.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { currentExportDefinition, exportLabel } from "./export.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { pivotActive, pivotRequest } from "./pivot-panel.js";
import { exportValueColumns } from "./pivot-draft.js";
import { pivotFileNote, scheduleBody, scheduleDetail, scheduleFormProblem, sourceText } from "./scheduled-exports-model.js";

const path = "/api/v1/export-schedules";
let schedules = [];
let folder = "";
let poll = 0;

async function request(url, options = {}) {
	const response = await scopedFetch(url, options);
	const body = response.status === 204 || response.status === 202 ? {} : await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(body.error || "Scheduled exports are not available");
	return body;
}

function setStatus(text, error = false) {
	elements.scheduledExportsStatus.textContent = text;
	elements.scheduledExportsStatus.dataset.error = String(error);
}

async function refresh() {
	const body = await request(path);
	schedules = body.schedules || [];
	folder = body.folder || "";
	render();
}

function render() {
	elements.scheduledExportsList.replaceChildren(...schedules.map(scheduleItem));
	if (elements.scheduledExportsStatus.dataset.error !== "true") {
		setStatus(schedules.length
			? `Files are written to ${folder} while Gridline is running. A run missed while it was closed happens once when it next runs.`
			: "No scheduled exports yet. Schedule the view or pivot that is showing below.");
	}
}

function scheduleItem(schedule) {
	const item = document.createElement("li");
	item.className = "with-action";
	const info = document.createElement("div");
	info.className = "stacked large-export-info";
	const name = document.createElement("span");
	name.textContent = `${schedule.name} — ${sourceText(schedule)}`;
	const line = document.createElement("span");
	line.className = "detail";
	line.textContent = scheduleDetail(schedule, (value) => number.format(value));
	info.append(name, line);
	item.append(info, rowAction("Run now", `Write ${schedule.name} now`, () => runNow(schedule)), rowAction("Delete", `Delete the schedule ${schedule.name}; files already written stay`, () => remove(schedule)));
	return item;
}

function rowAction(label, title, run) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "row-action";
	button.textContent = label;
	button.title = title;
	button.addEventListener("click", async () => {
		button.disabled = true;
		try {
			await run();
		} catch (error) {
			setStatus(error.message, true);
		} finally {
			button.disabled = false;
		}
	});
	return button;
}

async function runNow(schedule) {
	await request(`${path}/${encodeURIComponent(schedule.id)}/run`, { method: "POST" });
	setStatus(`Writing ${schedule.name}…`);
	watchRun(schedule.id, schedule.checked);
}

// watchRun refreshes the list until the run it started has finished.
function watchRun(id, before) {
	clearTimeout(poll);
	let tries = 0;
	const check = async () => {
		tries += 1;
		try {
			await refresh();
		} catch {
			return;
		}
		const now = schedules.find((schedule) => schedule.id === id);
		if (now && now.checked !== before) {
			if (now.waiting) setStatus(`${now.name}: ${now.waiting}.`, true);
			else setStatus(`${now.name}: ${now.lastOutcome}${now.lastFile ? ` — ${now.lastFile}` : ""}`, !/^Written/.test(now.lastOutcome || ""));
			return;
		}
		if (tries < 120 && elements.scheduledExportsDialog.open) poll = setTimeout(check, 1000);
	};
	poll = setTimeout(check, 500);
}

async function remove(schedule) {
	clearTimeout(poll);
	await request(`${path}/${encodeURIComponent(schedule.id)}`, { method: "DELETE" });
	schedules = schedules.filter((existing) => existing.id !== schedule.id);
	render();
	setStatus(`Deleted the schedule ${schedule.name}. Files it wrote stay in the folder.`);
}

// pivotNote says where the pivot's file differs from the pivot on screen.
function pivotNote() {
	const { plain } = exportValueColumns(state.pivot.measures, pivotRequest().measures, state.availableColumns);
	return pivotFileNote({ wholePeriods: state.pivot.wholePeriods === true, plain, compared: (state.pivot.measures || []).some((measure) => measure.from) });
}

function syncForm() {
	elements.scheduleWeekdayField.hidden = elements.scheduleEvery.value !== "week";
	const pivotShowing = Boolean(state.pivotResult && pivotActive());
	const blank = !state.page || isBlankSheetSource(state.source);
	elements.scheduleHeading.textContent = pivotShowing ? "Schedule this pivot" : "Schedule this view";
	elements.scheduleWhat.textContent = blank
		? "Open a Snowflake table to schedule its export."
		: pivotShowing
			? `Every cell of this pivot, with its layout and filters, one line per row and column. Each run reads the table as it is then. ${pivotNote()}`.trim()
			: "Every row of this view, with its filters, search, sort and columns. Each run reads the table as it is then.";
	elements.scheduleAdd.disabled = blank;
}

async function add(event) {
	event.preventDefault();
	const form = { name: elements.scheduleName.value, every: elements.scheduleEvery.value, weekday: elements.scheduleWeekday.value, at: elements.scheduleAt.value };
	const problem = scheduleFormProblem(form);
	if (problem) {
		setStatus(problem, true);
		return;
	}
	const definition = currentExportDefinition(elements.scheduleFormat.value);
	if (!definition) return;
	elements.scheduleAdd.disabled = true;
	try {
		const saved = await request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(scheduleBody(form, definition)) });
		await refresh();
		setStatus(`Scheduled ${saved.name}. Files are written to ${folder} while Gridline is running.`);
	} catch (error) {
		setStatus(error.message, true);
	} finally {
		elements.scheduleAdd.disabled = false;
	}
}

async function open() {
	elements.scheduleName.value = exportLabel();
	setStatus("");
	syncForm();
	elements.scheduledExportsDialog.showModal();
	try {
		await refresh();
	} catch (error) {
		setStatus(error.message, true);
	}
}

async function openFolder() {
	try {
		await request(`${path}/open-folder`, { method: "POST" });
	} catch (error) {
		setStatus(error.message, true);
	}
}

export async function registerScheduledExportEvents() {
	if (!elements.scheduledExportsButton) return;
	elements.scheduledExportsButton.addEventListener("click", open);
	elements.scheduledExportsClose.addEventListener("click", () => elements.scheduledExportsDialog.close());
	elements.scheduledExportsDialog.addEventListener("close", () => clearTimeout(poll));
	elements.scheduleEvery.addEventListener("change", syncForm);
	elements.scheduleForm.addEventListener("submit", add);
	elements.scheduledExportsFolder.addEventListener("click", openFolder);
	// The item shows only where this computer writes the files: a local run.
	try {
		await request(path);
		elements.scheduledExportsButton.hidden = false;
	} catch {
		elements.scheduledExportsButton.hidden = true;
	}
}
