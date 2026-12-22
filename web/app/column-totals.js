// The selection summary of whole columns. When a column heading is selected
// and the table has more rows than the browser holds, Snowflake works out the
// count, sum, average, minimum and maximum over every row, in the filters and
// search on screen. On a very large table this waits until the person has
// agreed to read the whole table once (the same question as other whole-table
// actions); until then the summary covers the loaded rows and says so.
import { state } from "./state.js";
import { columnTotals } from "./page-loading.js";
import { largeScanQuestion } from "./scan-guard.js";

const settleMs = 200;
const remembered = new Map();
let pending = null;

const keyFor = (columns) => JSON.stringify([state.requestEpoch, state.source, columns]);

// wholeColumnTotals is { status: "ready", totals } once known, { status:
// "loading" } while Snowflake works, or null when the loaded rows are all
// there is to show. `rerender` is called when an answer arrives.
export function wholeColumnTotals(columns, rerender) {
	if (!columns) return null;
	const key = keyFor(columns);
	const known = remembered.get(key);
	if (known) return known.status === "unsupported" ? null : known;
	if (largeScanQuestion("Totalling whole columns")) return null;
	if (pending?.key === key) return { status: "loading" };
	pending?.cancel();
	const controller = new AbortController();
	const timer = setTimeout(() => {
		columnTotals(columns, controller.signal)
			.then((totals) => {
				if (totals === undefined || controller.signal.aborted) return;
				remember(key, totals && !totals.unavailable ? { status: "ready", totals } : { status: "unsupported" });
			})
			.catch((error) => {
				if (error.name === "AbortError") return;
				remember(key, { status: "failed", error: error.message });
			})
			.finally(() => {
				if (pending?.key !== key) return;
				pending = null;
				rerender();
			});
	}, settleMs);
	pending = { key, cancel: () => { clearTimeout(timer); controller.abort(); } };
	return { status: "loading" };
}

function remember(key, answer) {
	remembered.set(key, answer);
	if (remembered.size > 50) remembered.delete(remembered.keys().next().value);
}

// forgetColumnTotals drops what is known, for tests.
export function forgetColumnTotals() {
	pending?.cancel();
	pending = null;
	remembered.clear();
}
