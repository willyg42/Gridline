// SUBTOTAL(…) reads what the sheets show: another worksheet's rows with its
// search and filters, where every other read of them is as if unfiltered. As in
// a spreadsheet it also passes over the SUBTOTALs among the cells it reads, so
// a grand total does not count them twice. Reads happen while its arguments are
// worked out, so this says whether that is so now.
let reading = false;

export const inSubtotal = () => reading;

export const isSubtotal = (expression) => /^=\s*SUBTOTAL\s*\(/i.test(String(expression || ""));

function as(value, run) {
	const before = reading;
	reading = value;
	try {
		return run();
	} finally {
		reading = before;
	}
}

// asShown reads a SUBTOTAL's arguments, and asWritten works out a formula on
// the way, which is what it is whoever reads it.
export const asShown = (run) => as(true, run);
export const asWritten = (run) => as(false, run);
