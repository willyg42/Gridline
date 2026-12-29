// The bar above a pivot: what it is of on one line, with anything that changes
// how its numbers are to be read. The rest (the dates the data covers, what the
// totals cover) is folded behind Details.
import { elements } from "./elements.js";
import { showEmailOffer } from "./email-offer.js";

// Whether the details are open; kept from one pivot to the next, until reload.
let detailsOpen = false;

// bannerPart is one statement of the bar. `detail` says it is folded away.
// Statements are written with or without the dot that parts them.
export function bannerPart(text, detail = false) {
	const plain = String(text || "").replace(/^ · /, "").replace(/ ·$/, "");
	return plain ? [{ text: plain, detail }] : [];
}

function showDetails() {
	elements.pivotBannerText.classList?.toggle("details-open", detailsOpen);
	const button = elements.pivotBannerDetails;
	if (!button) return;
	button.setAttribute("aria-expanded", String(detailsOpen));
	button.textContent = detailsOpen ? "Hide details" : "Details";
}

// showBanner writes the bar. The dots belong to the statements after them, so
// a folded one goes with its own.
export function showBanner(parts) {
	elements.pivotBannerText.replaceChildren(...parts.map((part, index) => {
		const span = document.createElement("span");
		if (part.detail) span.className = "pivot-banner-detail";
		span.textContent = `${index ? " · " : ""}${part.text}`;
		return span;
	}));
	if (elements.pivotBannerDetails) elements.pivotBannerDetails.hidden = !parts.some((part) => part.detail);
	showDetails();
	showEmailOffer();
}

export function registerPivotBannerEvents() {
	elements.pivotBannerDetails?.addEventListener("click", () => {
		detailsOpen = !detailsOpen;
		showDetails();
	});
}
