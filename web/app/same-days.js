// Same days last year: a pivot whose latest period the data covers only in part
// (Oct 1 to 27) compares it with the same days a year before, not with the
// whole of last October. The days are read by asking for the same pivot once
// more, over those days alone.
import { coveredSpan, periodBounds, periodName, periodStartOf } from "./partial-periods.js";

const priorYearKinds = ["priorYear", "diffFromPriorYear", "percentDiffFromPriorYear"];

// alongField is the time field such values run along, as the grid finds it:
// the last row field when it is a period, else the last column field. Fiscal
// periods are not marked partial, so they have no same days either.
function alongField(pivot) {
	const isTime = (field) => /@(day|week|month|quarter|year|f[yqp]\d+)$/.test(String(field || ""));
	const field = [pivot?.rows?.at(-1), pivot?.columns?.at(-1)].find(isTime) || "";
	return /@(week|month|quarter|year)$/.test(field) ? field : "";
}

// comparesSameDays says whether a way of showing a value can use them.
export const comparesSameDays = (showAs, pivot) => priorYearKinds.includes(showAs) && Boolean(alongField(pivot));

// yearBefore is the day a year before: the same weekday 52 weeks back along
// weeks, otherwise the same date (28 February for the 29th).
function yearBefore(day, bucket) {
	const [year, month, date] = day.split("-").map(Number);
	const at = bucket === "week" ? Date.UTC(year, month - 1, date - 364) : Date.UTC(year - 1, month - 1, Math.min(date, new Date(Date.UTC(year - 1, month, 0)).getUTCDate()));
	return new Date(at).toISOString().slice(0, 10);
}

const shortDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

// sameDaysRequest is the pivot's request again over last year's same days,
// with the period it is for ({ field, period, text, request }), or null: no
// value asks for it, or the latest period is whole. When the pivot does not go
// back to those days there is no request, only the text saying so, and the
// period shows a dash: against the few days there are it would read as a rise.
export function sameDaysRequest(request, pivot, spans) {
	const field = alongField(pivot);
	if (!field || pivot.wholePeriods || !(pivot.measures || []).some((measure) => measure.sameDays && !measure.from && priorYearKinds.includes(measure.showAs))) return null;
	const at = field.lastIndexOf("@");
	const [column, bucket] = [field.slice(0, at), field.slice(at + 1)];
	const span = coveredSpan((spans || []).find((item) => item?.column === column));
	if (!span?.first || !span.last) return null;
	const [first, last] = [String(span.first).slice(0, 10), String(span.last).slice(0, 10)];
	const period = periodStartOf(last, bucket);
	if (!period || periodBounds(period, bucket).last === last) return null;
	// Another read, of some of the same days, could give a hidden group away.
	if (request.hideSmall) return { field, period, request: null, text: `${periodName(period, bucket)} is not compared with the same days last year: this pivot hides small groups, and a second read could give one away` };
	const [from, to] = [yearBefore(period, bucket), yearBefore(last, bucket)];
	if (first > from) return { field, period, request: null, text: `${periodName(period, bucket)} is not compared with the same days last year: this pivot's dates start ${shortDay(first)}` };
	return {
		field, period, from, to,
		text: `${periodName(period, bucket)} is compared with the same days last year, ${shortDay(from)} – ${shortDay(to)}`,
		// Without the row rule: a Top N of last year's days could be other rows.
		request: { ...request, rowRule: undefined, pivotFilters: [...(request.pivotFilters || []), { column, operator: "between", value: from, valueTo: to, group: "same-days", groupLogic: "and" }] },
	};
}
