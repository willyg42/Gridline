// whileBusy runs a button's work once at a time. The button is marked
// aria-disabled and ignores clicks until the work ends, but is never
// disabled: a disabled button loses the keyboard focus, which would leave
// someone using a keyboard or screen reader at the top of the page.
const busy = new WeakSet();

export async function whileBusy(button, run) {
	if (busy.has(button)) return undefined;
	busy.add(button);
	button.ariaDisabled = "true";
	button.ariaBusy = "true";
	try {
		return await run();
	} finally {
		busy.delete(button);
		button.ariaDisabled = null;
		button.ariaBusy = null;
		keepFocus(button);
	}
}

// keepFocus puts the keyboard back on `fallback` when the work left it
// nowhere (on the page itself), as a redrawn list or a closed dialog can,
// so a screen reader is not sent back to the top. Focus the work moved on
// purpose, to a field or another control, stays where it went.
export function keepFocus(fallback, doc = globalThis.document) {
	const active = doc?.activeElement;
	if (active && active !== doc.body) return false;
	if (!fallback?.isConnected || !fallback.getClientRects?.().length || fallback.closest?.("[hidden], dialog:not([open])")) return false;
	fallback.focus();
	return true;
}

export function isBusy(button) {
	return busy.has(button);
}
