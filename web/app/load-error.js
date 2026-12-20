// A failed load must say so where the rows should be. A toast disappears and
// the header badge only carries the reason in a tooltip, which left a refused
// search looking like an empty, endlessly loading grid.
import { elements } from "./elements.js";
import { loadFailureView } from "./load-failure-view.js";

export function showLoadFailure(message, query, retry) {
	const view = loadFailureView(message, query);
	elements.loadErrorTitle.textContent = view.title;
	elements.loadErrorMessage.textContent = view.detail;
	elements.loadErrorHint.textContent = view.hint;
	elements.loadErrorRetry.onclick = retry;
	elements.loadError.hidden = false;
}

export function hideLoadFailure() {
	elements.loadError.hidden = true;
}
