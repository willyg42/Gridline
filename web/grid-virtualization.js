(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineVirtualGrid = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
	function calculateVirtualWindow({ rowCount, rowHeight, scrollTop, viewportHeight, overscan = 8, headerHeight = 0 }) {
		const count = Math.max(0, Math.floor(Number(rowCount) || 0));
		const height = Math.max(1, Number(rowHeight) || 1);
		if (count === 0) return { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
		const bodyScrollTop = Math.max(0, (Number(scrollTop) || 0) - Math.max(0, Number(headerHeight) || 0));
		const visibleStart = Math.floor(bodyScrollTop / height);
		const visibleEnd = Math.ceil((bodyScrollTop + Math.max(height, Number(viewportHeight) || height)) / height);
		const start = Math.max(0, visibleStart - overscan);
		const end = Math.min(count, visibleEnd + overscan);
		return {
			start,
			end,
			topSpacer: start * height,
			bottomSpacer: Math.max(0, (count - end) * height),
		};
	}

	function edgeNavigation({ scrollTop, scrollHeight, viewportHeight, direction, threshold = 96, hasPrevious, hasNext }) {
		const top = Math.max(0, Number(scrollTop) || 0);
		const remaining = Math.max(0, (Number(scrollHeight) || 0) - top - (Number(viewportHeight) || 0));
		if (direction === "up" && hasPrevious && top <= threshold) return "previous";
		if (direction === "down" && hasNext && remaining <= threshold) return "next";
		return "";
	}

	function updateRollingWindow(segments, candidate, direction, limit, rowHeight) {
		const pages = direction === "previous" ? [candidate, ...segments] : [...segments, candidate];
		let evicted = null;
		if (pages.length > limit) evicted = direction === "previous" ? pages.pop() : pages.shift();
		const addedRows = candidate.page.rows.length;
		const removedRows = evicted?.page.rows.length || 0;
		return {
			segments: pages,
			evicted,
			scrollAdjustment: direction === "previous" ? addedRows * rowHeight : -(removedRows * rowHeight),
			selectionShift: direction === "previous" ? addedRows : -removedRows,
		};
	}

	function calculateColumnWindow({ columns, scrollLeft, viewportWidth, reservedWidth = 202, overscanPixels = 320 }) {
		const normalized = (columns || []).map((column, index) => ({ index, width: Math.max(1, Number(column.width) || 1), pinned: Boolean(column.pinned) }));
		const pinnedIndices = normalized.filter((column) => column.pinned).map((column) => column.index);
		const unpinned = normalized.filter((column) => !column.pinned);
		const pinnedWidth = normalized.filter((column) => column.pinned).reduce((total, column) => total + column.width, 0);
		const availableWidth = Math.max(1, (Number(viewportWidth) || 1) - Math.max(0, Number(reservedWidth) || 0) - pinnedWidth);
		const start = Math.max(0, (Number(scrollLeft) || 0) - Math.max(0, Number(overscanPixels) || 0));
		const end = (Number(scrollLeft) || 0) + availableWidth + Math.max(0, Number(overscanPixels) || 0);
		let offset = 0;
		const visibleIndices = [];
		let leftSpacer = 0;
		let rightSpacer = 0;
		for (const column of unpinned) {
			const columnStart = offset;
			const columnEnd = offset + column.width;
			if (columnEnd > start && columnStart < end) visibleIndices.push(column.index);
			else if (columnEnd <= start) leftSpacer += column.width;
			else rightSpacer += column.width;
			offset = columnEnd;
		}
		return {
			pinnedIndices,
			visibleIndices,
			renderedIndices: [...pinnedIndices, ...visibleIndices],
			leftSpacer,
			rightSpacer,
			pinnedWidth,
			totalWidth: pinnedWidth + offset,
			signature: `${pinnedIndices.join(",")}|${visibleIndices.join(",")}|${leftSpacer}|${rightSpacer}`,
		};
	}

	return { calculateVirtualWindow, calculateColumnWindow, edgeNavigation, updateRollingWindow };
});
