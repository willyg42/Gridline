// File › Scheduled exports: exports of a view or a pivot that Gridline writes
// to a folder on this computer at a time of day, while it runs. The server
// keeps the schedules and runs them; this dialog lists them and adds the view
// that is showing. A hosted server may run them too, and emails the files
// (schedule-hosting.js); where neither is so the menu item stays hidden.
import { setLiveText } from "./live-text.js";
import { scopedFetch } from "./connection-scope.js";
import { browserZone, hostedRecipientsProblem, hosting, managedMailText, noteHosting, noticeField, typedNotice, whereText, writtenStayText } from "./schedule-hosting.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { currentEdits, currentExportDefinition, exportChart, exportLabel, sheetNoteCount, withSheetLeftOut, withShownRules } from "./export.js";
import { notesNote } from "./edits-export.js";
import { derivedFromRestricted, partName, restrictedKeys, restrictedReached, schedulesUsing, withRestrictedNamed, filesHolding } from "./restricted-columns.js";
import { askedAboutRestricted, builtFromAcross, consequences, differencesSince, keptText, outText, takenOutLines, withChosen } from "./schedule-restricted.js";
import { plainColumnName } from "./pivot-restricted.js";
import { keepView, shownViewName } from "./saved-views.js";
import { exportedChart, exportedCharts } from "./charts.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { isReportSheet, reportDefinition, tableNow, tablesHidingSmallGroups } from "./report-schedule.js";
import { hideLimit } from "./sheet-totals.js";
import { persistHooks } from "./workbook-persistence.js";
import { reportFacts, reportRuleNotes } from "./report-schedule-model.js";
import { noteTableShown, tableRules } from "./table-rules.js";
import { pivotActive, pivotMeasureLabel, pivotRequest } from "./pivot-panel.js";
import { exportValueColumns, keptInFile, rankedInBrowser } from "./pivot-draft.js";
import { comparedSource, otherTableName } from "./pivot-blend.js";
import { dimensionLabel } from "./field-keys.js";
import { fileRulesNote } from "./conditional-format-model.js";
import { leavesOutPartials } from "./latest-periods.js";
import { groupOtherShown, otherShown } from "./pivot-other.js";
import { hideSmallGroups, restrictedNow } from "./pivot-grid.js";
import { smallGroupsOffer } from "./small-groups.js";
import { readableSubject, addedSheetName, automaticBase, cadenceText, runProblem, viewSizeNote, addressesProblem, addSheetProblem, ownerText, runLines, changedParts, columnsNote, hiddenBuiltLine, restrictedLines, typedNote, changedText, definitionFingerprint, emailProblem, emailToText, holdsShowing, nameTaken, packSheetName, packSheets, parseRecipients, pivotRestrictedNote, queryRestrictedNote, restrictedUses, resumeQuestion, pivotSheetName, recipientsProblem, savedText, suggestedScheduleName, uniqueSheetName, viewDifferences, scheduleBody, scheduleDetail, scheduleFormProblem, sourceText, timingBody, fixedDatesNote, ranText, endingQuestion, missingEnding, missingEndingText, queryIdText, scheduleFacts, shortPivotSubject, setUpEmailFirst, skipNote } from "./scheduled-exports-model.js";
import { lookedAtSchedules, registerScheduleNotice } from "./schedule-notice.js";
import { showEmailOffer } from "./email-offer.js";
import { loadMailServer, mailServer, openMailSettings, registerMailSettingsEvents } from "./mail-settings.js";
import { noteSchedule } from "./change-log.js";
import { keepFocus, whileBusy } from "./busy-button.js";
import { askedAboutAdding, askedAboutPaused, askedAboutPuttingBack, askedAboutReplacing, originView, registerScheduleViewEvents, scheduleViews, viewLine, viewShowing, withUnsaved } from "./schedule-views.js";
import { backText, emptied, heldText, isPaused, knownTakenOut, leftOutLines, leftOutParts, namedIn, putBack, sendingText, sentKeys, tookText, withoutKeys } from "./schedule-left-out.js";
import { loadSignInStart, registerSignInStart, showSignInStart, startOffer } from "./sign-in-start.js";
import { exportRows } from "./large-export-client.js";
import { currentMatching, matchingFiltered } from "./row-count.js";

const path = "/api/v1/export-schedules";
let schedules = [];
let folder = "";
let poll = 0;
// showing is the sheet that is showing, as a schedule names where it came
// from: its worksheet and the fingerprint of its view or pivot per file type.
let showing = null;
// viewsNow is how the saved views each schedule was made from stand, by its id.
let viewsNow = new Map();

async function request(url, options = {}) {
	const response = await scopedFetch(url, options);
	const body = response.status === 204 || response.status === 202 ? {} : await response.json().catch(() => ({}));
	if (!response.ok) throw Object.assign(new Error(body.error || "Scheduled exports are not available"), { pausedAlike: body.pausedAlike });
	return body;
}

// send saves a schedule, asking first when it would send what a reviewer
// paused to the same address. It resolves to null when the person says no.
async function send(url, method, body) {
	const seenPaused = [];
	for (;;) {
		try {
			return await request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(seenPaused.length ? { ...body, seenPaused } : body) });
		} catch (error) {
			const paused = (error.pausedAlike || []).filter(({ id }) => !seenPaused.includes(id));
			if (!paused.length) throw error;
			if (!(await askedAboutPaused(paused))) {
				setStatus("Nothing was changed: the schedule a reviewer paused stays paused.");
				return null;
			}
			seenPaused.push(...paused.map(({ id }) => id));
		}
	}
}

// setStatus says what happened, read out by a screen reader. An `idle` line
// (where files go) does not replace a run's news ("Writing…", "Written").
function setStatus(text, error = false, { idle = false } = {}) {
	setLiveText(elements.scheduledExportsStatus, text);
	elements.scheduledExportsStatus.dataset.error = String(error);
	elements.scheduledExportsStatus.dataset.idle = String(idle);
}

// folderName is the folder's own name ("Scheduled exports"), not its whole
// path, which is long to read out; the path is on Show folder's tooltip.
const folderName = (path) => String(path || "").split(/[\\/]/).filter(Boolean).pop() || "the exports folder";

// A schedule runs by the clock while its list is open: the list is read again
// this often, and drawn again when it has changed, so it never says "next" of
// a time gone by.
const listedEvery = 10_000;
let listed = "";
let listedTimer = 0;

function watchList() {
	clearTimeout(listedTimer);
	listedTimer = setTimeout(async () => {
		if (!elements.scheduledExportsDialog.open) return;
		const body = await request(path).catch(() => null);
		if (body && JSON.stringify(body.schedules || []) !== listed) await refresh().catch(() => {});
		if (elements.scheduledExportsDialog.open) watchList();
	}, listedEvery);
	// Waiting to read again keeps nothing else running.
	listedTimer?.unref?.();
}

async function refresh() {
	const body = await request(path);
	schedules = body.schedules || [];
	listed = JSON.stringify(schedules);
	folder = body.folder || "";
	noteHosting(body);
	if (elements.scheduledExportsFolder && folder) elements.scheduledExportsFolder.title = folder;
	// The list says what failed and why, so the notice above the sheet goes.
	if (elements.scheduledExportsDialog.open) lookedAtSchedules(schedules);
	showSignInStart(schedules);
	showing = await showingNow(schedules);
	viewsNow = new Map(await Promise.all(schedules.map(async (schedule) => [schedule.id, await scheduleViews(schedule).catch(() => [])])));
	render();
}

// showingNow fingerprints what the sheet shows, in each file type a schedule
// from this sheet uses, so a schedule can say it has changed since.
async function showingNow(list) {
	const origin = state.activeWorksheetId;
	const formats = new Set();
	for (const schedule of list) {
		if (schedule.origin === origin) formats.add(schedule.request?.format);
		if ((schedule.sheets || []).some((sheet) => sheet.origin === origin)) formats.add("xlsx");
	}
	const prints = new Map();
	const definitions = new Map();
	for (const format of formats) {
		if (!format) continue;
		const definition = await scheduleDefinition(format).catch(() => null);
		// A pivot with several charts sends the one that was selected then.
		const others = definition?.pivotOptions?.chart ? await Promise.all(exportedCharts().slice(1).map((chart) => currentExportDefinition(format, chart).catch(() => null))) : [];
		definitions.set(format, [definition, ...others]);
		prints.set(format, definition ? await definitionFingerprint(sendable(definition, format)) : "");
	}
	const definition = (format) => definitions.get(format)?.[0] || null;
	// A schedule an earlier version made has a fingerprint of its own, so what it sends is compared too.
	const sends = (request, format) => Boolean(request) && (definitions.get(format) || []).some((each) => each && viewDifferences({ ...request, format }, each, (key) => key)?.length === 0);
	return { origin, pivot: Boolean(state.pivotResult && pivotActive()), fingerprint: (format) => prints.get(format) || "", definition, sends };
}

// scheduleDefinition is what the sheet showing would be scheduled as: a blank
// sheet as a report of its cells and formulas, which throws to say why not.
async function scheduleDefinition(format) {
	return isReportSheet() ? reportDefinition(format) : currentExportDefinition(format);
}

// askedFor is askedAboutRestricted for a definition about to be sent. A report
// is never rewritten: the server says restricted in its cells.
async function askedFor(format, name, scheduled, saved = null) {
	const definition = saved ? saved.definition : await scheduleDefinition(format);
	return definition?.report ? { definition, out: [], kept: [], chosen: [] } : askedAboutRestricted(definition, name, scheduled);
}

// exportToSend is the definition as the request carries it.
const exportToSend = (definition, asked, scheduled = null) => (definition.report ? definition : withChosen(knownTakenOut(withSheetLeftOut(definition, currentEdits().length), ...(scheduled ? [scheduled] : [])), asked));

