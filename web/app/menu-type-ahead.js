// Type-ahead for menus: typing the start of an item's name moves to it, as
// menus do ("so" for Sort A to Z). One letter typed again and again goes
// through the items that start with it. While typing is under way Space is
// part of the text ("sort l"), so it does not choose the item the keyboard
// is on; and after text that names no item, the first Space only ends the
// typing, however late it comes. Every menu adds this (addTypeAhead).

export const typeAheadMs = 1000;

export const plain = (text) => String(text || "").replace(/\s+/g, " ").trim().toLowerCase();

// matchFrom is the index of the item the typed text goes to, or -1: the item
// the keyboard is on (`current`) while it still matches, else the next one
// after it, around the end. A single letter always moves on from it.
export function matchFrom(names, typed, current) {
	const count = names.length;
	const repeated = typed.length > 1 && [...typed].every((letter) => letter === typed[0]);
	const find = (text, start) => {
		for (let step = 0; step < count; step += 1) {
			const index = (start + step + count) % count;
			if (plain(names[index]).startsWith(text)) return index;
		}
		return -1;
	};
	const whole = find(typed, typed.length > 1 ? Math.max(0, current) : current + 1);
	return whole < 0 && repeated ? find(typed[0], current + 1) : whole;
}

// typeAheadState follows one menu's typing. press(key, names, current) says
// what a key press does: { used } is true when it belongs to the text, and
// index is the item to move to, or -1.
export function typeAheadState(now = () => Date.now()) {
	let typed = "";
	let typedAt = -Infinity;
	let unmatched = false;
	return {
		reset() {
			typed = "";
			unmatched = false;
		},
		press(key, names, current) {
			const going = Boolean(typed) && now() - typedAt < typeAheadMs;
			if (key === " " && !going) {
				const swallow = unmatched;
				this.reset();
				return { used: swallow, index: -1 };
			}
			// "sort " is still looking for "sort l": a trailing space is kept.
			typed = `${going ? typed : ""}${key.toLowerCase()}`;
			typedAt = now();
			const index = matchFrom(names, typed, current);
			unmatched = index < 0;
			return { used: true, index };
		},
	};
}

// addTypeAhead gives a menu type-ahead over the items `itemsOf` lists now.
export function addTypeAhead(menu, itemsOf) {
	const typing = typeAheadState();
	let heldSpace = false;
	menu.addEventListener("keydown", (event) => {
		if (event.key?.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
			if (event.key !== "Shift") typing.reset();
			return;
		}
		if (event.defaultPrevented) return;
		const items = itemsOf();
		const { used, index } = typing.press(event.key, items.map((item) => item.textContent), items.indexOf(document.activeElement));
		if (!used) return;
		heldSpace = event.key === " ";
		event.preventDefault();
		event.stopPropagation();
		if (index >= 0) items[index].focus();
	});
	// Some browsers press a button as Space is let go, whatever its press did.
	menu.addEventListener("keyup", (event) => {
		if (event.key !== " " || !heldSpace) return;
		heldSpace = false;
		event.preventDefault();
	});
}
