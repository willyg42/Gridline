// pickReplacement chooses where focus goes when the control that had it is
// gone: its replacement (the same id), else the control of the same name in
// the same panel or dialog, else the first control of a dialog or picker
// shown over the grid (`shown`), else the grid. Pure, for testing.
export function pickReplacement({ byId = null, sameName = [], name = "", shown = null, grid = null } = {}) {
	if (byId) return byId;
	const match = name ? sameName.find((candidate) => candidate.name === name) : null;
	if (match) return match.element;
	return shown || grid;
}