// sendable is a definition as the schedule is sent it: a sheet of a pack is
// always Excel.
function sendable(definition, format) {
	return { ...definition, format };
}

// originOf is what a schedule keeps of where it came from: its worksheet, and
// the saved view when it is of one.
async function originOf(definition, view = viewShowing(Boolean(definition.pivot))) {
	const fingerprint = await definitionFingerprint(definition);
	return fingerprint && state.activeWorksheetId ? { origin: state.activeWorksheetId, fingerprint, view: await originView(view) } : {};
}

// changedNotes are the lines (and Update buttons) of a schedule's parts
// whose sheet has changed since they were scheduled. A view that differs
// in nothing a run sends (a restriction already taken out of the schedule,
// or the server's way of keeping it) is no change; one that does says what.
function changedNotes(schedule) {
	const pivot = Boolean(state.pivotResult && pivotActive());
	const labelOf = (key) => dimensionLabel(state.availableColumns, key);
	const noted = (text, button, changed = true) => {
		const note = document.createElement("span");
		note.className = `detail ${changed ? "schedule-changed" : "schedule-view"}`;
		if (changed) note.setAttribute("role", "status");
		note.textContent = text;
		if (button) {
			button.classList.add("schedule-changed-update");
			note.append(" ", button);
		}
		return note;
	};
	const views = (viewsNow.get(schedule.id) || []).map((part) => {
		const { text, use, changed } = viewLine(part, schedule, pivot);
		const button = use === "saved" ? rowAction("Use the view as saved", `Send the view ${part.view.name} as it is saved now, from the next run of ${schedule.name}`, () => updatePart(schedule, part, part), schedule.name)
			: use === "columns" ? rowAction(part.unsaved.length === 1 ? "Add it to the view and send it" : "Add them to the view and send them", `Save the view ${part.view.name} with ${part.unsaved.map(labelOf).join(", ")}, and send it so from the next run of ${schedule.name}`, () => updatePart(schedule, part, withUnsaved(part)), schedule.name)
			: use && rowAction("Use this view", `Send the view on screen instead, from the next run of ${schedule.name}`, () => updatePart(schedule, part), schedule.name);
		return noted(text, button, changed);
	});
	return [...sentRuled(schedule).map((text) => noted(text, null, false)), ...views, ...changedParts(schedule, showing).flatMap((part) => {
		const scheduled = part.sheet === null ? schedule.request : schedule.sheets?.[part.sheet]?.request;
		const differences = differencesSince(scheduled, showing.definition?.(part.format), labelOf);
		if (differences && !differences.length) return [];
		// A chart changed to a kind only the screen draws was not removed.
		const named = (differences || []).map((text) => (text === "its chart was removed" && exportedChart() ? "its chart is now of a kind the file cannot have" : text));
		const what = schedule.request?.report ? "sheet" : pivot ? "pivot" : "view";
		const update = rowAction(`Use this ${what}`, `Send the ${what} as it is now from the next run of ${schedule.name}`, () => updatePart(schedule, part), schedule.name);
		// A column the sheet hides that the runs still send is said outright.
		const still = pivot || scheduled?.pivot || schedule.request?.report ? [] : (scheduled?.columns || []).filter((key) => state.columnLayout.hidden?.includes(key) && !state.columnLayout.restricted?.includes(key));
		const warning = still.length ? [noted(`⚠ Runs of ${schedule.name}${part.sheet === null ? "" : ` (its sheet ${part.name})`} still send ${still.map(labelOf).join(", ")}, hidden on this sheet.`, null)] : [];
		return [...warning, noted(changedText(part, schedule, pivot, named), update)];
	})];
}

