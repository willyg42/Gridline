package desktop

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
)

// The desktop self-check (GRIDLINE_DESKTOP_SELF_TEST=1 on a desktop build)
// opens the real window, runs desktopSelfTestScript in the page and exits with
// the result, so CI can tell that a desktop build starts, serves the page and
// answers on the file bridge. The page reports through a bridge object that is
// bound only during the check.

// desktopSelfTestChecks must all pass for the check to succeed.
var desktopSelfTestChecks = []string{
	"page",      // the page and its File menu are there
	"api",       // the in-process server answers through the window
	"rows",      // the grid shows rows of the demo table
	"bridge",    // the file bridge answers
	"desktopUI", // the page noticed it is in the desktop window
}

// desktopSelfTestFileChecks must all pass when the check is started with a
// workbook file argument, the way a double-click starts the window.
var desktopSelfTestFileChecks = []string{
	"page",       // the page and its File menu are there
	"api",        // the in-process server answers through the window
	"openedFile", // the file's worksheet is shown and the window autosaves to it
	"bridge",     // the file bridge answers
}

// desktopSelfTestScript runs in the window and reports once, through
// window.go.desktop.DesktopSelfTest.Report.
const desktopSelfTestScript = `(async () => {
	const checks = {};
	let problem = "";
	const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	// Each wait is named, so a failure says how far the check got.
	const reached = [];
	const until = async (name, test, ms = 30000) => {
		const end = Date.now() + ms;
		while (Date.now() < end) {
			try { if (await test()) { reached.push(name); return true; } } catch {}
			await wait(200);
		}
		reached.push("timed out waiting for " + name);
		return false;
	};
	const bridgeAnswers = async () => {
		const files = window.go?.desktop?.DesktopFiles;
		const recent = await files.RecentWorkbooks();
		const current = await files.CurrentWorkbook();
		return Array.isArray(recent) && current !== null && typeof current === "object";
	};
	try {
		const $ = (id) => document.getElementById(id);
		checks.page = await until("the page", () => $("gridWrap") && $("fileMenuButton"));
		checks.api = await fetch("/api/v1/health").then((response) => response.ok, () => false);
		// Started with a workbook file: the page opens it (reloading once, which
		// starts this script again) and autosaves to it.
		const expected = await window.go.desktop.DesktopSelfTest.ExpectedWorkbook();
		if (expected) {
			checks.openedFile = await until("the file opened and bound for autosave",
				() => $("autosaveState").textContent === "Autosaving to " + expected && $("sheetTabs").textContent.includes("From file"));
			checks.bridge = await bridgeAnswers();
			await window.go.desktop.DesktopSelfTest.Report(JSON.stringify({ checks, problem, reached }));
			return;
		}
		// A fresh window opens on the welcome card: choose the demo data and
		// open its table the way a person would.
		await until("the welcome card or table picker", () => !$("welcome").hidden || !$("sourceSetup").hidden);
		if (!$("welcome").hidden) $("welcomeDemo").click();
		await until("the table picker", () => !$("sourceSetup").hidden);
		$("sourceSearchInput").value = "restaur";
		$("sourceSearchInput").dispatchEvent(new Event("input", { bubbles: true }));
		await until("the demo table in the search results", () => document.querySelector("#sourceSearchResults .source-result"));
		document.querySelector("#sourceSearchResults .source-result").click();
		await until("the demo table chosen", () => $("sourceTableSelect").value.includes("RESTAURANT_PERFORMANCE"));
		await until("the table's columns", () => $("openWorksheetButton").getAttribute("aria-disabled") !== "true");
		$("openWorksheetButton").click();
		checks.rows = await until("rows in the grid", () => document.querySelectorAll('#gridBody td[data-row="5"]').length > 0);
		checks.bridge = await bridgeAnswers();
		checks.desktopUI = await until("the desktop file controls", () => !document.getElementById("recentSection").hidden
			&& document.getElementById("savedStateText").textContent === "Not saved to a file", 10000);
	} catch (error) {
		problem = String(error && error.message || error);
	}
	await window.go.desktop.DesktopSelfTest.Report(JSON.stringify({ checks, problem, reached }));
})()`

// judgeDesktopSelfTest turns the page's report into nil (passed) or an error
// naming what failed. required lists the checks that must pass.
func judgeDesktopSelfTest(raw string, required []string) error {
	var report struct {
		Checks  map[string]bool `json:"checks"`
		Problem string          `json:"problem"`
		Reached []string        `json:"reached"`
	}
	if err := json.Unmarshal([]byte(raw), &report); err != nil {
		return fmt.Errorf("desktop self-check sent an unreadable report: %w", err)
	}
	var failed []string
	for _, name := range required {
		if !report.Checks[name] {
			failed = append(failed, name)
		}
	}
	sort.Strings(failed)
	trail := ""
	if len(report.Reached) > 0 {
		trail = " (steps: " + strings.Join(report.Reached, "; ") + ")"
	}
	switch {
	case report.Problem != "" && len(failed) > 0:
		return fmt.Errorf("desktop self-check failed (%s): %s%s", strings.Join(failed, ", "), report.Problem, trail)
	case report.Problem != "":
		return errors.New("desktop self-check failed: " + report.Problem + trail)
	case len(failed) > 0:
		return fmt.Errorf("desktop self-check failed: %s%s", strings.Join(failed, ", "), trail)
	}
	return nil
}
