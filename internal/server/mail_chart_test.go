package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"log/slog"
	"math"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/http"
	"net/http/httptest"
	"net/mail"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// mimePart is one part of a parsed message, its parts within it.
type mimePart struct {
	kind   string
	header map[string]string
	body   []byte
	parts  []mimePart
}

// parseMIME reads a message's parts, nested multiparts and all, decoding
// quoted-printable and base64 bodies.
func parseMIME(t *testing.T, data []byte) mimePart {
	t.Helper()
	parsed, err := mail.ReadMessage(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	var read func(contentType, encoding string, body io.Reader, header map[string]string) mimePart
	read = func(contentType, encoding string, body io.Reader, header map[string]string) mimePart {
		kind, params, err := mime.ParseMediaType(contentType)
		if err != nil {
			t.Fatalf("content type %q: %v", contentType, err)
		}
		part := mimePart{kind: kind, header: header}
		if strings.HasPrefix(kind, "multipart/") {
			reader := multipart.NewReader(body, params["boundary"])
			for {
				next, err := reader.NextRawPart()
				if err == io.EOF {
					break
				}
				if err != nil {
					t.Fatal(err)
				}
				headers := map[string]string{}
				for key := range next.Header {
					headers[key] = next.Header.Get(key)
				}
				part.parts = append(part.parts, read(next.Header.Get("Content-Type"), next.Header.Get("Content-Transfer-Encoding"), next, headers))
			}
			return part
		}
		raw, _ := io.ReadAll(body)
		switch encoding {
		case "base64":
			part.body, err = base64.StdEncoding.DecodeString(strings.ReplaceAll(string(raw), "\r\n", ""))
			if err != nil {
				t.Fatal(err)
			}
		case "quoted-printable":
			part.body, _ = io.ReadAll(quotedprintable.NewReader(bytes.NewReader(raw)))
		default:
			part.body = raw
		}
		return part
	}
	return read(parsed.Header.Get("Content-Type"), "", parsed.Body, nil)
}

func barPivot() *model.SliceExportStream {
	return &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Revenue", Type: "currency"}, {Header: "Share", Type: "number", Format: "0.0%"}},
		Rows: [][]any{
			{"West <b>&</b> \"North\"", 1_250_000.0, 0.5},
			{"East", 750_000.0, 0.3},
			{"South", 500_000.0, 0.2},
			{totalCell{"Grand total"}, totalCell{2_500_000.0}, totalCell{1.0}},
		},
		Chart: &model.ExportChart{Type: "bar", Title: "Revenue by region", Category: 0, Series: []model.ExportChartSeries{{Name: "Revenue", Column: 1}}},
	}
}

func TestAChartIsPlannedFromThePivotRowsAsTheFileDrawsIt(t *testing.T) {
	plan := mailChartOf(barPivot())
	if plan == nil || plan.kind != "bar" || strings.Join(plan.categories, "|") != "West <b>&</b> \"North\"|East|South" {
		t.Fatalf("the rows above the total: %+v", plan)
	}
	if len(plan.series) != 1 || plan.series[0].values[0] != 1_250_000 || !plan.left.currency {
		t.Fatalf("one series of money: %+v", plan.series)
	}
	// Largest first when the chart on screen sorts, from the top for lying bars.
	laid := barPivot()
	laid.Rows[0][1], laid.Rows[2][1] = 100.0, 2_000_000.0
	laid.Chart.Type, laid.Chart.Sorted = "horizontal_bar", true
	if plan := mailChartOf(laid); plan == nil || plan.categories[0] != "South" || plan.series[0].values[0] != 2_000_000 {
		t.Fatalf("sorted, largest at the top: %+v", plan)
	}
	// A line over the bars, on its own axis at the right, and a target.
	laid = barPivot()
	target := 900_000.0
	laid.Chart.Series = append(laid.Chart.Series, model.ExportChartSeries{Name: "Share", Column: 2, Line: true})
	laid.Chart.Secondary, laid.Chart.Target = true, &target
	plan = mailChartOf(laid)
	if plan == nil || len(plan.series) != 3 || !plan.series[1].line || !plan.series[1].right || !plan.right.percent || !plan.series[2].dashed || plan.series[2].name != "Target $900K" {
		t.Fatalf("bars, a line at the right and the target: %+v", plan)
	}
	// The same row limit as the file: a line chart over days draws the latest 400.
	days := &model.SliceExportStream{Header: []model.ExportColumn{{Header: "Day", Type: "date"}, {Header: "Revenue", Type: "currency"}}, Chart: &model.ExportChart{Type: "line", Category: 0, Series: []model.ExportChartSeries{{Name: "Revenue", Column: 1}}}}
	start := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	for day := 0; day < 450; day++ {
		days.Rows = append(days.Rows, []any{start.AddDate(0, 0, day).Format("2006-01-02"), float64(day)})
	}
	plan = mailChartOf(days)
	if plan == nil || len(plan.categories) != chartCategoryLimit("line") || plan.series[0].values[0] != 50 || plan.categories[0] != "Feb 20, 2025" {
		t.Fatalf("the latest %d days: %d %v", chartCategoryLimit("line"), len(plan.categories), plan.categories[:1])
	}
	// A pie is left to the file; so is a pivot without a chart.
	laid = barPivot()
	laid.Chart.Type = "pie"
	if mailChartOf(laid) != nil || mailChartOf(&model.SliceExportStream{Header: barPivot().Header, Rows: barPivot().Rows}) != nil || mailChartOf(nil) != nil {
		t.Error("no picture of a pie, nor of a pivot without a chart")
	}
}