// updatePart sends what is on screen instead of what a part of a schedule
// sends, or `saved` ({ definition, view }): the saved view it was made from, as
// it is now, or with `columnsAdded`, which the view then keeps too. What
// changes is asked about first.
async function updatePart(schedule, part, saved = null) {
	if (saved && !saved.definition) {
		setStatus("That view shows no column that can be sent, so the schedule is unchanged.", true);
		return;
	}
	const format = part.sheet === null ? schedule.request?.format : "xlsx";
	const scheduled = part.sheet === null ? schedule.request : schedule.sheets?.[part.sheet]?.request;
	const view = saved ? saved.view : viewShowing(Boolean(showing?.pivot));
	// What a restriction keeps out of it stays out, unless the person says otherwise.
	let asked;
	try {
		asked = await askedFor(format, partName({ ...part, schedule }), scheduled, saved);
	} catch (error) {
		setStatus(error.message, true);
		return;
	}
	if (!asked) return;
	const { definition } = asked;
	// A name nobody typed follows what is sent: the server changes no other. One
	// that says the same in the words used before is kept.
	const same = automaticBase(schedule.name, schedule.every) === suggestedBase({ former: true });
	const name = !saved && part.sheet === null && schedule.autoName && !same ? freeName(suggestedScheduleName(suggestedBase(), schedule.every), schedules.filter((other) => other.id !== schedule.id).map((other) => other.name)) : "";
	const changed = await askedAboutReplacing(partName({ ...part, schedule }), scheduled, definition, name === schedule.name ? "" : name);
	if (changed === null) return;
	const fingerprint = await definitionFingerprint(sendable(definition, format));
	try {
		const body = { ...(name ? { name } : {}), export: exportToSend(definition, asked, scheduled), fingerprint, view: await originView(view), ...(part.sheet === null ? {} : { sheet: part.sheet }) };
		const changedNow = await request(`${path}/${encodeURIComponent(schedule.id)}/request`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
		if (saved?.columnsAdded) keepView(view.id, view.definition);
		const what = saved ? `the view ${view.name} as saved then` : `the ${showing?.pivot ? "pivot" : "view"} on ${state.worksheetName} as it was then`;
		noteSchedule(`Changed ${part.sheet === null ? "" : `the sheet ${part.name} of `}the schedule ${changedNow.name} to send ${what}${keptText(asked)}${changed ? `: ${changed}` : ""}`, changedNow, state.source);
		await refresh();
		const where = part.sheet === null ? "" : `'s sheet ${part.name}`;
		setStatus(`${changedNow.name}${where} now sends ${saved ? `the view ${view.name} as it is saved now` : "this sheet as it is now"}, from its next run. ${changedNow.name === schedule.name ? "Its name, times and recipients are unchanged." : `It was named ${schedule.name}, which nobody had typed; its times and recipients are unchanged.`}${outText(asked)}`);
		// The list was drawn again: keep the keyboard on the same schedule.
		focusRowAction(changedNow.id, "Edit");
	} catch (error) {
		setStatus(error.message, true);
	}
}

// focusRowAction puts the keyboard on a schedule's button by what it does
// ("Email", "Edit"), or on Edit when the row has no such button: a key pressed
// once too often then opens a form, and sends nothing.
function focusRowAction(id, does) {
	const row = [...(elements.scheduledExportsList.children || [])].find((item) => item.dataset.scheduleId === id);
	const buttons = [...(row?.querySelectorAll?.(".row-action") || [])];
	const target = buttons.find((button) => does && button.dataset.does === does && !button.disabled) || buttons.find((button) => button.dataset.does === "Edit");
	target?.focus();
	return Boolean(target);
}

function render() {
	// A row asking to delete, or with its addresses being edited, stays as
	// it is, so deleting another schedule or the list refreshing does not
	// cancel it; the other rows are drawn afresh, in the list's order.
	const list = elements.scheduledExportsList;
	const busy = new Map([...(list.children || [])].filter((item) => item.dataset.asking).map((item) => [item.dataset.scheduleId, item]));
	// A row's button in use (Run now becomes Running…) keeps the keyboard
	// once its row is drawn afresh: the same button, by what it does. One no
	// longer there (Save, after the addresses were saved) gives way to the
	// button that opened it, never to Run now.
	const focused = document.activeElement?.closest?.(".row-action") && list.contains?.(document.activeElement) ? document.activeElement : null;
	const focusedRow = focused?.closest?.("[data-schedule-id]");
	// (A sheet taken out leaves its Remove: the next one's would take another.)
	const focusedDoes = focused?.dataset.does === "Remove" ? "" : focused?.dataset.does || "";
	const rows = schedules.map((schedule) => busy.get(schedule.id) || scheduleItem(schedule));
	if (!busy.size) {
		list.replaceChildren(...rows);
	} else {
		for (const child of [...list.children]) if (!rows.includes(child)) child.remove();
		rows.forEach((row, index) => {
			if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
		});
	}
	if (focusedRow && !focusedRow.isConnected) focusRowAction(focusedRow.dataset.scheduleId, focusedDoes);
	const status = elements.scheduledExportsStatus;
	if (status.dataset.error !== "true" && (!status.textContent || status.dataset.idle === "true")) {
		setStatus(schedules.length
			? whereText(folderName(folder))
			: "No scheduled exports yet.", false, { idle: true });
	}
}

// columnName names a column of a schedule's table: as the sheet does for the
// table showing, else by its key in plain words.
function columnName(key, source) {
	const known = source === state.source && state.availableColumns.find((column) => column.key === key);
	return known ? known.label || known.name || key : plainColumnName(key);
}

function scheduleItem(schedule) {
	const item = document.createElement("li");
	item.className = "with-action";
	item.dataset.scheduleId = schedule.id;
	// The schedule just saved stands out, so the form below starting afresh
	// is not taken for nothing having been saved.
	if (schedule.id === justSaved) {
		item.classList.add("schedule-saved");
		item.setAttribute("aria-current", "true");
	}
	const info = document.createElement("div");
	info.className = "stacked large-export-info";
	const name = document.createElement("span");
	name.textContent = `${schedule.name} — ${sourceText(schedule)}`;
	const line = document.createElement("span");
	line.className = "detail schedule-line";
	line.textContent = scheduleDetail(schedule, (value) => number.format(value), undefined, { running: running.has(schedule.id) });
	// For whoever looks the last run up; its Runs below has it in words.
	line.title = queryIdText(schedule.lastQueryId);
	info.append(name, line);
	const problem = running.has(schedule.id) ? "" : [runProblem(schedule), emailProblem(schedule)].filter(Boolean).join(" ");
	if (problem) {
		const warning = document.createElement("span");
		warning.className = "detail schedule-problem";
		warning.setAttribute("role", "status");
		warning.textContent = problem;
		info.append(warning);
	}
	const emails = emailToText(schedule);
	if (emails) {
		const to = document.createElement("span");
		to.className = "detail schedule-emails";
		to.textContent = emails;
		info.append(to);
	}
	for (const text of restrictedUses(schedule, columnName)) {
		const uses = document.createElement("span");
		uses.className = "detail schedule-problem schedule-uses-restricted";
		uses.textContent = text;
		info.append(uses);
	}
	for (const text of takenOutLines(schedule, columnName)) {
		const taken = document.createElement("span");
		taken.className = "detail schedule-taken-out";
		taken.textContent = text;
		info.append(taken);
	}
	info.append(...leftOutNotes(schedule), ...reportNotes(schedule), ...changedNotes(schedule));
	// Said, not only on the unavailable Add button's tooltip.
	if (schedule.request?.format === "xlsx" && state.page && holdsShowing(schedule, showing)) {
		const held = document.createElement("span");
		held.className = "detail schedule-held";
		held.textContent = `Already in this schedule: it sends this ${isReportSheet() ? "report" : state.pivotResult && pivotActive() ? "pivot" : "view"} as it is now.`;
		info.append(held);
	}
	const owner = ownerText(schedule);
	if (owner) {
		const made = document.createElement("span");
		made.className = "detail schedule-owner";
		made.textContent = owner;
		info.append(made);
	}
	const runs = runLines(schedule, (value) => number.format(value));
	const sheets = packSheets(schedule);
	if (sheets.length > 1) info.append(sheetList(schedule, sheets));
	let refused = null;
	const deleteButton = rowAction("Delete", `Delete the schedule ${schedule.name}. ${writtenStayText()}`, () => askRemove(schedule, item, line, actions, deleteButton), schedule.name);
	const runButton = rowAction(running.has(schedule.id) ? "Running…" : "Run now", `Write ${schedule.name} now`, async () => {
		if (running.has(schedule.id)) return;
		refused?.remove?.();
		try {
			await runNow(schedule);
		} catch (error) {
			// Said by the schedule it is about, not at the foot of the dialog.
			refused = document.createElement("span");
			refused.className = "detail schedule-problem schedule-refused";
			refused.setAttribute("role", "alert");
			refused.textContent = error.message;
			info.append(refused);
			refused.scrollIntoView?.({ block: "nearest" });
		}
	}, schedule.name);
	if (isPaused(schedule)) {
		runButton.disabled = true;
		runButton.title = "Paused: a restriction left nothing to send";
	}
	// While its run is under way the button says so and cannot start another.
	// It is marked unavailable, not disabled, so the keyboard stays on it.
	if (running.has(schedule.id)) {
		runButton.ariaDisabled = "true";
		runButton.setAttribute("aria-label", `Running now: ${schedule.name}`);
	}
	const actions = [runButton];
	if (!mailServer().unavailable) actions.push(rowAction("Email…", `Choose whom ${schedule.name} emails its file to`, () => editEmail(schedule, item, line, actions), schedule.name));
	actions.push(rowAction("Edit…", `Change the name, day and time of ${schedule.name}`, () => startEdit(schedule), schedule.name));
	// Away from Run now: a slip of the hand sends nothing and adds nothing.
	// A report sheet is sent on its own, without other sheets.
	if (schedule.request?.format === "xlsx" && !schedule.request.report && !isReportSheet()) actions.push(addSheetAction(schedule));
	actions.push(rowAction(schedule.paused ? "Resume" : "Pause", schedule.paused ? `Run ${schedule.name} at its times again` : `Stop ${schedule.name} until you resume it; nothing else about it changes`, () => (schedule.paused && schedule.pausedBy ? askResume(schedule, item, line, actions) : pause(schedule)), schedule.name));
	actions.push(deleteButton);
	item.append(info, ...actions);
	// Under the buttons, which a first run then leaves where they are. One run is
	// listed too: it has its columns and query ID, which the card does not.
	if (runs.length) item.append(runList(schedule, runs));
	return item;
}

// justSaved is the schedule the form last saved, marked in the list.
let justSaved = "";

// sheetList names a pack's sheets in order; each added sheet can be removed.
// runList is a schedule's earlier runs, folded away under "Runs (5)", so
// whoever looks after it sees each run, not only the last.
function runList(schedule, runs) {
	const box = document.createElement("details");
	box.className = "schedule-runs";
	const summary = document.createElement("summary");
	summary.textContent = `Runs (${runs.length})`;
	summary.setAttribute("aria-label", `Runs of ${schedule.name} (${runs.length})`);
	const list = document.createElement("ol");
	for (const text of runs) {
		const entry = document.createElement("li");
		entry.textContent = text;
		list.append(entry);
	}
	box.append(summary, list);
	return box;
}

function sheetList(schedule, sheets) {
	const list = document.createElement("ol");
	list.className = "schedule-sheets";
	list.setAttribute("aria-label", `Sheets of ${schedule.name}`);
	for (const sheet of sheets) {
		const entry = document.createElement("li");
		const label = document.createElement("span");
		label.textContent = `${sheet.name}${(sheet.index < 0 ? schedule : schedule.sheets[sheet.index]).leftOut?.whole ? " (left out)" : ""}`;
		entry.append(label);
		if (sheet.index >= 0) entry.append(rowAction("Remove", `Take the sheet ${sheet.name} out of ${schedule.name}`, () => removeSheet(schedule, sheet), `${sheet.name} from ${schedule.name}`));
		list.append(entry);
	}
	return list;
}

// addSheetAction adds the view or pivot showing to an Excel schedule as one
// more sheet, for a pack such as a pivot and the views behind it.
function addSheetAction(schedule) {
	const pivot = Boolean(state.pivotResult && pivotActive());
	const button = rowAction(pivot ? "Add this pivot" : "Add this view", `Add the ${pivot ? "pivot" : "view"} showing to ${schedule.name} as one more sheet`, () => addSheet(schedule), schedule.name);
	const already = holdsShowing(schedule, showing) ? `Already in this schedule: ${schedule.name} sends this ${pivot ? "pivot" : "view"} as it is now` : "";
	const problem = !state.page || isBlankSheetSource(state.source) ? "Open a Snowflake table to add it" : already || addSheetProblem(schedule);
	if (problem) {
		button.disabled = true;
		button.title = problem;
	}
	return button;
}

// sheetLabel names the sheet of what is showing: by its worksheet tab, or, on
// a tab not yet named, a pivot by its fields and a view as its file would be.
function sheetLabel() {
	const label = (keys) => (keys || []).map((key) => dimensionLabel(state.availableColumns, key));
	const fallback = state.pivotResult && pivotActive() ? pivotSheetName(label(state.pivot.rows), label(state.pivot.columns)) : exportLabel();
	return packSheetName(state.worksheetName, fallback);
}

async function addSheet(schedule) {
	const asked = await askedAboutRestricted(await currentExportDefinition("xlsx"), schedule.name);
	if (!asked) return;
	const { definition } = asked;
	const wanted = addedSheetName(sheetLabel(), viewShowing(Boolean(definition.pivot))?.name || "", schedule);
	const sheet = uniqueSheetName(wanted, schedule);
	const rows = definition.pivot || definition.unique ? null : exportRows({ filtered: matchingFiltered(), matching: currentMatching(), tableRows: state.exactCount });
	if (!(await askedAboutAdding(schedule, sheet, definition, rows))) return;
	const saved = await send(`${path}/${encodeURIComponent(schedule.id)}/sheets`, "POST", { sheet, export: withChosen(knownTakenOut(withSheetLeftOut(definition, currentEdits().length)), asked), ...(await originOf(sendable(definition, "xlsx"))) });
	if (!saved) return;
	noteSchedule(`Added the ${showing?.pivot ? "pivot" : "view"} on ${state.worksheetName} to the schedule ${saved.name}, as its sheet ${sheet}${keptText(asked)}`, saved, state.source);
	await refresh();
	// The same worksheet added twice is most often a slip: say so.
	const twice = sheet !== wanted ? ` It already had a sheet named ${wanted}, so this one is ${sheet}; remove one if it was added twice.` : "";
	setStatus(`Added ${sheet} to ${saved.name} as sheet ${packSheets(saved).length}. Each run writes every sheet into one Excel file.${twice}${outText(asked)}`);
}

async function removeSheet(schedule, sheet) {
	const saved = await request(`${path}/${encodeURIComponent(schedule.id)}/sheets/${sheet.index}`, { method: "DELETE" });
	noteSchedule(`Took the sheet ${sheet.name} out of the schedule ${saved.name}`, saved);
	await refresh();
	setStatus(`Took ${sheet.name} out of ${saved.name}. Files already written keep it.`);
}

// askRemove asks in the schedule's own row before deleting it: the row says
// what goes and what stays, with Keep (focused, as the safe choice) and then
// Delete schedule, so Tab from Keep reaches Delete, not the form below. Keep, or Escape, puts the row back as it was.
function askRemove(schedule, item, line, actions, deleteButton) {
	askInRow(schedule, item, line, actions, {
		asking: "delete",
		question: `Delete this schedule? ${writtenStayText()}`,
		back: deleteButton,
		keepLabel: `Keep: ${schedule.name}`,
		confirmed: ["Delete schedule", `Delete the schedule ${schedule.name}`, () => remove(schedule)],
		danger: true,
	});
}

// askResume asks before a schedule a reviewer paused runs again: its owner
// sees who paused it and why, and the log records that they ended the pause.
function askResume(schedule, item, line, actions) {
	// A refusal of an earlier run is answered by the question itself.
	setStatus("");
	askInRow(schedule, item, line, actions, {
		asking: "resume",
		question: resumeQuestion(schedule),
		back: actions.find((action) => action.textContent === "Resume"),
		keepText: "Keep paused",
		keepLabel: `Keep paused: ${schedule.name}`,
		confirmed: ["Resume anyway", `Resume ${schedule.name}, which ${schedule.pausedBy} paused`, () => {
			delete item.dataset.asking;
			return pause(schedule);
		}],
	});
}

// askInRow puts a question in a schedule's row, with the button that does it
// and one that leaves the schedule as it is, which has the focus.
function askInRow(schedule, item, line, actions, { asking, question, back, keepText = "Keep", keepLabel, confirmed, danger = false }) {
	const detail = line.textContent;
	line.textContent = question;
	item.dataset.asking = asking;
	const restore = () => {
		delete item.dataset.asking;
		line.textContent = detail;
		confirm.replaceWith(...actions);
		keep.remove();
		back?.focus();
	};
	const confirm = rowAction(...confirmed, schedule.name);
	if (danger) confirm.classList.add("danger");
	const keep = document.createElement("button");
	keep.type = "button";
	keep.className = "row-action";
	keep.textContent = keepText;
	keep.setAttribute("aria-label", keepLabel);
	keep.addEventListener("click", restore);
	// The question is read with the focused button, not only seen beside it.
	line.id ||= `schedule-question-${String(schedule.id).replace(/[^\w-]/g, "")}`;
	for (const button of [confirm, keep]) button.setAttribute("aria-describedby", line.id);
	for (const button of [confirm, keep]) {
		button.addEventListener("keydown", (event) => {
			if (event.key !== "Escape") return;
			// Escape cancels here, not the whole dialog.
			event.preventDefault();
			event.stopPropagation();
			restore();
		});
	}
	actions[0].before(keep, confirm);
	for (const action of actions) action.remove();
	keep.focus();
}

// editEmail changes whom a schedule emails, in its own row: the addresses,
// Save and Cancel (or Escape). Empty stops emailing.
function editEmail(schedule, item, line, actions) {
	const detail = line.textContent;
	// The "Emails …" line says what the field now holds, so it waits.
	const emails = item.querySelector(".schedule-emails");
	if (emails) emails.hidden = true;
	const input = document.createElement("input");
	input.type = "text";
	input.className = "schedule-email-edit";
	input.value = (schedule.emailTo || []).join(", ");
	input.placeholder = "name@company.com, another@company.com";
	input.setAttribute("aria-label", `People ${schedule.name} emails its file to`);
	const only = document.createElement("label");
	only.className = "check-field schedule-email-only";
	only.title = skipNote;
	const onlyBox = document.createElement("input");
	onlyBox.type = "checkbox";
	onlyBox.checked = Boolean(schedule.onlyWithRows);
	only.append(onlyBox, " Skip the email when there are no rows");
	const intro = document.createElement("input");
	intro.type = "text";
	intro.className = "schedule-email-edit schedule-intro-edit";
	intro.maxLength = 300;
	intro.value = schedule.intro || "";
	intro.placeholder = "Message (optional)";
	intro.setAttribute("aria-label", `Message each email from ${schedule.name} opens with`);
	checkAddresses(input, (problem) => {
		line.textContent = problem || detail;
		line.classList.toggle("schedule-problem", Boolean(problem));
	});
	item.dataset.asking = "email";
	const restore = () => {
		delete item.dataset.asking;
		if (emails) emails.hidden = false;
		line.textContent = detail;
		line.classList.remove("schedule-problem");
		input.remove();
		only.remove();
		intro.remove();
		save.replaceWith(...actions);
		cancel.remove();
		// Focus goes back to the Email… button the edit was opened from.
		actions.find((action) => action.dataset.does === "Email")?.focus();
	};
	const save = rowAction("Save", `Save whom ${schedule.name} emails`, async () => {
		const to = parseRecipients(input.value);
		const problem = recipientsProblem(to, mailServer().configured) || hostedRecipientsProblem(to, mailServer()) || endingQuestion(to, "choose Save");
		if (mailFirst(problem, save, "Save")) return;
		if (problem) {
			setStatus(problem, true);
			input.focus();
			return;
		}
		const saved = await send(`${path}/${encodeURIComponent(schedule.id)}/email`, "PUT", { to, onlyWithRows: onlyBox.checked, intro: intro.value.trim() });
		if (!saved) return;
		noteSchedule(`Changed the email settings of the schedule ${saved.name}`, saved);
		// Saved: the row is drawn afresh with its new addresses, and the
		// keyboard goes back to the Email… button the edit was opened from.
		delete item.dataset.asking;
		await refresh();
		focusRowAction(saved.id, "Email");
		setStatus(to.length ? `${saved.name} emails each file to ${to.join(", ")}${saved.onlyWithRows ? ", except when there are no rows" : ""}.` : `${saved.name} no longer emails its file.`);
	}, schedule.name);
	save.classList.add("primary-action");
	const cancel = document.createElement("button");
	cancel.type = "button";
	cancel.className = "row-action";
	cancel.textContent = "Cancel";
	cancel.setAttribute("aria-label", `Cancel: ${schedule.name}`);
	cancel.addEventListener("click", restore);
	const onFieldKey = (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			save.click();
		} else if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			restore();
		}
	};
	input.addEventListener("keydown", onFieldKey);
	intro.addEventListener("keydown", onFieldKey);
	// Escape on Save or Cancel ends the edit too, not the whole dialog.
	for (const button of [save, cancel, onlyBox]) {
		button.addEventListener("keydown", (event) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			restore();
		});
	}
	line.textContent = hosting().hosted ? "Email each file to:" : "Email each file to (empty to stop):";
	actions[0].before(save, cancel);
	for (const action of actions) action.remove();
	line.after(input, only, intro);
	input.focus();
}

