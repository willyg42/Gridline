// The side panels (Columns, Filters, Group, Pivot) are exclusive: opening one
// closes whichever other is open. Each panel registers how to close itself, and
// opening a panel asks for the others to close. Without this every panel's open
// function had to know about, and call, every other panel's close function.

const closers = new Map();

export function registerPanel(name, close) {
	closers.set(name, close);
}

// closeOtherPanels closes every registered panel except `name`.
export function closeOtherPanels(name) {
	for (const [panel, close] of closers) {
		if (panel !== name) close();
	}
}

// resetPanels is for tests.
export function resetPanels() {
	closers.clear();
}
