// Wording for a failed load, kept free of the DOM so it can be tested.
// loadFailureView words the failure for the grid: what happened, and the one
// thing the person can most likely do about it.
export function loadFailureView(message, query = {}) {
	const detail = String(message || "").trim() || "The warehouse did not return these rows.";
	const searching = Boolean(String(query.search || "").trim());
	const filtering = (query.filters || []).length > 0;
	let hint = "Try again. If it keeps failing, change the sort or filters and refresh.";
	if (searching) hint = "Clear the search box to see the rows again (Ctrl+K goes to it).";
	else if (filtering) hint = "Try again, or remove the last filter you added.";
	return { title: "These rows could not be loaded", detail, hint };
}
