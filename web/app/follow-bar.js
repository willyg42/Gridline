// The line above the grid on a pivot worksheet whose filters are not those of
// the data worksheet it was made from. A built pivot keeps its own and offers
// the data worksheet's; one with no pivot yet offers to follow it again.
import { connectedTableForWorksheet } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { activeConnectedTable } from "./workbook-access.js";
import { keptFiltersText, otherFilters, pausedOrigin, relinkText, useFiltersText } from "./pivot-follow.js";
import { narrowedText } from "./pivot-scope.js";
import { isPivotActive } from "./worksheet-state.js";

export function updateFollowBar() {
	if (!elements.followBar) return;
	const table = activeConnectedTable();
	const built = isPivotActive(state.pivot);
	const other = otherFilters(table, state, state.worksheets, connectedTableForWorksheet);
	const origin = other && (built || pausedOrigin(table, state.worksheets, connectedTableForWorksheet)) ? other.sheet : null;
	elements.followBar.hidden = !origin;
	if (!origin) return;
	elements.followBarText.textContent = built ? keptFiltersText(origin.name) : "This worksheet has its own filters.";
	elements.pivotRelink.textContent = built ? useFiltersText(origin.name) : relinkText(origin.name);
	elements.pivotRelink.title = built ? `Build the pivot again. ${narrowedText({ filters: other.filters }, state.availableColumns) || "Every row: no filters"}` : "";
}