// mailFirst takes the person to Email settings when `problem` is that email is
// not set up, and back to the button they pressed, with what they typed kept.
// It says whether it did. `next` names what to press then.
let afterMail = "";
function mailFirst(problem, button, next) {
	if (problem !== setUpEmailFirst || !elements.mailSettingsDialog || mailServer().managed) return false;
	afterMail = next;
	openMailSettings({
		why: "Set up your mail server and choose Save, and you come back to the schedule. What you typed there is kept.",
		back: (saved) => {
			button.focus();
			afterMail = "";
			if (!saved) setStatus(`Email is not set up yet, so nothing was saved. Set it up with Email settings, or clear the addresses, then choose ${next}.`, true);
		},
	});
	return true;
}

// owner, when given, is what the button acts on (the schedule's name), so
// with several schedules each button's name says which: "Run now: Monday pack".
function rowAction(label, title, run, owner = "") {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "row-action";
	button.textContent = label;
	button.title = title;
	// What it does, whatever its words are at the moment (Running… is Run now).
	button.dataset.does = label === "Running…" ? "Run now" : label.replace(/…$/, "");
	if (owner) button.setAttribute("aria-label", `${label}: ${owner}`);
	button.addEventListener("click", () => whileBusy(button, async () => {
		try {
			await run();
		} catch (error) {
			setStatus(error.message, true);
		}
	}));
	return button;
}

// running are the schedules whose Run now is still being written.
const running = new Set();

async function runNow(schedule) {
	await request(`${path}/${encodeURIComponent(schedule.id)}/run`, { method: "POST" });
	running.add(schedule.id);
	render();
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
		const finished = !now || now.checked !== before || tries >= 120 || !elements.scheduledExportsDialog.open;
		if (finished && running.delete(id)) render();
		if (now && now.checked !== before) {
			if (now.waiting) setStatus(`${now.name}: ${now.waiting}.`, true);
			else {
				const problem = emailProblem(now);
				const written = ranText(now);
				setStatus(problem ? `${written}. ${problem}.` : written, Boolean(problem) || !/^Written/.test(now.lastOutcome || ""));
			}
			return;
		}
		if (tries < 120 && elements.scheduledExportsDialog.open) poll = setTimeout(check, hosting().hosted ? 3000 : 1000);
	};
	poll = setTimeout(check, 500);
}

async function pause(schedule) {
	const paused = !schedule.paused;
	let saved;
	try {
		saved = await request(`${path}/${encodeURIComponent(schedule.id)}/paused`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused, ...(!paused && schedule.pausedBy ? { pausedBy: schedule.pausedBy } : {}) }) });
	} catch (error) {
		// A reviewer paused it since the list was read: the list says so now.
		await refresh().catch(() => {});
		throw error;
	}
	noteSchedule(`${paused ? "Paused" : "Resumed"} the schedule ${saved.name}`, saved);
	await refresh();
	setStatus(paused ? `${saved.name} is paused: it sends nothing until you resume it.` : `${saved.name} runs again: ${cadenceText(saved)}. A time that passed while it was paused is not made up for.`);
	focusRowAction(saved.id, paused ? "Resume" : "Pause");
}

async function remove(schedule) {
	clearTimeout(poll);
	const index = schedules.findIndex((existing) => existing.id === schedule.id);
	await request(`${path}/${encodeURIComponent(schedule.id)}`, { method: "DELETE" });
	noteSchedule(`Deleted the schedule ${schedule.name}`, schedule);
	schedules = schedules.filter((existing) => existing.id !== schedule.id);
	showSignInStart(schedules);
	// With none left the form is a first schedule's again, with its name.
	if (!schedules.length) {
		savedOne = false;
		elements.scheduleName.placeholder = "";
	}
	if (editing?.id === schedule.id) endEdit();
	else if (!schedules.length) {
		if (!elements.scheduleName.value) lastSuggested = elements.scheduleName.value = suggestedName();
		syncForm();
	}
	render();
	setStatus(`Deleted the schedule ${schedule.name}. ${writtenStayText()}`);
	// The keyboard goes to the schedule that took its place (or the one
	// before it), on its Edit… button, which sends nothing if Enter is pressed
	// again, or with none left to the new schedule's name, not the page.
	const near = schedules[index] || schedules[index - 1];
	if (!near || !focusRowAction(near.id, "Edit")) keepFocus(elements.scheduleName);
}

