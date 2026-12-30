package server

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Under a pivot that hides small groups, a scheduled sheet gives nothing by a
// condition, and a value of the pivot only where the pivot shows that value
// with its own limit, whatever limit the schedule has been told of since.
func TestAScheduleGivesNoFigureThePivotHides(t *testing.T) {
	// The rows of each department and site: d1 at s1 is hidden below 3.
	fixed := [2][4]int{{20, 8, 3, 1}, {4, 5, 20, 5}}
	random := rand.New(rand.NewPCG(1, 2))
	given, hidden := 0, 0
	for round := range 120 {
		counts, below := fixed, 3
		if round > 0 {
			below = 2 + random.IntN(10)
			for dept := range counts {
				for site := range counts[dept] {
					counts[dept][site] = random.IntN(14)
					if random.IntN(6) == 0 {
						counts[dept][site] += 30
					}
				}
			}
			counts[0][0]++
		}
		sizes := map[[3]string]int{}
		for dept := range counts {
			for site, count := range counts[dept] {
				if count > 0 {
					sizes[[3]string{fmt.Sprint("d", dept), fmt.Sprint("s", site), "A"}] = count
				}
			}
		}
		app := payApp(people(sizes))
		spec := model.PivotSpec{Source: peopleSource, Rows: []string{"dept"}, Columns: []string{"site"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "salary"}}, Limit: 5000, HideSmall: &model.PivotSmallGroups{Below: below}}
		shown, _ := postPivot(t, app, spec)
		key := model.AggregateColumnKey(spec.Measures[0])
		onScreen := map[string]any{}
		for _, part := range []model.AggregateResult{shown.Leaf, shown.RowTotals, shown.ColumnTotals, shown.GrandTotal} {
			for _, row := range part.Rows {
				onScreen[fmt.Sprint(row["dept"], row["site"])] = row[key]
			}
		}

		formulas := []string{
			formulaCell("A1", `=SUMIFS(People!D:D,People!A:A,"d1",People!B:B,"s1")`),
			formulaCell("A2", `=COUNTIFS(People!A:A,"d1")`),
			formulaCell("A3", `=AVERAGEIFS(People!D:D,People!A:A,"d1",People!B:B,"s1")`),
		}
		wanted := map[string]string{}
		at := 1
		ask := func(dept, site string) {
			pairs, screen := "", map[string]any{"dept": nil, "site": nil}
			if dept != "" {
				pairs += `,"dept","` + dept + `"`
				screen["dept"] = dept
			}
			if site != "" {
				pairs += `,"site","` + site + `"`
				screen["site"] = site
			}
			cell := fmt.Sprint("B", at)
			at++
			formulas = append(formulas, formulaCell(cell, `=GETPIVOTDATA("Pay",Pivot!A1`+pairs+`)`))
			wanted[cell] = fmt.Sprint(screen["dept"], screen["site"])
		}
		ask("", "")
		for dept := range 2 {
			ask(fmt.Sprint("d", dept), "")
			for site := range 4 {
				ask(fmt.Sprint("d", dept), fmt.Sprint("s", site))
			}
		}
		for site := range 4 {
			ask("", fmt.Sprint("s", site))
		}
		table := fmt.Sprintf(`{"sheet":"People","source":%q,"columns":["dept","site","grade","salary"],"hidesSmallGroups":true,"hideBelow":%d}`, peopleSource, below)
		report := reportOfCells(strings.Join(formulas, ","), table)
		encoded, _ := json.Marshal(spec)
		var held model.PivotSpec
		if err := json.Unmarshal(encoded, &held); err != nil {
			t.Fatal(err)
		}
		report.Pivots = []reportPivot{{Sheet: "Pivot", Spec: held, HideBelow: below,
			Fields: []reportPivotField{{Dimension: "dept", Names: []string{"dept"}}, {Dimension: "site", Names: []string{"site"}}},
			Values: []reportPivotValue{{Names: []string{"Pay"}, Measure: 0}}}}
		// What the schedules are told since: the sheets' limit, or another.
		for _, noted := range []int{below, 2 + random.IntN(10)} {
			told, _ := report.withSmallGroupsHidden(peopleSource, noted)
			plan, err := planReport(told, false)
			if err != nil {
				t.Fatal(err)
			}
			run, err := workOutWith(context.Background(), app.provider.(model.TotalsProvider), plan, app.reportPivotReader(time.Now()))
			if err != nil {
				t.Fatal(err)
			}
			for _, cell := range []string{"A1", "A2", "A3"} {
				if withheld, ok := seen(run, cell).(reportRestricted); !ok || !withheld.hidden {
					t.Fatalf("round %d, below %d: %s gives %v", round, below, cell, seen(run, cell))
				}
			}
			for cell, group := range wanted {
				switch value := seen(run, cell).(type) {
				case float64:
					on, ok := numericValue(onScreen[group])
					if !ok || on != value {
						t.Fatalf("round %d, counts %v below %d told %d: %s gives %v, the pivot shows %v", round, counts, below, noted, group, value, onScreen[group])
					}
					given++
				case reportRestricted:
					hidden++
				}
			}
			if round == 0 {
				if value := seen(run, "B9"); wanted["B9"] != "d1s1" {
					t.Fatalf("B9 is %s", wanted["B9"])
				} else if _, ok := value.(reportRestricted); !ok {
					t.Fatalf("d1 at s1, told %d: %v", noted, value)
				}
			}
		}
	}
	if given == 0 || hidden == 0 {
		t.Fatalf("given %d, hidden %d: the test proves nothing", given, hidden)
	}
}
