// The function reference page: one row per formula function, filterable by name or description.
(function showFunctionReference() {
	const body = document.getElementById("function-rows");
	const filter = document.getElementById("function-filter");
	const entries = window.GridlineFormulaReference.rows(window.GridlineFormulaAuthoring.formulaFunctions);

	function render() {
		const query = filter.value.trim().toLowerCase();
		body.replaceChildren();
		for (const entry of entries) {
			if (query && !`${entry.name} ${entry.description} ${entry.notes}`.toLowerCase().includes(query)) continue;
			const row = document.createElement("tr");
			row.id = entry.name;
			for (const [tag, text] of [["code", entry.signature], [null, entry.description], ["code", entry.example], [null, entry.where], [null, entry.notes]]) {
				const cell = document.createElement("td");
				if (tag) {
					const code = document.createElement(tag);
					code.textContent = text;
					cell.append(code);
				} else {
					cell.textContent = text;
				}
				row.append(cell);
			}
			body.append(row);
		}
		if (!body.children.length) {
			const row = document.createElement("tr");
			const cell = document.createElement("td");
			cell.colSpan = 5;
			cell.textContent = "No function matches.";
			row.append(cell);
			body.append(row);
		}
	}
	filter.addEventListener("input", render);
	render();
	if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
})();
