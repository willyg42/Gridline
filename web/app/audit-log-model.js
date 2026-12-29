// How the shared audit log's events read, apart from the page.
export const auditActionNames = {
	"column.restrict": "Column restricted",
	"column.lift": "Restriction lifted",
	"schedule.create": "Schedule created",
	"schedule.change": "Schedule changed",
	"schedule.pause": "Schedule paused",
	"schedule.resume": "Schedule resumed",
	"schedule.delete": "Schedule deleted",
	"schedule.run": "Schedule ran",
	"schedule.send": "Schedule sending email",
	"export.ask": "Export asked for",
	"export.finish": "Export finished",
	"workbook.share": "Workbook sharing changed",
	"workbook.open": "Shared workbook opened",
	"workbook.delete": "Workbook deleted",
	"workbook.restore": "Workbook restored",
	"settings.change": "Settings",
	"not.done": "Logged but not done",
};

export const auditActionName = (action) => auditActionNames[action] || String(action || "");

// auditQuery is the address of a page of the log for the filters as typed. A
// day is this computer's own, from its first moment to the next day's.
export function auditQuery({ person = "", action = "", source = "", from = "", to = "" }, before = "") {
	const query = new URLSearchParams();
	const put = (name, value) => value && query.set(name, value);
	const day = (text, add = 0) => {
		const [year, month, date] = String(text).split("-").map(Number);
		const at = new Date(year, month - 1, date + add);
		return Number.isNaN(at.getTime()) ? "" : at.toISOString();
	};
	put("person", person.trim());
	put("action", action);
	put("source", source.trim());
	put("from", from && day(from));
	put("to", to && day(to, 1));
	put("before", before);
	return `/api/v1/audit${query.size ? `?${query}` : ""}`;
}

export function auditFilterProblem({ from = "", to = "" }) {
	return from && to && from > to ? "The first day is after the last one." : "";
}

const namedAtMost = 6;
const listed = (names) => (names.length > namedAtMost ? `${names.slice(0, namedAtMost).join(", ")} and ${names.length - namedAtMost} more` : names.join(", "));

// auditLines are an event's facts below its title, each in a line.
export function auditLines(event, formatNumber = String) {
	const columns = event.columns || [];
	const people = event.people || [];
	return [
		event.source && `Table ${event.source}`,
		columns.length && `Columns: ${listed(columns)}`,
		people.length && `${event.action?.startsWith("workbook.") ? "Shared with" : "To"} ${listed(people)}`,
		event.detail,
		[event.outcome, typeof event.rows === "number" && `${formatNumber(event.rows)} ${event.rows === 1 ? "row" : "rows"}`].filter(Boolean).join(" · "),
		event.queryId && `Query ID ${event.queryId}`,
	].filter(Boolean);
}