func TestAChartPictureIsABoundedPNG(t *testing.T) {
	for _, kind := range []string{"bar", "horizontal_bar", "stacked_bar", "line"} {
		laid := barPivot()
		laid.Chart.Type = kind
		laid.Chart.Series = append(laid.Chart.Series, model.ExportChartSeries{Name: "Share", Column: 2, Line: kind == "bar"})
		laid.Chart.Secondary = kind == "bar"
		data, err := mailChartPNG(mailChartOf(laid))
		if err != nil {
			t.Fatal(err)
		}
		picture, err := png.Decode(bytes.NewReader(data))
		if err != nil {
			t.Fatalf("%s: not a PNG: %v", kind, err)
		}
		if picture.Bounds() != image.Rect(0, 0, mailChartWidth*mailChartScale, mailChartHeight*mailChartScale) || len(data) > maximumMailChartBytes {
			t.Errorf("%s: %v, %d bytes", kind, picture.Bounds(), len(data))
		}
		// Something is drawn in the first series' colour.
		found := false
		for y := 0; y < mailChartHeight*mailChartScale && !found; y += 2 {
			for x := 0; x < mailChartWidth*mailChartScale && !found; x += 2 {
				r, g, b, _ := picture.At(x, y).RGBA()
				found = uint8(r>>8) == chartPaletteColours[""][0].R && uint8(g>>8) == chartPaletteColours[""][0].G && uint8(b>>8) == chartPaletteColours[""][0].B
			}
		}
		if !found {
			t.Errorf("%s: no bar or line drawn", kind)
		}
	}
}

func TestAChartAxisReadsInRoundedTicks(t *testing.T) {
	money := newValueScale(0, 2_450_000, true, axisKind{currency: true})
	var labels []string
	for _, tick := range money.ticks {
		labels = append(labels, money.label(tick))
	}
	if got := strings.Join(labels, " "); got != "$0 $1M $2M $3M" && got != "$0 $0.5M $1M $1.5M $2M $2.5M" {
		t.Errorf("money ticks: %s", got)
	}
	share := newValueScale(-0.04, 0.12, true, axisKind{percent: true})
	labels = labels[:0]
	for _, tick := range share.ticks {
		labels = append(labels, share.label(tick))
	}
	if got := strings.Join(labels, " "); got != "-5% 0% 5% 10% 15%" {
		t.Errorf("percent ticks: %s", got)
	}
	if got := newValueScale(0, 10, true, axisKind{}).label(2.5); got != "2.5" {
		t.Errorf("a step of 2.5: %s", got)
	}
	if niceStep(0) != 1 || niceStep(math.NaN()) != 1 || niceStep(0.3) != 0.5 || niceStep(1800) != 2000 {
		t.Error("nice steps")
	}
	// Labels thinned where they would run into each other.
	if labelStep(70, 13) != 8 || labelStep(40, 200) != 1 || labelStep(58, 71) != 1 || labelStep(250, 234) != 1 {
		t.Errorf("label steps: %d %d", labelStep(70, 13), labelStep(40, 200))
	}
}

