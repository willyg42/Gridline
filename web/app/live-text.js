// setLiveText writes a live region's text only when it changes: writing the
// same words again (the status bar's "Count 1" on each arrow key) makes a
// screen reader read them again.
//
// quiet writes the words without their being read: a sheet that loads says
// its rows once, from the grid's announcer, not again from the status bar.
// The region stops being live for that write and is live again from the next
// write that is not quiet.
export function setLiveText(element, text, { quiet = false } = {}) {
	if (!element) return;
	const next = String(text ?? "");
	if (element.textContent === next) return;
	// A screen reader reads the change after this task, as the region is
	// then: it is made live again only by words that are to be read.
	const kept = element.dataset || {};
	if (quiet) {
		if (!kept.quietLive) kept.quietLive = element.getAttribute?.("aria-live") || "polite";
		element.setAttribute?.("aria-live", "off");
	} else if (kept.quietLive) {
		element.setAttribute?.("aria-live", kept.quietLive);
		delete kept.quietLive;
	}
	element.textContent = next;
}