// pivotFacts is what scheduleFacts needs to know of the pivot showing: where
// its file differs from the pivot on screen, and its chart.
function pivotFacts() {
	// A compared table's values are in the file too when it matches every field;
	// one that matches only the outer row fields is on screen only.
	const result = state.pivotResult || {};
	const why = result.blendProblem || (result.blendMissing && `${otherTableName(result.blendedWith)} ${result.blendMissing.problem}`);
	const compared = why ? [] : (state.pivot.measures || []).filter((measure) => measure.from);
	// A text file of shares of each group's total is laid out as an Excel file is.
	const format = elements.scheduleFormat?.value;
	const asShown = ["csv", "tsv"].includes(format) && (state.pivot.measures || []).some((measure) => String(measure.showAs || "").startsWith("percentOfParent"));
	const laid = format === "xlsx" || asShown;
	const previousColumns = laid && (state.pivot.columns || []).length > 0;
	const previousRows = laid && (state.pivot.rows || []).length > 0;
	const { plain, positions, values } = exportValueColumns(state.pivot.measures, pivotRequest().measures, state.availableColumns, compared, { previousColumns, previousRows });
	const source = comparedSource(state.pivot);
	// A Top N or value filter on a value the file writes as its values cannot keep its rows there.
	const everyRow = rankedInBrowser(state.pivot) && !keptInFile(state.pivot, positions, values) ? "The file has every row: its Top N or value filter ranks a value the file writes as values."
		: rankedInBrowser(state.pivot) && !laid ? "The file has every row: its Top N or value filter ranks a value as it is shown, which only an Excel file applies." : "";
	const chart = exportedChart();
	return {
		pivot: true, asShown, chart, chartWritten: Boolean(exportChart(chart, positions)), plain, everyRow,
		other: otherShown(state.pivot) || groupOtherShown(state.pivot), wholePeriods: leavesOutPartials(state.pivot), latestPeriods: state.pivot.latestPeriods, hideBelow: state.pivot.hideBelow, hideOf: state.pivot.hideOf ? state.availableColumns.find((column) => column.key === state.pivot.hideOf)?.label || state.pivot.hideOf : "",
		leftOut: why && source ? `Values from ${otherTableName(source)} are not in the file: ${why}.` : "",
	};
}

// showRestricted puts what a file does with restricted columns on lines of
// their own, not amid the paragraph on what it exports.
function showRestricted(pivotShowing, blank) {
	const line = elements.scheduleRestricted;
	if (!line) return;
	const known = { restricted: restrictedKeys(state.columnLayout), derived: derivedFromRestricted(state.calculatedColumns, state.columnLayout) };
	const facts = blank || editing ? [] : pivotShowing
		? [pivotRestrictedNote(state.pivot, [...(state.availableColumns || []), ...(state.page?.columns || [])], known)].filter(Boolean)
		: [...restrictedLines(state.page.columns, state.availableColumns, 8, known), hiddenBuilt(known)].filter(Boolean);
	if (!blank && !editing) {
		const pivotConditions = pivotShowing ? [...(state.pivot.filters || []), ...(state.pivot.measures || []).filter((measure) => !measure.from).map((measure) => measure.when).filter(Boolean)] : [];
		const query = queryRestrictedNote({ ...state, ...(pivotShowing ? { sort: "", thenBy: [] } : {}), filters: [...(state.filters || []), ...pivotConditions] }, known, (key) => dimensionLabel(state.availableColumns, key));
		if (query) facts.push(query);
	}
	line.replaceChildren(...facts.map((text) => {
		const fact = document.createElement("span");
		fact.className = "schedule-fact";
		fact.textContent = text;
		return fact;
	}));
	line.hidden = !facts.length;
}

// hiddenBuilt is the line about columns in the file worked out from hidden
// ones; restricted ones are told of on their own.
function hiddenBuilt({ restricted }) {
	const hidden = (state.columnLayout.hidden || []).filter((key) => !restricted.has(key));
	const labelOf = (key) => dimensionLabel(state.availableColumns, key);
	return hiddenBuiltLine(state.page.columns, (column) => {
		const own = state.calculatedColumns.find((each) => each.key === column.key);
		return own ? restrictedReached(own.dependencies || [], state.calculatedColumns, { restricted: hidden }).map(labelOf) : [];
	});
}

// sentRuled says of the columns a schedule sends that are restricted for
// everyone that its runs leave them out.
function sentRuled(schedule) {
	const rules = tableRules();
	const requests = [schedule.request, ...(schedule.sheets || []).map((sheet) => sheet.request)].filter((request) => request && !request.pivot && request.source === rules.source);
	const sent = new Set(requests.flatMap((request) => request.columns || []));
	return (rules.restricted || []).filter((rule) => sent.has(rule.column)).map((rule) => `${rule.label} is restricted${rule.by ? ` by ${rule.by}` : " for everyone"}: runs leave it out.`);
}

// offerSmallGroups offers, before a pivot is emailed, to hide the figures of a
// few rows. It turns nothing on by itself.
function offerSmallGroups(pivotShowing) {
	const line = elements.scheduleSmallGroups;
	if (!line) return;
	const known = { restricted: restrictedKeys(state.columnLayout), derived: derivedFromRestricted(state.calculatedColumns, state.columnLayout) };
	const restricted = pivotShowing && (restrictedNow(state.pivot) || Boolean(pivotRestrictedNote(state.pivot, state.availableColumns || [], known)));
	const offer = pivotShowing ? smallGroupsOffer({ pivot: state.pivot, restricted, small: state.pivotResult?.smallGroups || 0 }) : "";
	elements.scheduleSmallGroupsText.textContent = offer && `${offer}.`;
	line.hidden = !offer;
}

// showFacts lists what the form's schedule sends, and folds the rest away.
function showFacts(facts, more = []) {
	const items = (texts) => texts.map((text) => {
		const item = document.createElement("li");
		item.textContent = text;
		return item;
	});
	elements.scheduleWhat.replaceChildren(...items(facts));
	elements.scheduleMoreList?.replaceChildren(...items(more));
	if (elements.scheduleMore) elements.scheduleMore.hidden = !more.length;
}

// editing is the schedule whose name, day and time the form is changing, or
// null while it makes a new one.
let editing = null;

// startEdit puts a schedule in the form, to change its name and when it
// runs. What it exports is not in the form: "Use this view" changes that.
export function startEdit(schedule) {
	editing = schedule;
	resetForm();
	elements.scheduleName.value = schedule.name;
	elements.scheduleEvery.value = schedule.every;
	if (schedule.every === "week") elements.scheduleWeekday.value = String(schedule.weekday);
	if (schedule.every === "month") elements.scheduleMonthDay.value = String(schedule.monthDay);
	elements.scheduleAt.value = schedule.at;
	// A name the form suggested follows how often it runs; one given stays.
	lastSuggested = automaticBase(schedule.name, schedule.every) ? schedule.name : "";
	syncForm();
	syncEmail();
	elements.scheduleForm.scrollIntoView?.({ block: "nearest" });
	elements.scheduleName.focus?.();
	elements.scheduleName.select?.();
}

// endEdit gives the form back to a new schedule, and the keyboard to the
// row the edit was opened from.
function endEdit(id = editing?.id) {
	editing = null;
	resetForm();
	elements.scheduleName.value = savedOne ? "" : freeName(suggestedName(), schedules.map((schedule) => schedule.name));
	lastSuggested = elements.scheduleName.value;
	syncForm();
	syncEmail();
	const row = [...(elements.scheduledExportsList.children || [])].find((item) => item.dataset.scheduleId === id);
	row?.scrollIntoView?.({ block: "nearest" });
	focusRowAction(id, "Edit");
}

async function saveEdit(form) {
	const { id } = editing;
	await whileBusy(elements.scheduleAdd, async () => {
		try {
			const saved = await request(`${path}/${encodeURIComponent(id)}/timing`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...timingBody(form), ...typedNotice(), ...(editing.autoName && form.name === lastSuggested ? { autoName: true } : {}) }) });
			justSaved = saved.id;
			noteSchedule(`Changed the schedule ${saved.name}: ${cadenceText(saved)}`, saved);
			await refresh();
			setStatus(`Saved ${saved.name}: ${cadenceText(saved)}. What it exports and whom it emails are unchanged.`);
			endEdit(id);
		} catch (error) {
			setStatus(error.message, true);
		}
	});
}