func TestTheChartFontDrawsTheCharactersItKnows(t *testing.T) {
	if textWidth("", 10) != 0 || textWidth("il", 10) >= textWidth("mW", 10) || math.Abs(textWidth("Ab", 20)-2*textWidth("Ab", 10)) > 1e-9 {
		t.Error("widths")
	}
	same := func(a, b rune) bool { return reflect.DeepEqual(letterOf(a), letterOf(b)) }
	if !same('漢', '?') || same('A', '?') || same('…', '?') || same('é', '?') || same('é', 'e') || same('É', 'E') {
		t.Error("an unknown character is drawn as ?, an accented one with its accent")
	}
	// Every printable character but the space has strokes, within its height.
	for character := rune(0x20); character <= 0x7E; character++ {
		if _, ok := letterShapes[character]; !ok {
			t.Errorf("%q has no shape", character)
		}
	}
	for character, shape := range letters() {
		points := 0
		for _, stroke := range shape.strokes {
			points += len(stroke)
			for _, point := range stroke {
				if point.x < -2 || point.x > shape.width+2 || point.y < -4 || point.y > 14 {
					t.Errorf("%q leaves its place: %+v in %v", character, point, shape.width)
				}
			}
		}
		if (points == 0) != (character == ' ') {
			t.Errorf("%q has no strokes", character)
		}
	}
	if got := fitText("Revenue by restaurant", textWidth("Revenue…", 10), 10); got != "Revenue…" {
		t.Errorf("cut to fit: %q", got)
	}
	if lines, ok := wrapText("Harbor Point Kitchen", textWidth("Harbor Point", 10), 10, 2); !ok || strings.Join(lines, "|") != "Harbor Point|Kitchen" {
		t.Errorf("wrapped: %q %v", lines, ok)
	}
	if _, ok := wrapText("Uncharacteristically", 40, 10, 3); ok {
		t.Error("a word longer than the line does not fit")
	}
}

func TestAChartPictureNamesItsAxesAndValuesAsOnScreen(t *testing.T) {
	// The value on the axis at the right says so in the legend.
	laid := barPivot()
	laid.Chart.Series = append(laid.Chart.Series, model.ExportChartSeries{Name: "Share", Column: 2, Line: true})
	laid.Chart.Secondary, laid.Chart.Labels = true, true
	plan := mailChartOf(laid)
	if !plan.labels || legendName(plan.series[0]) != "Revenue" || legendName(plan.series[1]) != "Share (right axis)" {
		t.Errorf("legend: %q %q", legendName(plan.series[0]), legendName(plan.series[1]))
	}
	if got := strings.Join(valueLabels(plan.series[0]), " "); got != "$1.3M $750.0K $500.0K" {
		t.Errorf("money: %s", got)
	}
	if got := strings.Join(valueLabels(plan.series[1]), " "); got != "50.0% 30.0% 20.0%" {
		t.Errorf("shares: %s", got)
	}
	// Values too close for one decimal take more; a scaled format is kept.
	money := model.ExportColumn{Type: "currency"}
	if got := valueLabels(mailChartSeries{column: money, values: []float64{6_138_300_000_000, 6_138_200_000_000, math.NaN()}}); got[0] != "$6.1383T" || got[1] != "$6.1382T" || got[2] != "" {
		t.Errorf("close values: %q", got)
	}
	if got := shortValue(999_960, 1, axisKind{}); got != "1.0M" {
		t.Errorf("rounded up a unit: %s", got)
	}
	money.Format = `"$"#,##0.0,,"M"`
	if got := valueLabels(mailChartSeries{column: money, values: []float64{4_439_300_000}}); got[0] != "$4,439.3M" {
		t.Errorf("in millions: %q", got)
	}
}

func TestLongNamesUnderAChartStayWhole(t *testing.T) {
	regions := []string{"Northeast", "Southeast", "Midwest", "Mountain West"}
	if got := categoryTextOf(regions, 180, false); got.slanted || got.step != 1 || len(got.lines[3]) != 1 {
		t.Errorf("on one line: %+v", got)
	}
	if got := categoryTextOf(regions, 85, false); got.slanted || strings.Join(got.lines[3], "|") != "Mountain|West" || got.lines[0][0] != "Northeast" {
		t.Errorf("wrapped: %+v", got)
	}
	if got := categoryTextOf(regions, 40, false); !got.slanted || got.step != 1 || got.lines[3][0] != "Mountain West" {
		t.Errorf("slanted: %+v", got)
	}
	// Dates skip some instead.
	if got := categoryTextOf([]string{"Oct 19, 2025", "Oct 20, 2025"}, 30, true); got.slanted || got.step < 2 {
		t.Errorf("dates: %+v", got)
	}
}

