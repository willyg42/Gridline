// The line above the grid on a pivot worksheet that has its own search or
// filters but used to follow its data worksheet's: it offers to follow again.
import { connectedTableForWorksheet } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { activeConnectedTable } from "./workbook-access.js";
import { pausedOrigin, relinkText } from "./pivot-follow.js";

export function updateFollowBar() {
	if (!elements.followBar) return;
	const origin = pausedOrigin(activeConnectedTable(), state.worksheets, connectedTableForWorksheet);
	elements.followBar.hidden = !origin;
	if (!origin) return;
	elements.followBarText.textContent = `This worksheet has its own search and filters.`;
	elements.pivotRelink.textContent = relinkText(origin.name);
}
