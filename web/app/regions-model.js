// The page's regions in the order F6 visits them, as a spreadsheet's F6
// goes from the ribbon to the sheet to the status bar: the app header (File,
// Help, Connect), the toolbar, the Update offer of an out-of-date pivot, the
// formula bar, the table picker or the grid, the charts under it, an open side
// panel, the sheet tabs and the status bar. Pure, for testing.
export const regionOrder = ["header", "toolbar", "update", "formula", "picker", "grid", "charts", "panel", "tabs", "status"];

// nextRegion is the region F6 (or Shift+F6, `backwards`) moves to from
// `current` (a name, or "" when focus is in none of them), skipping those
// not on screen. With focus outside every region, F6 starts at the grid, or
// the table picker shown in its place. Focus on something between two regions
// (Details in the figures line, a notice's button) is `between`: current is the
// region above it, so F6 goes to the one below and Shift+F6 to that one.
export function nextRegion(current, shown, backwards = false, between = false) {
	const order = regionOrder.filter((name) => shown.includes(name));
	if (!order.length) return "";
	if (between && backwards && order.includes(current)) return current;
	const at = order.indexOf(current);
	if (at < 0) return ["picker", "grid"].find((name) => order.includes(name)) || order[0];
	const step = backwards ? -1 : 1;
	return order[(at + step + order.length) % order.length];
}
