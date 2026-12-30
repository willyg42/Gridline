// Text typed in a blank sheet's cell runs on across the empty cells to its
// right, as in other spreadsheets, where its own cell is too narrow for it.
// The text takes no clicks, so the cell it lies over is still the one chosen.

// spillRoom is the empty cells after a cell, in order, that its text runs
// over: as many as it takes to show it, `needed` being the pixels short.
export function spillRoom(cells, needed) {
	const taken = [];
	let width = 0;
	for (const cell of cells) {
		if (width >= needed || !isEmpty(cell)) break;
		taken.push(cell);
		width += cell.offsetWidth;
	}
	return { taken, width };
}

const isEmpty = (cell) => cell.dataset?.column !== undefined && !cell.textContent && !/\b(?:formula-cell|overlay-cell|has-note|pinned-column)\b/.test(cell.className);

// spillsFrom says whether a cell holds text that may run on: not a number, an
// error or a value set to the right or the centre.
const spillsFrom = (cell) => cell.textContent && !/\b(?:number|general-number|error-value|invalid-value|does-not-fit|cell-align-right|cell-align-center|waiting-value)\b/.test(cell.className) && !cell.querySelector?.("button");

export function spillText(body) {
	// Measured first, then changed, so the grid is laid out once.
	const spills = [];
	for (const row of body?.rows || []) {
		const cells = [...row.cells];
		cells.forEach((cell, at) => {
			if (cell.dataset?.column === undefined || !spillsFrom(cell) || !isEmpty(cells[at + 1] || {})) return;
			const needed = cell.scrollWidth - cell.clientWidth;
			if (needed > 0) spills.push({ cell, ...spillRoom(cells.slice(at + 1), needed) });
		});
	}
	for (const { cell, taken, width } of spills) {
		if (!taken.length) continue;
		const text = document.createElement("span");
		text.className = "spill-text";
		text.style.width = `${cell.clientWidth + width}px`;
		text.append(...cell.childNodes);
		cell.append(text);
		cell.classList.add("spills-over");
		// No gridline is drawn through the words.
		for (const under of [cell, ...taken.slice(0, -1)]) under.classList.add("spilled-under");
	}
}
