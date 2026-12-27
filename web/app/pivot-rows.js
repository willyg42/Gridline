// Which rows a pivot shows, and what each says, for the two layouts: compact
// (every row field in one indented column) and tabular (a column per row field,
// with the labels repeated so the rows can be copied or sorted elsewhere).
// Subtotals sit on the group's own row at the top, or on a row after it.
// Pure functions; pivot-grid.js draws the result.

// groupToToggle is the group a key pressed on a row closes (shut) or opens,
// from the groups drawn, each { group, shut }: the one whose button is in the
// cell itself (`own`), else the innermost one the row is in. A group already
// closed passes the key on to the one around it, so pressing it again closes
// outwards. null when there is none.
export function groupToToggle(groups, path, shut, own = null) {
	const able = groups.filter((entry) => entry.shut !== shut);
	const mine = own && able.find((entry) => entry.group.key === own);
	if (mine) return mine.group;
	const holds = ({ group }) => group.path.length <= path.length && group.path.every((step, index) => step.value === path[index].value);
	return able.filter(holds).sort((left, right) => right.group.path.length - left.group.path.length)[0]?.group || null;
}

// keptCollapsed are the closed groups that stay closed when a pivot's row
// fields change from `before` to `after`: all those whose own fields are still
// the first ones, in the same order. keyParts gives a group key's values.
export function keptCollapsed(collapsed, before, after, keyParts = (key) => JSON.parse(key)) {
	let same = 0;
	while (same < before.length && before[same] === after[same]) same += 1;
	if (same === before.length && same === after.length) return new Set(collapsed);
	// A group needs a field below it to be a group.
	return new Set([...collapsed].filter((key) => keyParts(key).length <= Math.min(same, after.length - 1)));
}

// pivotRowPlan returns the rows in order. Each has the pivot node it is for, its
// kind ("leaf", "group" or "subtotal"), whether it shows values, and one label
// per label column: { text, level, toggle, drill }, where toggle is the group
// that the expand button there opens and closes.
export function pivotRowPlan(nodes, { tabular = false, subtotals = true, atBottom = false, collapsed = new Set(), depth = 1 } = {}) {
	const rows = [];
	// In a tabular pivot a group without a row of its own at the top puts its
	// expand button on its first row.
	let waiting = [];

	const push = (kind, chain, values) => {
		const node = chain.at(-1);
		const level = chain.length - 1;
		const ownText = kind === "subtotal" ? `${node.label} total` : node.label;
		const label = (text, at, toggle) => ({ text, level: at, toggle: toggle || null, drill: at === level && kind !== "subtotal" && !node.other });
		if (!tabular) {
			rows.push({ node, kind, values, labels: [label(ownText, level, kind === "group" ? node : null)] });
			return;
		}
		const labels = Array.from({ length: Math.max(depth, chain.length) }, (_, at) => {
			const owner = chain[at];
			if (!owner) return { text: "", level: at, toggle: null, drill: false };
			const toggle = (at === level && kind === "group") || waiting.includes(owner) ? owner : null;
			return label(at === level ? ownText : owner.label, at, toggle);
		});
		waiting = [];
		rows.push({ node, kind, values, labels });
	};

	const visit = (items, ancestors) => {
		for (const node of items) {
			const chain = [...ancestors, node];
			if (!node.children.length) {
				push("leaf", chain, true);
				continue;
			}
			const shut = collapsed.has(node.key);
			const totalAfter = subtotals && atBottom && !shut;
			if (shut || !tabular || (subtotals && !atBottom)) push("group", chain, subtotals && !totalAfter);
			else waiting.push(node);
			if (shut) continue;
			visit(node.children, chain);
			if (totalAfter) push("subtotal", chain, true);
		}
	};
	visit(nodes, []);
	return rows;
}
