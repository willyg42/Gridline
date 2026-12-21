// "As of": a worksheet's table can be read as Snowflake held it at an earlier
// time (time travel). The time belongs to the connected table and is saved with
// the workbook; connection-scope.js sends it with each request that reads rows.
// Live data is the default, and "Back to now" removes the pin.
import { elements } from "./elements.js";
import { openPopover } from "./docked-panels.js";
import { activeConnectedTable } from "./workbook-access.js";
import { primaryLabel } from "./connection-scope.js";
import { persistWorkbook } from "./workbook-persistence.js";

// Snowflake keeps history for at most this long.
export const maxAsOfDays = 90;

const pad = (value) => String(value).padStart(2, "0");

// toLocalInput is a time as the date-time field shows it, in the person's own zone.
export function toLocalInput(iso) {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// parseAsOf turns what was typed into an ISO time, or says why it cannot be used.
export function parseAsOf(value, now = new Date()) {
	const date = new Date(value);
	if (!value || Number.isNaN(date.getTime())) return { error: "Choose a date and time." };
	if (date.getTime() > now.getTime()) return { error: "Choose a time in the past." };
	if (now.getTime() - date.getTime() > maxAsOfDays * 86_400_000) return { error: `Snowflake keeps history for at most ${maxAsOfDays} days. Choose a later time.` };
	return { iso: date.toISOString() };
}

// asOfLabel is how the button and the freshness line name a pinned time.
export function asOfLabel(iso, locale) {
	const date = new Date(iso);
	if (!iso || Number.isNaN(date.getTime())) return "As of";
	return `As of ${date.toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

// renderAsOf shows the button when there is a table to pin, and its state.
export function renderAsOf() {
	const button = elements.asOfButton;
	if (!button) return;
	const table = activeConnectedTable();
	const pinned = Boolean(table?.asOf);
	// Demo data cannot be pinned, but a workbook that was pinned keeps its button
	// so the pin can still be removed.
	button.hidden = !table?.source || (!primaryLabel() && !table?.connection && !pinned);
	button.classList.toggle("pinned", pinned);
	button.ariaPressed = String(pinned);
	elements.asOfButtonText.textContent = pinned ? asOfLabel(table.asOf) : "As of";
	button.title = pinned ? `Reading this table as it was at ${new Date(table.asOf).toLocaleString()}. Select to change.` : "Read this table as it was at an earlier time";
}

function openDialog() {
	const table = activeConnectedTable();
	if (!table || !elements.asOfDialog?.show) return;
	elements.asOfInput.max = toLocalInput(new Date().toISOString());
	elements.asOfInput.min = toLocalInput(new Date(Date.now() - maxAsOfDays * 86_400_000).toISOString());
	elements.asOfInput.value = table.asOf ? toLocalInput(table.asOf) : toLocalInput(new Date(Date.now() - 3_600_000).toISOString());
	elements.asOfError.hidden = true;
	elements.asOfLive.hidden = !table.asOf;
	openPopover(elements.asOfDialog, "as-of", elements.asOfButton);
	elements.asOfInput.focus();
}

// apply pins (or, with "", unpins) the table and reads it again.
function apply(iso) {
	const table = activeConnectedTable();
	if (!table) return;
	table.asOf = iso;
	renderAsOf();
	persistWorkbook();
	elements.refresh?.click();
}

export function registerAsOfEvents() {
	if (!elements.asOfButton) return;
	elements.asOfButton.addEventListener("click", openDialog);
	elements.asOfLive?.addEventListener("click", () => {
		elements.asOfDialog.close();
		apply("");
	});
	elements.asOfForm?.addEventListener("submit", (event) => {
		if (event.submitter?.value === "cancel") return;
		const result = parseAsOf(elements.asOfInput.value);
		if (result.error) {
			event.preventDefault();
			elements.asOfError.textContent = result.error;
			elements.asOfError.hidden = false;
			return;
		}
		apply(result.iso);
	});
}