function syncForm() {
	// Saved, there is nothing left to do: another schedule is a step of its own.
	const folded = savedOne && !another && !editing;
	elements.scheduleForm.hidden = folded;
	offerSmallGroups(Boolean(state.pivotResult && pivotActive()));
	elements.scheduleAdd.hidden = folded;
	if (elements.scheduleAnother) {
		elements.scheduleAnother.hidden = !folded;
		elements.scheduleAnother.textContent = `Schedule another ${isReportSheet() ? "report" : state.pivotResult && pivotActive() ? "pivot" : "view"}…`;
	}
	elements.scheduleWeekdayField.hidden = elements.scheduleEvery.value !== "week";
	elements.scheduleMonthDayField.hidden = elements.scheduleEvery.value !== "month";
	const format = elements.scheduleFormat.parentElement;
	if (format) format.hidden = Boolean(editing);
	if (elements.scheduleCancelEdit) elements.scheduleCancelEdit.hidden = !editing;
	elements.scheduleAdd.textContent = editing ? "Save changes" : "Schedule";
	if (editing) {
		elements.scheduleHeading.textContent = `Edit ${editing.name}`;
		showFacts(["Change its name and when it runs. What it exports, its file type and whom it emails stay as they are."]);
		showRestricted(false, true);
		elements.scheduleAdd.disabled = false;
		return;
	}
	const pivotShowing = Boolean(state.pivotResult && pivotActive());
	const report = isReportSheet();
	const blank = !state.page || isBlankSheetSource(state.source);
	elements.scheduleHeading.textContent = `Schedule ${savedOne ? "another" : "this"} ${report ? "report" : pivotShowing ? "pivot" : "view"}`;
	showRestricted(pivotShowing, blank);
	// A report sheet is sent as Excel or CSV only.
	for (const option of elements.scheduleFormat.options || []) option.disabled = report && !["xlsx", "csv"].includes(option.value);
	// What keeps this sheet from being scheduled, said where its facts are.
	let refused = "";
	if (report) {
		if (!["xlsx", "csv"].includes(elements.scheduleFormat.value)) elements.scheduleFormat.value = "xlsx";
		try {
			const { report: definition } = reportDefinition(elements.scheduleFormat.value);
			refused = checkReport(definition);
			showFacts(refused ? [refused] : reportFacts({ format: elements.scheduleFormat.value, sheets: [...definition.tables, ...(definition.pivots || [])].map((each) => each.sheet), pivots: Boolean(definition.pivots), restricted: [...definition.tables, ...(definition.pivots || [])].some((each) => each.restricted) }));
		} catch (error) {
			refused = error.message;
			showFacts([refused]);
		}
	} else if (blank) showFacts(["Open a Snowflake table to schedule its export."]);
	else {
		const format = elements.scheduleFormat.value;
		// A view of millions of rows makes a file no one can open: said before it is scheduled.
		const filtered = matchingFiltered();
		const known = pivotShowing ? 0 : exportRows({ filtered, matching: currentMatching(), tableRows: state.exactCount });
		const estimate = known === null && !filtered ? Number(state.page?.approximateRows) || 0 : 0;
		const { facts, more } = scheduleFacts({
			format, emails: !mailServer().unavailable,
			...(pivotShowing ? pivotFacts() : { columns: columnsNote(state.page.columns, state.availableColumns, 8, { restricted: restrictedKeys(state.columnLayout) }) }),
			size: viewSizeNote(known ?? estimate, { estimated: known === null, formatNumber: (value) => number.format(value) }),
			// A run reads Snowflake, so values typed on this sheet are not in its file.
			typed: typedNote(currentEdits().length),
			notes: notesNote(sheetNoteCount()),
			colours: fileRulesNote(withShownRules(pivotShowing ? { pivot: pivotRequest(), format } : { columns: [] }).conditionalFormats, format),
		});
		showFacts(facts, more);
	}
	const pivotDates = pivotShowing ? [...(state.pivot?.filters || []), ...(state.pivot?.measures || []).map((measure) => measure.when).filter(Boolean)] : [];
	const fixed = blank ? "" : fixedDatesNote([...(state.filters || []), ...pivotDates], state.availableColumns, pivotShowing && [...(state.pivot?.rows || []), ...(state.pivot?.columns || [])].some((key) => /@(week|month|quarter|year)$/.test(key)));
	if (elements.scheduleFixedDates) {
		// Its first words are the warning; the rest says which dates and what to do.
		const [warning, ...rest] = fixed.split(": ");
		const strong = document.createElement("strong");
		strong.textContent = `⚠ ${warning}`;
		elements.scheduleFixedDates.replaceChildren(...(fixed ? [strong, `: ${rest.join(": ")}`] : []));
		elements.scheduleFixedDates.hidden = !fixed;
	}
	elements.scheduleAdd.disabled = report ? Boolean(refused) : blank;
}

// reportChecked is the last report sheet asked about, and why the server
// would refuse it ("" for none, or not answered yet).
let reportChecked = { key: "", refused: "" };

// checkReport is what the server would refuse this report sheet for, asked as
// the form opens so it is not first heard on Schedule. When the answer comes
// and it is a refusal, the form is filled again.
function checkReport(report) {
	const key = JSON.stringify(report);
	if (reportChecked.key === key) return reportChecked.refused;
	const asked = { key, refused: "" };
	reportChecked = asked;
	request("/api/v1/report-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ report }) }).then((answer) => {
		asked.refused = answer.refused || "";
		if (asked.refused && reportChecked === asked && !editing) syncForm();
	}, () => {
		// Not answered: asked again next time, and Schedule still checks.
		if (reportChecked === asked) reportChecked = { key: "", refused: "" };
	});
	return "";
}

// formReached says whether the list above the form has been scrolled past, or
// leaves room for it. Schedule is always in view, so when the form is still
// below it first shows what it would schedule.
function formReached() {
	const box = elements.scheduledExportsBody?.getBoundingClientRect?.();
	const field = elements.scheduleName.getBoundingClientRect?.();
	return !box?.height || !field?.height || field.bottom <= box.bottom;
}

async function add(event) {
	event.preventDefault();
	const form = { name: elements.scheduleName.value, every: elements.scheduleEvery.value, weekday: elements.scheduleWeekday.value, monthDay: elements.scheduleMonthDay.value, at: elements.scheduleAt.value, emailTo: parseRecipients(elements.scheduleEmailTo?.value), onlyWithRows: Boolean(elements.scheduleOnlyWithRows?.checked), intro: elements.scheduleIntro?.value || "" };
	const others = editing ? schedules.filter((schedule) => schedule.id !== editing.id) : schedules;
	const problem = scheduleFormProblem(form) || (editing ? "" : recipientsProblem(form.emailTo, mailServer().configured) || hostedRecipientsProblem(form.emailTo, mailServer())) || nameTaken(form.name, others)
		|| (editing ? "" : endingQuestion(form.emailTo, "choose Schedule"));
	if (mailFirst(problem, elements.scheduleAdd, "Schedule")) return;
	if (problem) {
		setStatus(problem, true);
		// The field to put right, brought into view.
		const field = scheduleFormProblem(form) === problem ? (form.name.trim() ? elements.scheduleAt : elements.scheduleName)
			: nameTaken(form.name, others) === problem ? elements.scheduleName : elements.scheduleEmailTo;
		field?.scrollIntoView?.({ block: "nearest" });
		field?.focus?.({ preventScroll: true });
		return;
	}
	if (editing) return saveEdit(form);
	let asked;
	try {
		asked = await askedFor(elements.scheduleFormat.value, form.name.trim(), null);
	} catch (error) {
		setStatus(error.message, true);
		return;
	}
	if (!asked) return;
	const { definition } = asked;
	await whileBusy(elements.scheduleAdd, async () => {
	try {
		// The file's record says what stays in the workbook. Kept out of the
		// origin, so a note added later does not mark the schedule changed.
		const origin = await originOf(definition);
		const saved = await send(path, "POST", { ...scheduleBody(form, exportToSend(definition, asked), addedSheetName(sheetLabel(), viewShowing(Boolean(definition.pivot))?.name || "")), ...(lastSuggested && form.name === lastSuggested ? { autoName: true } : {}), ...origin, ...(hosting().hosted ? { zone: browserZone() } : {}), ...typedNotice() });
		if (!saved) return;
		justSaved = saved.id;
		noteSchedule(`Created the schedule ${saved.name}: ${cadenceText(saved)}${keptText(asked)}`, saved);
		await refresh();
		setStatus(`${savedText(saved, folderName(folder))}${outText(asked)}${startOffer(schedules)}`);
		// The saved schedule is shown where the list is; the status is always in view.
		const row = [...elements.scheduledExportsList.children].find((item) => item.dataset.scheduleId === saved.id);
		row?.scrollIntoView?.({ block: "nearest" });
		// The form starts afresh for another schedule, its name left for
		// the person to give: a ready-made "… (2)" invites the same
		// schedule twice. The one just saved stays marked in the list.
		resetForm();
		elements.scheduleName.value = "";
		elements.scheduleName.placeholder = "Name another schedule";
		lastSuggested = "";
		savedOne = true;
		another = false;
		syncForm();
		// The form and its button fold away: the keyboard goes to the row saved.
		focusRowAction(saved.id, "Edit");
	} catch (error) {
		setStatus(error.message, true);
	}
	});
}

// checkAddresses marks typed addresses that are not addresses as soon as
// the field is left, then keeps the mark current while they are corrected;
// show(problem) puts the message where it is read beside that field.
function checkAddresses(input, show) {
	let checked = false;
	const check = () => {
		const list = parseRecipients(input.value);
		const problem = addressesProblem(list);
		input.setAttribute("aria-invalid", problem ? "true" : "false");
		const cut = problem ? "" : list.find(missingEnding);
		show(cut ? missingEndingText(cut) : problem);
	};
	input.addEventListener("blur", () => {
		checked = true;
		check();
	});
	input.addEventListener("input", () => {
		if (checked) check();
	});
}

// syncEmail says how a schedule's file would be emailed, and hides the
// field where email is not offered.
function syncEmail() {
	noticeField(editing, schedules);
	const server = mailServer();
	const offered = !server.unavailable && !editing;
	for (const element of [elements.scheduleEmailTo?.parentElement, elements.scheduleOnlyWithRows?.parentElement, elements.scheduleIntro?.parentElement, elements.scheduleEmailHint, elements.mailSettingsButton]) {
		if (element) element.hidden = !offered;
	}
	// A report sends its figures whatever they are: there are no rows to lack.
	const onlyWithRows = elements.scheduleOnlyWithRows?.parentElement;
	if (onlyWithRows && isReportSheet()) onlyWithRows.hidden = true;
	if (server.managed && elements.mailSettingsButton) elements.mailSettingsButton.hidden = true;
	if (elements.scheduleNeeds) elements.scheduleNeeds.hidden = !hosting().hosted || Boolean(server.configured) || Boolean(editing);
	if (!offered || !elements.scheduleEmailHint) return;
	elements.scheduleEmailHint.classList.remove("schedule-problem");
	elements.scheduleEmailHint.textContent = server.managed ? managedMailText(server) : server.configured
		? `Each run's file is emailed, attached, through ${server.host} from ${server.from}.`
		: "To email it, set up your email once in Email settings: your address and an app password, or for a company mail server ask IT for its name and port.";
}

