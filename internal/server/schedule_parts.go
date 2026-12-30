package server

import (
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// What a schedule keeps of each of its parts (its own export, or a sheet of
// its pack) besides the export: the saved view it was made from, and what a
// restriction took out of it, so that can be put back long after.

// scheduleView is the saved view a part was made from: its id and name in the
// workbook, and a fingerprint of the view as it was then. All are the
// browser's own words; with them it can say whether that view, not whatever
// is on screen, has changed since.
type scheduleView struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Print string `json:"print"`
}

const maximumScheduleView = 60

// cleanView keeps a view only when it is whole.
func cleanView(view *scheduleView) *scheduleView {
	if view == nil || !originToken.MatchString(view.ID) || !originToken.MatchString(view.Print) {
		return nil
	}
	name := truncateRunes(model.PlainName(view.Name), maximumScheduleView)
	if name == "" {
		return nil
	}
	return &scheduleView{ID: view.ID, Name: name, Print: view.Print}
}

// leftOutColumn is a column a restriction took out, by its table.
type leftOutColumn struct {
	Source string `json:"source"`
	Column string `json:"column"`
}

// scheduleLeftOut is what a restriction took out of a part: the columns
// restricted, and the export as it was before the first of them. Whole says
// the whole part is held back, as nothing useful would be left of it.
type scheduleLeftOut struct {
	Columns     []leftOutColumn `json:"columns"`
	Whole       bool            `json:"whole,omitempty"`
	Request     exportRequest   `json:"request"`
	Fingerprint string          `json:"fingerprint,omitempty"`
}

func (out *scheduleLeftOut) held() bool { return out != nil && out.Whole }

// scheduleChange is a new export for one part of a schedule: the schedule's
// own when Sheet is nil, else that added sheet's.
type scheduleChange struct {
	Sheet       *int
	Export      exportRequest
	Fingerprint string
	// View is the saved view the new export is from; none clears the old one.
	View *scheduleView
	// LeftOut names a column a restriction takes out with this change, and
	// PutBack one that comes back. With neither, what was left out is settled.
	LeftOut *leftOutColumn
	Whole   bool
	PutBack *leftOutColumn
	// Name is the name suggested for the new export, for a schedule still
	// named as it was suggested.
	Name string
}

func (column leftOutColumn) same(other leftOutColumn) bool {
	return strings.EqualFold(column.Source, other.Source) && column.Column == other.Column
}

// changedPart is a part's export and origin once the change is made.
func changedPart(request exportRequest, origin scheduleOrigin, change scheduleChange) (exportRequest, scheduleOrigin) {
	var chosen []string
	if origin.LeftOut != nil {
		chosen = origin.LeftOut.Request.RestrictedChosen
	}
	switch {
	case change.LeftOut != nil:
		out := scheduleLeftOut{Request: request, Fingerprint: origin.Fingerprint, Whole: change.Whole}
		if before := origin.LeftOut; before != nil {
			out = *before
			out.Whole = before.Whole || change.Whole
		}
		if !slices.ContainsFunc(out.Columns, change.LeftOut.same) && len(out.Columns) < maximumRestrictedNamed {
			out.Columns = append(slices.Clone(out.Columns), *change.LeftOut)
		}
		origin.LeftOut = &out
		if change.Whole {
			// Kept as it was, to go again whole once the restriction is lifted.
			return request, origin
		}
	case change.PutBack != nil:
		if origin.LeftOut != nil {
			left := *origin.LeftOut
			left.Columns = slices.DeleteFunc(slices.Clone(left.Columns), change.PutBack.same)
			left.Whole = left.Whole && change.Whole
			origin.LeftOut = &left
			if len(left.Columns) == 0 {
				origin.LeftOut = nil
			}
			if left.Whole && origin.LeftOut != nil {
				return request, origin
			}
		}
	default:
		origin.LeftOut, origin.View = nil, change.View
	}
	origin.Fingerprint = change.Fingerprint
	change.Export.RestrictedChosen = stillChosen(change.Export, request.RestrictedChosen, chosen)
	return change.Export, origin
}

// sending is the schedule as a run writes it: without the parts held back.
// Its first sheet is then the first one left, and omitted names the others.
func (schedule exportSchedule) sending() exportSchedule {
	if !schedule.heldBack() {
		names := schedule.sheetNames()
		schedule.omitted = nil
		for index, part := range scheduleParts(schedule) {
			if part.leftOut.held() {
				schedule.omitted = append(schedule.omitted, names[index])
			}
		}
	}
	kept := slices.DeleteFunc(slices.Clone(schedule.Sheets), func(sheet scheduleSheet) bool { return sheet.LeftOut.held() })
	if schedule.LeftOut.held() && len(kept) > 0 {
		schedule.Request, schedule.Sheet, schedule.scheduleOrigin = kept[0].Request, kept[0].Name, kept[0].scheduleOrigin
		kept = kept[1:]
	}
	schedule.Sheets = kept
	return schedule
}

// omittedText is a message's line on the sheets a restriction holds back, by
// name only, or "" with none.
func omittedText(sheets []string) string {
	switch len(sheets) {
	case 0:
		return ""
	case 1:
		return "The sheet " + sheets[0] + " was left out because of a restricted column."
	}
	return "The sheets " + andList(sheets) + " were left out because of a restricted column."
}

// omittedLines are the same for the file's record.
func omittedLines(sheets []string) [][2]string {
	if len(sheets) == 0 {
		return nil
	}
	return [][2]string{{"Sheets left out", strings.Join(sheets, ", ") + ": because of a column restricted in the workbook"}}
}

// heldBack says that a restriction holds back every part: the schedule does not
// run until it is lifted. (Paused is a person's own choice.)
func (schedule exportSchedule) heldBack() bool {
	return schedule.LeftOut.held() && !slices.ContainsFunc(schedule.Sheets, func(sheet scheduleSheet) bool { return !sheet.LeftOut.held() })
}

// withRestriction notes a restriction on the export a part goes back to.
func (out *scheduleLeftOut) withRestriction(source string, restrict, lift []string) (*scheduleLeftOut, bool) {
	if out == nil {
		return nil, false
	}
	request, changed := out.Request.withRestriction(source, restrict, lift)
	if !changed {
		return out, false
	}
	next := *out
	next.Request = request
	return &next, true
}
