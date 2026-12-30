// Custom sort orders: a column's values in the order they are to sort, such as
// Low, Mid, High. An order is kept with the column in the worksheet's column
// layout, so it is saved with the workbook, and is the same on every worksheet
// of the table. An order of no values says "A to Z as usual" for a column of
// weekday or month names, which otherwise sort as the calendar runs.
import { calendarOrder, orderValuesWith } from "./globals.js";
import { state } from "./state.js";

export const maximumOrderValues = 100;
const textTypes = ["text", "status"];

// orderableColumn says whether a column can be given an order of its values.
export const orderableColumn = (column) => Boolean(column && textTypes.includes(column.type) && column.sortable !== false);

// orderOf is the order given to a column: a list, empty for "as usual", or
// undefined for none. A restricted column's is not given out.
export function orderOf(layout, key) {
	if (layout?.restricted?.includes(key)) return undefined;
	return layout?.sortOrders?.[key];
}

export const hasCustomOrder = (layout, key) => Boolean(orderOf(layout, key)?.length);

// sortOrdersEntry is what a request carries for the columns `keys`: nothing
// when none of them has an order. With `plain`, a column set to sort as usual
// is named too.
export function sortOrdersEntry(layout, keys, { plain = false } = {}) {
	const orders = [...new Set(keys)].filter((key) => key && !String(key).includes("@"))
		.map((column) => ({ column, values: orderOf(layout, column) }))
		.filter((order) => order.values && (plain || order.values.length))
		.slice(0, 8);
	return orders.length ? { sortOrders: orders.map(({ column, values }) => ({ column, values: [...values] })) } : {};
}

// withSortOrder is a layout with a column's order set, or removed when `values`
// is undefined.
export function withSortOrder(layout, key, values) {
	const sortOrders = { ...(layout?.sortOrders || {}) };
	if (values === undefined) delete sortOrders[key];
	else sortOrders[key] = values.slice(0, maximumOrderValues);
	const next = { ...layout, sortOrders };
	if (!Object.keys(sortOrders).length) delete next.sortOrders;
	return next;
}

// setSortOrder gives a column its order on every worksheet that shows this
// table.
export function setSortOrder(key, values) {
	state.columnLayout = withSortOrder(state.columnLayout, key, values);
	for (const worksheet of state.worksheets || []) {
		for (const table of worksheet.objects || []) {
			if (table.type === "connectedTable" && table.source === state.source) table.columnLayout = withSortOrder(table.columnLayout, key, values);
		}
	}
}

// recogniseCalendar gives a text column whose rows on screen are all weekdays or
// months the calendar's order, the first time it is sorted, and says whether it
// did.
export function recogniseCalendar(column) {
	if (!orderableColumn(column) || orderOf(state.columnLayout, column.key) !== undefined) return false;
	const values = (state.page?.rows || []).map((row) => row[column.key]).filter((value) => value !== null && value !== undefined);
	const order = values.every((value) => typeof value === "string") ? calendarOrder(values) : null;
	if (!order) return false;
	setSortOrder(column.key, order);
	return true;
}

// orderSignature changes when any order does.
export const orderSignature = () => JSON.stringify(state.columnLayout?.sortOrders || {});

// The pivot's rows and columns follow the orders too.
orderValuesWith((field) => orderOf(state.columnLayout, field));