// savedOne says the form saved a schedule since the dialog opened: it then
// offers to schedule another, from a blank name.
let savedOne = false;

// another says the person asked for the form again after that.
let another = false;

function scheduleAnother() {
	another = true;
	syncForm();
	elements.scheduleForm.scrollIntoView?.({ block: "nearest" });
	elements.scheduleName.focus?.();
}

// resetForm puts the form's choices back to how a new schedule starts.
function resetForm() {
	elements.scheduleForm.reset?.();
	// A pivot is sent as Excel by default: laid out as it is shown, with its
	// chart beside it, which no other file type keeps.
	if ((state.pivotResult && pivotActive()) || isReportSheet()) elements.scheduleFormat.value = "xlsx";
	noticeField(editing, schedules);
}

// opener is what had the keyboard when the dialog opened, for it to go back to.
let opener = null;

// freeName is base, or "base (2)", "base (3)"… when a schedule has the name,
// so a second schedule of the same sheet is not made under the same name.
export function freeName(base, names) {
	const taken = new Set(names.map((name) => String(name).toLowerCase()));
	if (!taken.has(base.toLowerCase())) return base;
	for (let number = 2; ; number += 1) {
		const candidate = `${base} (${number})`;
		if (!taken.has(candidate.toLowerCase())) return candidate;
	}
}

// zoneText names this computer's time zone, where schedules run: "(PST)".
export function zoneText(date = new Date(), locale = undefined) {
	try {
		const zone = new Intl.DateTimeFormat(locale, { timeZoneName: "short" }).formatToParts(date).find((part) => part.type === "timeZoneName")?.value;
		return zone ? `(${zone})` : "";
	} catch {
		return "";
	}
}

// suggestedName is a new schedule's name: the tab's own name, or for a tab
// still named as it was made ("Pivot (2)", "Worksheet 3") a pivot's values and
// fields ("Net sales by region, monthly"), or the saved view showing,
// and how often it runs: "Worksheet 1 - Daily".
const suggestedName = () => suggestedScheduleName(suggestedBase(), elements.scheduleEvery?.value);

// `former` words a pivot's as schedules were named before, to know one by it.
function suggestedBase({ former = false } = {}) {
	const tab = String(state.worksheetName || "").trim();
	const generic = /^(?:Pivot|Worksheet)(?: \(?\d+\)?)?$/i.test(tab);
	let base = tab || exportLabel();
	if (generic && state.pivotResult && pivotActive()) {
		const label = (keys) => (keys || []).map((key) => dimensionLabel(state.availableColumns, key));
		// The values themselves name it, not how else they are shown (% change).
		const measures = state.pivot.measures || [];
		const plain = measures.filter((measure) => (measure.showAs || "normal") === "normal");
		const values = (plain.length ? plain : measures).map((measure) => (measure.function === "sum" && !measure.name && state.availableColumns.find((column) => column.key === measure.column)?.label) || pivotMeasureLabel(measure));
		base = former ? shortPivotSubject(values, label(state.pivot.rows), label(state.pivot.columns), 60)
			: readableSubject(values, [...(state.pivot.rows || []), ...(state.pivot.columns || [])], (key) => dimensionLabel(state.availableColumns, key), 60);
	}
	else if (generic) base = shownViewName() || base;
	return base;
}

// lastSuggested is the name the form last suggested: while the name is
// still that one, choosing how often it runs names it afresh.
let lastSuggested = "";

function renameForCadence() {
	// After a save the name is left for the person to give.
	if (elements.scheduleName.value !== lastSuggested || ((editing || savedOne) && !lastSuggested)) return;
	const name = editing ? suggestedScheduleName(automaticBase(editing.name, editing.every), elements.scheduleEvery.value) : suggestedName();
	elements.scheduleName.value = freeName(name, schedules.filter((schedule) => schedule.id !== editing?.id).map((schedule) => schedule.name));
	lastSuggested = elements.scheduleName.value;
}

// openScheduledExports opens the dialog (from a toast elsewhere). emailPivot
// opens it at its form, for the pivot shown (Email… beside a pivot or chart).
export function openScheduledExports() {
	return open();
}

export const emailPivot = () => open({ atForm: true });

async function open({ atForm = false } = {}) {
	const active = document.activeElement;
	// From the File menu, which closes as it opens this, back to File itself.
	opener = active?.closest?.("details")?.querySelector("summary") || (active !== document.body ? active : null);
	// Each time it opens the form starts afresh, its name included, so a second
	// schedule is not made from the last one's choices by accident.
	editing = null;
	resetForm();
	savedOne = false;
	another = false;
	elements.scheduleName.placeholder = "";
	elements.scheduleName.value = suggestedName();
	lastSuggested = elements.scheduleName.value;
	justSaved = "";
	// A run left watching when the dialog closed is shown by its outcome now.
	running.clear();
	// A question left open (Delete this schedule?) is asked afresh, not waiting
	// for a stray Enter.
	for (const item of elements.scheduledExportsList.children || []) if (["delete", "resume"].includes(item.dataset.asking)) delete item.dataset.asking;
	if (elements.scheduleAtZone) {
		elements.scheduleAtZone.textContent = zoneText();
		elements.scheduleAtZone.title = hosting().hosted ? "Your time zone, as this browser has it" : "This computer's time: schedules run while Gridline runs here";
	}
	setStatus("");
	syncForm();
	await loadMailServer();
	syncEmail();
	elements.scheduledExportsDialog.showModal();
	watchList();
	const suggested = elements.scheduleName.value;
	try {
		if (!hosting().hosted) await loadSignInStart();
		await noteTableShown({ again: true });
		await noteRestrictions();
		toldHiding.clear();
		await noteSmallGroups();
		await refresh();
		// Unless it was already changed, the name is one no schedule has.
		if (elements.scheduleName.value === suggested) {
			elements.scheduleName.value = freeName(suggested, schedules.map((schedule) => schedule.name));
			lastSuggested = elements.scheduleName.value;
		}
		if (atForm) showForm();
		else showListFirst();
	} catch (error) {
		setStatus(error.message, true);
	}
}

// showForm brings the form into view under the schedules there are, with the
// keyboard in it: what was asked for is a new one.
function showForm() {
	elements.scheduleHeading.scrollIntoView?.({ block: "start" });
	elements.scheduleName.focus({ preventScroll: formReached() });
}

// showListFirst opens the dialog at its top, the schedules there are. When
// they leave no room for the form, the keyboard goes to the first one's Edit
// rather than to a field out of view.
function showListFirst() {
	const body = elements.scheduledExportsBody;
	if (!body) return;
	body.scrollTop = 0;
	if (schedules.length && document.activeElement === elements.scheduleName && !formReached()) focusRowAction(schedules[0].id, "Edit");
}

// schedulesUsingColumns are the parts of saved schedules over `source` that
// use one of `keys`, and how: saved schedules keep the export as it was when
// scheduled. Empty when the list cannot be read.
export async function schedulesUsingColumns(source, keys) {
	try {
		return schedulesUsing((await request(path)).schedules || [], source, keys);
	} catch {
		return [];
	}
}

// earlierFiles counts the files each schedule already wrote with a column of
// `source` in them, from its kept runs: [{ name, files }]. `keys` are the
// column's and those of columns built from it, and `labels` their names.
export async function earlierFiles(source, keys, labels) {
	try {
		return filesHolding((await request(path)).schedules || [], source, keys, labels);
	} catch {
		return [];
	}
}

// tellRestrictions tells the schedules that read `source` which of its
// columns are restricted, or no longer are: their cards, files and emails then
// say what they still send of them, and keep a filter's value to themselves.
export async function tellRestrictions(source, { restrict = [], lift = [] }) {
	if (elements.scheduledExportsButton?.hidden) return;
	await request(`${path}/restrictions`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, restrict, lift }) });
}

// Small-group hiding the schedules are being or have been told of, by table, so
// each is told once while it lasts. A schedule saved since, or hiding taken off
// and on again, has them told anew.
const toldHiding = new Map();

// noteSmallGroups tells the schedules of each table a pivot hides small groups
// of, so a report sheet scheduled before sends none of what that forbids.
export async function noteSmallGroups() {
	if (elements.scheduledExportsButton?.hidden) return;
	const hiding = tablesHidingSmallGroups();
	for (const told of [...toldHiding.keys()]) if (!hiding.includes(told.split("\u001f")[0])) toldHiding.delete(told);
	for (const source of hiding) {
		const hideBelow = hideLimit(state.worksheets, source);
		const told = `${source}\u001f${hideBelow}`;
		if (!toldHiding.has(told)) toldHiding.set(told, request(`${path}/restrictions`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, hideSmallGroups: true, hideBelow }) }).catch(() => toldHiding.delete(told)));
		await toldHiding.get(told);
	}
}

// reportNotes are those of a report's schedule on the tables it reads.
function reportNotes(schedule) {
	return reportRuleNotes(schedule.request?.report, tableNow).map((text) => {
		const note = document.createElement("span");
		note.className = "detail schedule-changed";
		note.textContent = text;
		return note;
	});
}

// noteRestrictions tells them of every restriction in the workbook: one made
// before schedules were told, or while they could not be.
async function noteRestrictions() {
	const tables = new Map();
	for (const sheet of state.worksheets || []) {
		for (const table of sheet.objects || []) {
			const restricted = table.type === "connectedTable" && table.source && !table.connection ? table.columnLayout?.restricted || [] : [];
			if (restricted.length) tables.set(table.source, new Set([...(tables.get(table.source) || []), ...restricted]));
		}
	}
	for (const [source, keys] of tables) await tellRestrictions(source, { restrict: [...keys] }).catch(() => {});
}

