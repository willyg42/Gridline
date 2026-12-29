// Buttons that put a period with data in place of a date condition that falls
// after the table's data ends (Last month on data that stopped in October):
// used by an empty pivot, the pivot's bar and a grid with no rows.
import { actions } from "./actions.js";
import { elements } from "./elements.js";
import { splitDimension } from "./field-keys.js";
import { latestPeriodOffers } from "./partial-periods.js";
import { state } from "./state.js";
import { changePivot } from "./pivot-steps.js";
import { isPivotActive } from "./worksheet-state.js";

// periodOffers are the latest periods to offer in place of the first relative
// date of the filters (a pivot's own, then the sheet's) that reaches past the
// table's data: { filter, offer } each. `partial` asks for one that still
// keeps some days (latestPeriodOffers).
export function periodOffers(spans, { pivot = null, partial = false } = {}) {
	const compares = (pivot?.measures || []).some((measure) => /Previous(Column|Row)$/.test(measure.showAs || ""));
	for (const filter of [...(pivot?.filters || []), ...(state.filters || [])]) {
		const grouped = [...(pivot?.rows || []), ...(pivot?.columns || [])].some((key) => splitDimension(key).column === filter.column);
		const offers = latestPeriodOffers(filter, spans, new Date(), { partial, grouped, compares });
		if (offers.length) return offers.map((offer) => ({ filter, offer }));
	}
	return [];
}

// offerButton is one offered period; choosing it puts its dates in place of
// the condition.
export function offerButton(filter, offer) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "pivot-period-offer";
	button.textContent = offer.text;
	button.addEventListener("click", () => useOfferedPeriod(filter, offer));
	return button;
}

// useOfferedPeriod puts the offered dates in place of the condition, in the
// pivot's own filters or the worksheet's, and reads the sheet again.
function useOfferedPeriod(filter, offer) {
	const same = JSON.stringify(filter);
	const dates = offer.operator ? { operator: offer.operator, value: offer.value, valueTo: offer.valueTo } : { operator: "between", value: offer.first, valueTo: offer.last };
	const replaced = (filters) => filters.map((each) => {
		if (JSON.stringify(each) !== same) return each;
		const next = { ...each, ...dates };
		if (next.valueTo === undefined) delete next.valueTo;
		return next;
	});
	elements.grid.focus({ preventScroll: true });
	if (!state.pivot?.filters?.includes(filter)) {
		// A pivot is built over the dates chosen at once, as for its own filters.
		if (isPivotActive(state.pivot)) {
			actions.buildOverFilters(replaced(state.filters), "Filter", "Building the pivot over the new dates…");
			return;
		}
		state.filters = replaced(state.filters);
		actions.resetPaging("Updating filters…");
		return;
	}
	changePivot({ ...state.pivot, filters: replaced(state.pivot.filters) }, "Pivot dates");
	if (state.pivotDraft?.filters) state.pivotDraft.filters = replaced(state.pivotDraft.filters);
	actions.refreshPivotPanel();
	actions.persistWorkbook();
	actions.loadPivot();
}
