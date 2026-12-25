// The pivot field list is one Tab stop, as a list box is: the arrow keys move
// within it. Up and Down go from field to field, staying on the same kind of
// control where the next field has it; Left and Right go between one field's
// controls (its tick, grouping, Row, Column and menu); Home and End go to the
// first and last field. Tab leaves the list.

// fieldListMove is where a key takes the focus from `at` ({ field, part },
// counted from 0), given how many controls each field has, or null when the
// key is not one the list handles.
export function fieldListMove(key, at, partsOf) {
	const fields = partsOf.length;
	if (!fields) return null;
	const place = (field, part) => ({ field, part: Math.max(0, Math.min(part, partsOf[field] - 1)) });
	switch (key) {
		case "ArrowDown": return place(Math.min(fields - 1, at.field + 1), at.part);
		case "ArrowUp": return place(Math.max(0, at.field - 1), at.part);
		case "ArrowRight": return place(at.field, at.part + 1);
		case "ArrowLeft": return place(at.field, at.part - 1);
		case "Home": return place(0, 0);
		case "End": return place(fields - 1, 0);
		default: return null;
	}
}

// partNamed is the index of a field's control of the same kind as `name`
// ("tick", "rows", …), so Up and Down keep to the Row buttons; else `part`.
export function samePart(names, name, part) {
	const index = names.indexOf(name);
	return index >= 0 ? index : part;
}