// takenOut is a schedule's part without the columns, or null when nothing
// would be left of it.
export function takenOut(part, source, keys) {
	const changed = withoutKeys(part.request, source, keys, (key) => dimensionLabel(state.availableColumns, key));
	if (!changed) return null;
	// keys[0] is the column restricted; the others are built from it.
	const own = (part.request.pivot?.source || part.request.source) === source;
	if (changed.restrictedKept) changed.restrictedKept = changed.restrictedKept.filter((key) => !keys.includes(key));
	return own ? withRestrictedNamed(changed, keys[0]) : { ...changed, restrictedCompared: [...new Set([...(changed.restrictedCompared || []), keys[0]])] };
}

// takeOutOfSchedules takes the columns (`keys`, named by `nameOf`; those after
// the first are built from it) of `source` out of the saved views and pivots in
// `parts`, from their next run, and says what it did and what went with them.
// With `hold`, a part that would be left with nothing useful is held back whole
// instead, and a schedule of nothing else is paused. The server keeps what they
// sent, for Put it back.
export async function takeOutOfSchedules(parts, source, keys, nameOf, toast, { hold = false } = {}) {
	const done = [];
	const held = [];
	const failed = [];
	const listed = (all) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join(""));
	const label = nameOf(keys[0]);
	const empty = new Set(hold ? emptied(parts, (part) => takenOut(part, source, keys)).map(({ part }) => part) : []);
	for (const part of parts) {
		const format = part.sheet === null ? part.request.format : "xlsx";
		const whole = empty.has(part);
		const changed = whole ? part.request : takenOut(part, source, keys);
		const names = listed(sentKeys(part.request, source, keys).map(nameOf));
		const of = `${part.sheet === null ? "" : `the sheet ${part.name} of `}the schedule ${part.schedule.name}`;
		try {
			if (!changed) throw new Error(part.pivot ? "the pivot would have no row or column field left" : "no other column would be left");
			const fingerprint = await definitionFingerprint(sendable(changed, format));
			await request(`${path}/${encodeURIComponent(part.schedule.id)}/request`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ export: changed, fingerprint, leftOut: { source, column: keys[0] }, ...(whole ? { whole } : {}), ...(part.sheet === null ? {} : { sheet: part.sheet }) }) });
			if (whole) {
				held.push(part);
				noteSchedule(`Held back ${of} until the restriction on ${label} is lifted and it is put back`, part.schedule);
				continue;
			}
			const effect = consequences([{ part, request: changed }], { plain: true });
			done.push({ part, request: changed });
			noteSchedule(`Took ${names} out of ${of}${effect.length ? `: ${effect[0]}` : ""}`, part.schedule);
		} catch (error) {
			// The others still have it taken out.
			failed.push(`${names} could not be taken out of ${partName(part)}, which still sends it: ${error.message}.`);
			noteSchedule(`Left ${names} in the schedule ${partName(part)}: it could not be taken out`, part.schedule);
		}
	}
	// The columns are named already: only what went with them is left to say.
	const more = consequences(done.map(({ part, request: { takenOut: went, ...changed } }) => ({ part, request: { ...changed, takenOut: went && { ...went, columns: [] } } })));
	toast([`Restricted ${label}.`, ...failed, tookText(done, source, keys, nameOf), heldText(held), ...more.map((text) => `${text}.`)].filter(Boolean).join(" "));
}

// noteLeftIn puts in the history that schedules go on sending a column that
// was restricted.
export function noteLeftIn(parts, label, source) {
	const names = [...new Set(parts.map(partName))];
	noteSchedule(`Left ${label}, just restricted, in the schedule${names.length === 1 ? "" : "s"} ${names.join(", ")}: ${names.length === 1 ? "it goes" : "they go"} on sending it`, null, source);
}

// restrictInSchedules runs after a column is restricted without the dialog's
// choice (the schedules were not read in time): the toast says which still
// send it, and offers to take it out.
export async function restrictInSchedules(source, keys, nameOf, toast, onTaken) {
	const parts = (await schedulesUsingColumns(source, keys)).filter((part) => part.uses.shown);
	if (!parts.length) return;
	noteLeftIn(parts, nameOf(keys[0]), source);
	const still = sendingText(parts, source, keys, nameOf);
	toast(`Restricted ${nameOf(keys[0])}, but ${still.charAt(0).toLowerCase()}${still.slice(1)}.`, { label: "Take it out", run: () => onTaken(parts) });
}

// putColumnBack asks, then has parts of a schedule send a column again.
async function putColumnBack(schedule, parts, column) {
	const label = columnName(column.column, column.source);
	if (!await askedAboutPuttingBack(parts, [label])) return;
	const keys = [column.column, ...builtFromAcross(column.source, column.column).map((each) => each.key)];
	const { back } = await putBack(parts, column.source, column.column, builtFromAcross, (key) => dimensionLabel(state.availableColumns, key));
	const done = backText(back, column.source, keys, (key) => namedIn(parts[0].leftOut.request, columnName)(key, column.source));
	if (back.length) noteSchedule(`Put back in the schedule: ${done.replace(" again, from the next run.", "")}`, schedule);
	await refresh();
	setStatus(done || `${schedule.name} could not be put back: it would send a column that is still restricted.`, !back.length);
	focusRowAction(schedule.id, "Edit");
}

// leftOutNotes are the card's lines on what a restriction holds back, with Put
// it back for a column no longer restricted, and for all its sheets at once
// when several lack it.
function leftOutNotes(schedule) {
	const offered = new Set();
	return leftOutLines(schedule, columnName).map(({ text, part, column }) => {
		const note = document.createElement("span");
		note.className = "detail schedule-changed";
		note.textContent = text;
		if (!column) return note;
		const label = columnName(column.column, column.source);
		const same = (each) => each.column === column.column && each.source === column.source;
		const button = (name, title, parts) => {
			const made = rowAction(name, title, () => putColumnBack(schedule, parts, column), schedule.name);
			made.classList.add("schedule-changed-update");
			note.append(" ", made);
		};
		button("Put it back", `Send ${label} again from the next run of ${schedule.name}`, [part]);
		const all = leftOutParts(schedule).filter((each) => each.lifted.some(same)).map((each) => each.part);
		const key = `${column.source}\u001f${column.column}`;
		if (all.length > 1 && !offered.has(key)) {
			offered.add(key);
			button(`Put it back on all ${all.length} sheets`, `Send ${label} again from every sheet of ${schedule.name} that leaves it out`, all);
		}
		return note;
	});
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
	// Closed with Escape or Close, the keyboard goes back where it was, or to the grid.
	elements.scheduledExportsDialog.addEventListener("close", () => {
		const target = [opener, elements.grid].find((element) => element?.isConnected && element.getClientRects?.().length);
		const active = document.activeElement;
		// Focus still in the closed dialog, or on the page, is lost.
		if (target && (!active || active === document.body || elements.scheduledExportsDialog.contains(active))) target.focus();
		opener = null;
	});
	elements.scheduledExportsDialog.addEventListener("close", () => {
		clearTimeout(poll);
		clearTimeout(listedTimer);
	});
	elements.scheduleAnother?.addEventListener("click", scheduleAnother);
	elements.scheduleEvery.addEventListener("change", syncForm);
	elements.scheduleEvery.addEventListener("change", renameForCadence);
	elements.scheduleFormat.addEventListener("change", syncForm);
	elements.scheduleHideSmall?.addEventListener("click", async () => {
		await whileBusy(elements.scheduleHideSmall, async () => { await hideSmallGroups(); });
		syncForm();
		render();
		setStatus(state.pivot?.hideBelow ? "Small groups are hidden in the pivot now, and in what is scheduled from it. A schedule already saved keeps what it had until you choose Use this pivot on it." : "");
		keepFocus(elements.scheduleName);
	});
	elements.scheduleForm.addEventListener("submit", add);
	elements.scheduleAdd.addEventListener("click", (event) => {
		if (formReached() || editing) return;
		event.preventDefault();
		elements.scheduleHeading.scrollIntoView({ block: "start" });
		elements.scheduleName.focus({ preventScroll: true });
	});
	elements.scheduleCancelEdit?.addEventListener("click", () => endEdit());
	// Escape leaves the edit, not the whole dialog, from the form or its buttons.
	for (const part of [elements.scheduleForm, elements.scheduleActions]) {
		part?.addEventListener("keydown", (event) => {
			if (event.key !== "Escape" || !editing) return;
			event.preventDefault();
			event.stopPropagation();
			endEdit();
		});
	}
	if (elements.scheduleEmailTo) checkAddresses(elements.scheduleEmailTo, (problem) => {
		if (!problem) return syncEmail();
		elements.scheduleEmailHint.textContent = problem;
		elements.scheduleEmailHint.classList.add("schedule-problem");
	});
	registerScheduleViewEvents();
	elements.scheduledExportsFolder.addEventListener("click", openFolder);
	registerSignInStart(setStatus);
	elements.mailSettingsButton?.addEventListener("click", () => openMailSettings());
	registerMailSettingsEvents((message) => {
		syncEmail();
		const next = afterMail ? ` Choose ${afterMail} to go on.` : "";
		// The list is drawn again first, so the message is not drawn over.
		refresh().then(() => message && setStatus(`${message}${next}`), () => {});
	}, () => schedules.filter((schedule) => schedule.emailTo?.length).map((schedule) => schedule.name));
	// The item shows where schedules run: on this computer, or on the server.
	try {
		const body = await request(path);
		noteHosting(body);
		elements.scheduledExportsButton.hidden = false;
		showEmailOffer();
		registerScheduleNotice(open, body.schedules);
		noteRestrictions();
		persistHooks.push(() => noteSmallGroups());
		noteSmallGroups();
	} catch {
		elements.scheduledExportsButton.hidden = true;
	}
}