func TestDataLabelsNeverRunIntoEachOther(t *testing.T) {
	labels := &chartLabels{right: 800}
	row := func(apart float64) ([]dataLabel, []chartBox) {
		var wanted []dataLabel
		var bars []chartBox
		for at := 0; at < 10; at++ {
			x := 50 + float64(at)*apart
			wanted = append(wanted, dataLabel{x: x, y: 200, lift: -13, text: "$950.0K"})
			bars = append(bars, chartBox{x - apart/2, 215, x + apart/2, 400})
		}
		return wanted, bars
	}
	wide := textWidth("$950.0K", chartLabelText)
	for _, test := range []struct {
		apart  float64
		drawn  int
		lifted bool
	}{{wide + 5, 10, false}, {wide*0.6 + 3, 10, true}, {wide * 0.2, 0, false}} {
		labels.placed = nil
		labels.placeBars(row(test.apart))
		if len(labels.placed) != test.drawn || (test.drawn > 0 && (labels.placed[1].y < 200) != test.lifted) {
			t.Errorf("%.0f apart: %d drawn: %+v", test.apart, len(labels.placed), labels.placed)
		}
	}
}

func TestAMessageWithAChartShowsItInItsBody(t *testing.T) {
	picture, err := mailChartPNG(mailChartOf(barPivot()))
	if err != nil {
		t.Fatal(err)
	}
	message := mailMessage{
		Subject:     "Weekly",
		Text:        "Weekly, written by Gridline.\n\nWritten: 3 rows.\n\nGrand total\n  Revenue <b>&</b> \"x\": $2,500,000.00\n",
		Charts:      []mailChartImage{{Title: "Revenue <script>", PNG: picture}},
		ChartsAfter: 1,
		FileName:    "Weekly.xlsx",
		File:        []byte("PK\x03\x04 sheet"),
	}
	data, err := message.build("reports@example.com", []string{"ana@example.com"}, time.Date(2026, 12, 28, 7, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if len(data) > len(picture)*2+4096 {
		t.Errorf("the picture is sent once: %d bytes for a %d-byte picture", len(data), len(picture))
	}
	root := parseMIME(t, data)
	if root.kind != "multipart/mixed" || len(root.parts) != 2 {
		t.Fatalf("the body and the file: %+v", root)
	}
	body, file := root.parts[0], root.parts[1]
	if body.kind != "multipart/alternative" || len(body.parts) != 2 || body.parts[0].kind != "text/plain" || body.parts[1].kind != "multipart/related" {
		t.Fatalf("the text, or a page with the chart: %s %d", body.kind, len(body.parts))
	}
	if !strings.Contains(string(body.parts[0].body), "Revenue <b>&</b> \"x\": $2,500,000.00") {
		t.Errorf("the text as it is: %q", body.parts[0].body)
	}
	related := body.parts[1]
	if len(related.parts) != 2 || related.parts[0].kind != "text/html" || related.parts[1].kind != "image/png" {
		t.Fatalf("the page and its picture: %+v", related.parts)
	}
	page, image := string(related.parts[0].body), related.parts[1]
	id := strings.Trim(image.header["Content-Id"], "<>")
	if id == "" || !strings.Contains(page, `src="cid:`+id+`"`) {
		t.Errorf("the page shows the picture by its Content-ID %q: %s", id, page)
	}
	if strings.Contains(page, "<b>") || strings.Contains(page, "<script>") || !strings.Contains(page, "Revenue &lt;b&gt;&amp;&lt;/b&gt; &#34;x&#34;") || !strings.Contains(page, `alt="Chart: Revenue &lt;script&gt;"`) {
		t.Errorf("every name escaped: %s", page)
	}
	if strings.Contains(page, "http://") || strings.Contains(page, "https://") {
		t.Errorf("nothing loaded from elsewhere: %s", page)
	}
	// After the first paragraph, above the numbers.
	if at, numbers := strings.Index(page, "<img"), strings.Index(page, "Written: 3 rows"); at < strings.Index(page, "written by Gridline") || at > numbers {
		t.Errorf("the chart after the opening line: %s", page)
	}
	decoded, err := png.Decode(bytes.NewReader(image.body))
	if err != nil || decoded.Bounds().Dx() != mailChartWidth*mailChartScale || decoded.Bounds().Dy() != mailChartHeight*mailChartScale {
		t.Fatalf("the picture is a %dx%d PNG: %v", mailChartWidth, mailChartHeight, err)
	}
	if !strings.HasPrefix(image.header["Content-Disposition"], "inline") {
		t.Errorf("shown in the message, not as a file: %v", image.header)
	}
	if file.header["Content-Disposition"] == "" || string(file.body) != "PK\x03\x04 sheet" {
		t.Errorf("the file attached: %v %q", file.header, file.body)
	}
	// Without a chart the message stays plain text and its file.
	message.Charts = nil
	data, _ = message.build("reports@example.com", []string{"ana@example.com"}, time.Now())
	plain := parseMIME(t, data)
	if len(plain.parts) != 2 || plain.parts[0].kind != "text/plain" || strings.Contains(string(data), "image/png") || strings.Contains(string(data), "text/html") {
		t.Errorf("no picture, no page: %+v", plain.parts)
	}
}

func TestAScheduleOnlySendsChartsItsFileDraws(t *testing.T) {
	app := identityApp()
	charted := sheetHeadline{laid: barPivot()}
	plain := sheetHeadline{laid: &model.SliceExportStream{Header: barPivot().Header, Rows: barPivot().Rows}}
	if charts := app.mailCharts(exportSchedule{Name: "Weekly"}, scheduleRun{File: "Weekly.csv", Headlines: []sheetHeadline{charted}}); charts != nil {
		t.Error("a CSV file has no chart, so its message has none")
	}
	if charts := app.mailCharts(exportSchedule{Name: "Weekly"}, scheduleRun{File: "Weekly.xlsx", Headlines: []sheetHeadline{plain, {}}}); charts != nil {
		t.Error("no chart in the file, none in the message")
	}
	many := make([]sheetHeadline, maximumMailCharts+2)
	for at := range many {
		many[at] = charted
	}
	if charts := app.mailCharts(exportSchedule{Name: "Weekly"}, scheduleRun{File: "Weekly.xlsx", Headlines: many}); len(charts) != maximumMailCharts || charts[0].Title != "Revenue by region" {
		t.Errorf("at most %d charts: %d", maximumMailCharts, len(charts))
	}
}

// marketing (rounds 23 to 26): the Monday email had no chart in its body.
func TestAScheduledPivotEmailShowsItsChart(t *testing.T) {
	server := startFakeMailServer(t)
	dir := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), filepath.Join(dir, "Scheduled exports")), WithMailServer(filepath.Join(dir, "mail.json"), nil))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	if saved := send(http.MethodPut, "/api/v1/mail-server", `{"host":"127.0.0.1","port":`+strconv.Itoa(server.port())+`,"security":"none","from":"reports@example.com"}`); saved.Code != http.StatusOK {
		t.Fatalf("settings: %d %s", saved.Code, saved.Body.String())
	}
	pivot := `{"source":"` + demoSource + `","search":"","filters":[],"rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500}`
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Regions","every":"day","at":"07:00","emailTo":["ana@example.com"],"export":{"format":"xlsx","pivot":`+pivot+`,"pivotOptions":{"values":[{"measure":0}],"chart":{"type":"bar","title":"Sales by region","value":0,"labels":true}}}}`)
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("created: %d %v", created.Code, err)
	}
	send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
	var messages []string
	for deadline := time.Now().Add(30 * time.Second); time.Now().Before(deadline) && len(messages) == 0; time.Sleep(50 * time.Millisecond) {
		_, _, _, messages = server.received()
	}
	if len(messages) != 1 {
		t.Fatalf("one message: %d", len(messages))
	}
	root := parseMIME(t, []byte(messages[0]))
	if len(root.parts) != 2 || root.parts[0].kind != "multipart/alternative" {
		t.Fatalf("the body with its chart, and the file: %+v", root)
	}
	related := root.parts[0].parts[1]
	if len(related.parts) != 2 || related.parts[1].kind != "image/png" || !strings.Contains(string(related.parts[0].body), `alt="Chart: Sales by region"`) {
		t.Fatalf("the chart in the page: %+v", related.parts)
	}
	if _, err := png.Decode(bytes.NewReader(related.parts[1].body)); err != nil {
		t.Fatalf("a PNG: %v", err)
	}
}
