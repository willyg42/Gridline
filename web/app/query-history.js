// Undo and redo for what shapes the rows on screen: the sort, the filters and
// the search. They share the stack of cell edits, so Ctrl+Z steps back through
// both in the order they happened. An action is
// { label, domain: "query", previous, next } with a definition for each side.
import { updateFollowBar } from "./follow-bar.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";
import { updateSearchScope } from "./search-scope-view.js";
import { changedOwnScope, pausedOrigin, scopeDiffers } from "./pivot-follow.js";
import { connectedTableForWorksheet } from "./globals.js";
import { activeConnectedTable } from "./workbook-access.js";
import { isPivotActive } from "./worksheet-state.js";

const copy = (value) => structuredClone(value);

// definitionOf is the part of a query the history keeps.
export function definitionOf(source) {
	return { sort: source.sort || "", direction: source.direction || "asc", thenBy: copy(source.thenBy || []), search: source.search || "", searchColumns: copy(source.searchColumns || []), filters: copy(source.filters || []), unique: source.unique === true };
}

// changeLabel names what differs between two definitions.
export function changeLabel(previous, next) {
	const parts = [];
	if (JSON.stringify([previous.sort, previous.direction, previous.thenBy]) !== JSON.stringify([next.sort, next.direction, next.thenBy])) parts.push("Sort");
	if (JSON.stringify(previous.filters) !== JSON.stringify(next.filters)) parts.push("Filter");
	if (previous.search !== next.search || JSON.stringify(previous.searchColumns) !== JSON.stringify(next.searchColumns)) parts.push("Search");
	if (Boolean(previous.unique) !== Boolean(next.unique)) parts.push("Unique rows");
	return parts.length === 1 ? parts[0] : parts.length ? "Query change" : "";
}

// rememberLoadedQuery notes the definition the rows on screen were read with, the
// starting point of the next change.
export function rememberLoadedQuery(query) {
	state.queryBaseline = definitionOf(query);
}

// keepOutOfSearch gives the rows on screen and every step that can be undone
// or redone the search columns `scopeFor` makes of theirs, as a column is
// restricted. Leaving it out is no search of the person's, so it is no step,
// and no step brings the column back into the search.
export function keepOutOfSearch(scopeFor) {
	const without = (definition) => ({ ...definition, searchColumns: scopeFor(definition.searchColumns || []) });
	if (state.queryBaseline) state.queryBaseline = without(state.queryBaseline);
	for (const action of [...state.editUndo, ...state.editRedo]) {
		if (action.domain === "query") Object.assign(action, { previous: without(action.previous), next: without(action.next) });
	}
}

// recordQueryChange puts the change since the last load on the undo stack. It
// does nothing when nothing relevant changed or the starting point is unknown.
export function recordQueryChange() {
	const next = definitionOf(state);
	const table = activeConnectedTable();
	// A pivot worksheet that follows another starts from its saved view,
	// before it has read rows or built a pivot of its own: clearing the search
	// or filters it was made with is a change too.
	const previous = state.queryBaseline || (table?.followsWorksheetId && table.view ? definitionOf(table.view) : null);
	state.queryBaseline = next;
	if (!previous) return false;
	const label = changeLabel(previous, next);
	if (!label) return false;
	const unlinked = stopFollowingIfChanged(previous, next);
	pushAction(state.editUndo, { label, domain: "query", previous, next, ...(unlinked ? { unlinked } : {}) }, editHistoryLimit);
	state.editRedo = [];
	return true;
}

// takeBackQueryChange takes the last change off the undo stack when it did not
// happen after all (Snowflake refused it and the rows went back), so Ctrl+Z
// undoes what the person did before it. `redo` is what could be redone then.
export function takeBackQueryChange(action, redo = []) {
	if (!action || state.editUndo.at(-1) !== action) return false;
	state.editUndo.pop();
	state.editRedo = redo;
	state.queryBaseline = copy(action.previous);
	restoreFollowing(action, true);
	return true;
}

// stopFollowingIfChanged gives a pivot worksheet its own filters once they
// are edited there. Kept as a pause, so the line above the grid can offer to
// follow the worksheet again. Says whether this change ended the link: a built
// pivot has filters of its own already.
export function stopFollowingIfChanged(previous, next) {
	const table = activeConnectedTable();
	if (!table?.followsWorksheetId || table.followPaused || !changedOwnScope(previous, next)) return false;
	table.followPaused = true;
	if (isPivotActive(state.pivot)) return false;
	actions.showToast("This worksheet now has its own filters");
	updateFollowBar();
	return true;
}

// restoreFollowing puts back what a change did to the link when it is undone
// or redone (`undone` false): taking back the filter that gave a pivot its own
// makes it follow its data worksheet again, if that one still has the filters
// the pivot goes back to. A pivot built meanwhile keeps its own.
export function restoreFollowing(action, undone) {
	const table = activeConnectedTable();
	if (!action.unlinked || !table?.followsWorksheetId || isPivotActive(state.pivot)) return;
	if (undone) {
		const origin = pausedOrigin(table, state.worksheets, connectedTableForWorksheet);
		if (!origin || scopeDiffers(action.previous, connectedTableForWorksheet(origin).view)) return;
	}
	table.followPaused = !undone;
	updateFollowBar();
}

// setQueryDefinition puts a definition's sort, filters and search on screen,
// without reading the rows.
function setQueryDefinition(target) {
	state.sort = target.sort;
	state.direction = target.direction;
	state.thenBy = target.thenBy;
	state.search = target.search;
	state.searchColumns = target.searchColumns;
	state.filters = target.filters;
	state.unique = target.unique;
	if (elements.search) {
		elements.search.value = target.search;
		updateSearchScope();
	}
}

// applyQueryDefinition makes a stored definition current and reloads the rows,
// as undo and redo do: the change is not put on the history again.
export function applyQueryDefinition(definition, message) {
	const target = definitionOf(definition);
	setQueryDefinition(target);
	state.queryBaseline = target;
	return actions.resetPaging(message, { recordHistory: false });
}

// showQueryDefinition makes a definition current as a change of its own, such
// as choosing a saved view: Ctrl+Z goes back to the rows shown before.
export function showQueryDefinition(definition, message) {
	setQueryDefinition(definitionOf(definition));
	return actions.resetPaging(message);
}
