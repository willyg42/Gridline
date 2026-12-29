// Email, beside a pivot and its chart: opens the schedule form for the pivot
// shown, as File › Scheduled exports and emails does. Where there are no
// schedules (File does not list them either) it is not offered.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";

// emailOffered says whether the pivot on screen can be emailed from here.
export const emailOffered = () => Boolean(state.pivotResult) && elements.scheduledExportsButton?.hidden === false;

// showEmailOffer shows or hides the pivot bar's button, with the bar and once
// it is known whether schedules run here.
export function showEmailOffer() {
	if (elements.pivotEmail) elements.pivotEmail.hidden = !emailOffered() || state.pivotStatus === "building";
}

export function registerEmailOffer() {
	elements.pivotEmail?.addEventListener("click", () => actions.emailPivot());
}
