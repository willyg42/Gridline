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
	}
}

export function isBusy(button) {
	return busy.has(button);
}
