// Column groups (the outline): runs of columns that collapse and expand
// together. A collapsed group's columns are hidden, so Snowflake stops reading
// them; expanding shows them again. Groups nest, up to `maximumOutlineLevels`
// deep, and never cross: two groups are either apart or one holds the other.
// Grouping, ungrouping and clearing change only the outline, never which
// columns are hidden; collapsing and expanding change only the columns of the
// groups that changed. Pure functions over plain data; a group is
// { id, keys: [key], collapsed }, its keys in the layout's order.

export const maximumOutlineLevels = 4;
export const maximumGroups = 100; // also in workbook-model.js, which keeps no more when reading a workbook

function newGroupId() {
	return globalThis.crypto?.randomUUID?.() || `group-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const positionsOf = (order) => new Map(order.map((key, index) => [key, index]));
const inOrder = (keys, position) => [...new Set(keys)].filter((key) => position.has(key)).sort((left, right) => position.get(left) - position.get(right));
// holds is true when every key of `inner` is in `outer` (a Set).
const holds = (outer, inner) => inner.keys.length <= outer.size && inner.keys.every((key) => outer.has(key));
const touches = (outer, inner) => inner.keys.some((key) => outer.has(key));

// levelsOf is each group's level: 1 for an outermost group, 2 for one inside
// it, and so on. Map of id to level.
export function levelsOf(groups) {
	const sets = groups.map((group) => new Set(group.keys));
	return new Map(groups.map((group, index) => [group.id, 1 + groups.filter((other, at) => at !== index && other.keys.length > group.keys.length && holds(sets[at], group)).length]));
}

export const outlineDepth = (groups) => (groups.length ? Math.max(...levelsOf(groups).values()) : 0);

// fits is why `group` cannot join `kept`, or "" when it can: it may not cross a
// kept group or repeat one.
function conflict(kept, keptSets, group) {
	const own = new Set(group.keys);
	for (const [index, other] of kept.entries()) {
		const otherSet = keptSets[index];
		if (!touches(otherSet, group)) continue;
		if (other.keys.length === group.keys.length && holds(otherSet, group)) return "Those columns are already a group";
		if (!holds(otherSet, group) && !holds(own, other)) return "A group cannot take part of another group; select all of it, or only columns inside it";
	}
	return "";
}

// normalizeGroups keeps the groups that still make sense for the columns that
// exist now: each key once, in the layout's order, at least one key, no group
// crossing or repeating an earlier one, no deeper than the limit, and no more
// than `maximumGroups`.
export function normalizeGroups(groups, order) {
	if (!Array.isArray(groups)) return [];
	const position = positionsOf(order);
	const kept = [];
	const keptSets = [];
	for (const input of groups) {
		if (kept.length >= maximumGroups) break;
		if (!input || !Array.isArray(input.keys)) continue;
		const keys = inOrder(input.keys, position);
		if (!keys.length) continue;
		const group = { id: typeof input.id === "string" && input.id ? input.id : newGroupId(), keys, collapsed: input.collapsed === true };
		if (conflict(kept, keptSets, group)) continue;
		kept.push(group);
		keptSets.push(new Set(keys));
	}
	const levels = levelsOf(kept);
	return kept.filter((group) => levels.get(group.id) <= maximumOutlineLevels);
}

// groupColumns adds a group of `keys`. It returns { groups } or { error }.
export function groupColumns(groups, keys, order) {
	const position = positionsOf(order);
	const chosen = inOrder(keys, position);
	if (!chosen.length) return { error: "Select the columns to group" };
	if (chosen.length === order.length) return { error: "Leave at least one column out of the group" };
	if (groups.length >= maximumGroups) return { error: `A worksheet can have up to ${maximumGroups} column groups` };
	const group = { id: newGroupId(), keys: chosen, collapsed: false };
	const error = conflict(groups, groups.map((other) => new Set(other.keys)), group);
	if (error) return { error };
	const next = [...groups, group];
	if (outlineDepth(next) > maximumOutlineLevels) return { error: `Groups go up to ${maximumOutlineLevels} levels deep` };
	return { groups: next };
}

// runsOf splits keys (in order) where columns not among them sit between.
function runsOf(keys, position) {
	const runs = [];
	for (const key of keys) {
		const run = runs.at(-1);
		if (run && position.get(key) === position.get(run.at(-1)) + 1) run.push(key);
		else runs.push([key]);
	}
	return runs;
}

// ungroupColumns takes `keys` out of each one's innermost group, as the outline
// loses one level for them. A group left with a gap becomes one group per run
// on either side of it, and a group left empty goes. It returns { groups } or
// { error }.
export function ungroupColumns(groups, keys, order) {
	const position = positionsOf(order);
	const chosen = new Set(keys);
	const levels = levelsOf(groups);
	// Each chosen column leaves only its innermost group: one level of outline.
	const innermostOf = new Map();
	for (const key of chosen) {
		let innermost = null;
		for (const group of groups) {
			if (group.keys.includes(key) && (!innermost || levels.get(group.id) > levels.get(innermost.id))) innermost = group;
		}
		if (innermost) innermostOf.set(key, innermost.id);
	}
	if (!innermostOf.size) return { error: "Those columns are not in a group" };
	const affected = new Set(innermostOf.values());
	const next = groups.flatMap((group) => {
		if (!affected.has(group.id)) return [group];
		const left = group.keys.filter((key) => innermostOf.get(key) !== group.id);
		return runsOf(left, position).map((run, index) => ({ ...group, id: index ? newGroupId() : group.id, keys: run }));
	});
	return { groups: normalizeGroups(next, order) };
}

// withMovedColumn keeps groups as runs of neighbouring columns after `key` has
// moved to its place in `order`: it leaves the groups it no longer sits inside
// or beside, and joins the open groups whose columns now stand on both sides of it.
export function withMovedColumn(groups, order, key) {
	const position = positionsOf(order);
	const at = position.get(key);
	const next = groups.map((group) => {
		const rest = group.keys.filter((candidate) => candidate !== key);
		if (!rest.length) return group;
		const positions = rest.map((candidate) => position.get(candidate)).filter((value) => value !== undefined);
		const [low, high] = [Math.min(...positions), Math.max(...positions)];
		// A member stays when it lands inside or just beside the rest of its group.
		// A shown column does not join a collapsed group: it would stay in view
		// inside a group whose columns are hidden.
		const inside = group.keys.includes(key) ? at >= low - 1 && at <= high + 1 : !group.collapsed && at > low && at < high;
		return { ...group, keys: inOrder(inside ? [...rest, key] : rest, position) };
	});
	return normalizeGroups(next, order);
}

// inLayoutOrder puts each group's keys in the layout's order again.
export function inLayoutOrder(groups, order) {
	const position = positionsOf(order);
	return groups.map((group) => ({ ...group, keys: inOrder(group.keys, position) }));
}

// withCollapsed sets one group's state; withLevel shows the outline to `level`:
// groups at that level and deeper collapse, shallower ones expand. Level 1
// collapses everything; one more than the depth expands everything.
export const withCollapsed = (groups, id, collapsed) => groups.map((group) => (group.id === id ? { ...group, collapsed } : group));
export function withLevel(groups, level) {
	const levels = levelsOf(groups);
	return groups.map((group) => ({ ...group, collapsed: levels.get(group.id) >= level }));
}

// withShown expands the collapsed groups that hold any of `keys`, for columns
// shown by hand: a shown column's groups are open.
export const withShown = (groups, keys) => {
	const shown = new Set(keys);
	return groups.map((group) => (group.collapsed && group.keys.some((key) => shown.has(key)) ? { ...group, collapsed: false } : group));
};

export const collapsedKeys = (groups) => new Set(groups.filter((group) => group.collapsed).flatMap((group) => group.keys));

// hiddenAfter is the layout's hidden list once groups go from `before` to
// `after` states: a column newly in a collapsed group is hidden, a column that
// was in a collapsed group and is in none now is shown, and every other column
// keeps what it had. It returns null when that would hide every column.
export function hiddenAfter(before, after, hidden, order) {
	const was = collapsedKeys(before);
	const now = collapsedKeys(after);
	const hiddenSet = new Set(hidden);
	const next = order.filter((key) => now.has(key) || (hiddenSet.has(key) && !was.has(key)));
	return next.length >= order.length ? null : next;
}

// outlineMarks is what each shown column's heading draws: for every group that
// has the column, its level and whether the column starts or ends the group's
// run of shown columns; and the buttons: "−" on a shown, expanded group's last
// column, and "+" for a collapsed group whose outer groups are expanded, on the
// first shown column after it (or, at the end, the last one before it). Two
// buttons on one heading at one level and side take turns along it (`slot`).
// Returns Map key -> { bars: [{ level, start, end }], buttons: [{ id, level, collapsed, side, slot, label }] }.
export function outlineMarks(groups, shownKeys, order, labelOf = (key) => key) {
	const marks = new Map(shownKeys.map((key) => [key, { bars: [], buttons: [] }]));
	if (!groups.length) return marks;
	const levels = levelsOf(groups);
	const shownAt = new Map(shownKeys.map((key, index) => [key, index]));
	const position = positionsOf(order);
	const sets = groups.map((group) => new Set(group.keys));
	const collapsedAbove = (group, index) => groups.some((other, at) => at !== index && other.collapsed && other.keys.length > group.keys.length && holds(sets[at], group));
	const slots = new Map();
	const place = (host, button) => {
		const slotKey = `${host}|${button.level}|${button.side}`;
		const slot = slots.get(slotKey) || 0;
		slots.set(slotKey, slot + 1);
		marks.get(host).buttons.push({ ...button, slot });
	};
	groups.forEach((group, index) => {
		if (collapsedAbove(group, index)) return;
		const level = levels.get(group.id);
		const keys = inOrder(group.keys, position);
		const names = keys.slice(0, 3).map(labelOf);
		const summary = keys.length > 3 ? `${names.join(", ")} and ${keys.length - 3} more` : names.join(", ");
		if (!group.collapsed) {
			const visible = keys.filter((key) => shownAt.has(key)).sort((left, right) => shownAt.get(left) - shownAt.get(right));
			visible.forEach((key, at) => {
				const previous = visible[at - 1];
				const next = visible[at + 1];
				marks.get(key).bars.push({
					level,
					start: previous === undefined || shownAt.get(key) - shownAt.get(previous) !== 1,
					end: next === undefined || shownAt.get(next) - shownAt.get(key) !== 1,
				});
			});
			const last = visible.at(-1);
			if (last !== undefined) place(last, { id: group.id, level, collapsed: false, side: "end", label: `Collapse the group of ${summary}` });
			return;
		}
		const start = position.get(keys[0]);
		const end = position.get(keys.at(-1));
		const after = shownKeys.find((key) => position.get(key) > end);
		const before = shownKeys.findLast((key) => position.get(key) < start);
		const host = after ?? before;
		if (host !== undefined) place(host, { id: group.id, level, collapsed: true, side: after !== undefined ? "start" : "end", label: `Expand the group of ${summary}` });
	});
	return marks;
}
