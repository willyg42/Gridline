package server

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Table rules restrict a column of a source table for every person, workbook,
// pivot, file, schedule and report sheet that reads the table through this
// server (internal/model/table_rules.go). Only the providers enforce them, by
// reading without the column; this file keeps the rules, says who may change
// them, and applies them to what a file says of itself.

const (
	// ruleRefresh is how long rules read from the repository are used before
	// they are read again, so another instance's change takes effect.
	ruleRefresh = 5 * time.Second
	// ruleStale is how long the rules last read are used while they cannot be
	// read again. After that nothing is read from any table.
	ruleStale     = 2 * time.Minute
	ruleWriteWait = 10 * time.Second
	// maximumRestrictedRules bounds the columns restricted of one table.
	maximumRestrictedRules = 100
	// maximumRuleReason bounds the reason a steward gives, in characters.
	maximumRuleReason = 200
)

type tableRules struct {
	repository model.TableRuleRepository
	// stewards may set and lift rules where people are told apart. On a local
	// run the person at the computer may.
	stewards []string
	logger   *slog.Logger
	now      func() time.Time

	mu      sync.Mutex
	changes []model.TableRuleChange
	read    time.Time // when changes were last read; zero before the first time
	asked   time.Time // when a read was last tried
	failed  error     // why that try did not work, or nil
}

func newTableRules(repository model.TableRuleRepository, stewards []string) *tableRules {
	return &tableRules{repository: repository, stewards: stewards, logger: slog.Default(), now: time.Now}
}

// WithTableRules keeps the table rules in repository; stewards are who may
// change them where each caller is verified. The runtime closes the repository.
func WithTableRules(repository model.TableRuleRepository, stewards []string) RuntimeOption {
	return func(app *application) { app.rules = newTableRules(repository, stewards) }
}

// WithLocalTableRules keeps a local run's table rules in the file at path (in
// memory when it is "").
func WithLocalTableRules(path string) RuntimeOption {
	return WithTableRules(&fileRuleRepository{path: path}, nil)
}

// DefaultTableRulesPath is where a local run keeps its table rules, beside the
// saved connections.
func DefaultTableRulesPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Gridline", "table-rules.jsonl"), nil
}

// ParseStewards reads GRIDLINE_STEWARDS, written as GRIDLINE_AUDIT_REVIEWERS is.
func ParseStewards(text string) ([]string, error) {
	names, err := ParseReviewers(text)
	if err != nil {
		return nil, errors.New(strings.Replace(err.Error(), "GRIDLINE_AUDIT_REVIEWERS", "GRIDLINE_STEWARDS", 1))
	}
	return names, nil
}

// all are the changes as last read, reading them again when that is old.
func (rules *tableRules) all() ([]model.TableRuleChange, error) {
	rules.mu.Lock()
	defer rules.mu.Unlock()
	now := rules.now()
	if !rules.asked.IsZero() && now.Sub(rules.asked) < ruleRefresh {
		if !rules.read.IsZero() && now.Sub(rules.read) < ruleStale {
			return rules.changes, nil
		}
		if rules.failed != nil {
			return nil, rules.failed
		}
	}
	rules.asked = now
	ctx, cancel := context.WithTimeout(context.Background(), ruleWriteWait)
	defer cancel()
	changes, err := rules.repository.Changes(ctx)
	rules.failed = err
	if err != nil {
		rules.logger.Error("the table rules cannot be read", "error", err)
		if !rules.read.IsZero() && now.Sub(rules.read) < ruleStale {
			return rules.changes, nil
		}
		return nil, err
	}
	rules.changes, rules.read = changes, now
	return changes, nil
}

// sameSource compares table identifiers as the catalog writes them.
func sameSource(a, b string) bool { return strings.EqualFold(a, b) }

// restricted are the changes that stand restricted, of one table or ("") of all,
// in the order they were made.
func (rules *tableRules) restricted(source string) ([]model.TableRuleChange, error) {
	changes, err := rules.all()
	if err != nil {
		return nil, err
	}
	var out []model.TableRuleChange
	for _, change := range changes {
		if source != "" && !sameSource(change.Source, source) {
			continue
		}
		out = slices.DeleteFunc(out, func(each model.TableRuleChange) bool {
			return sameSource(each.Source, change.Source) && strings.EqualFold(each.Column, change.Column)
		})
		if change.Restricted {
			out = append(out, change)
		}
	}
	return out, nil
}

// Withheld implements model.TableRules.
func (rules *tableRules) Withheld(source string) ([]model.WithheldColumn, error) {
	if source == "" {
		return nil, nil
	}
	restricted, err := rules.restricted(source)
	if err != nil {
		return nil, err
	}
	out := make([]model.WithheldColumn, 0, len(restricted))
	for _, rule := range restricted {
		out = append(out, model.WithheldColumn{Key: rule.Column, Label: rule.Label})
	}
	return out, nil
}

// stamp changes when the rules do, to key answers held in memory by.
func (rules *tableRules) stamp() string {
	if rules == nil {
		return ""
	}
	changes, err := rules.all()
	if err != nil {
		return "unread"
	}
	if len(changes) == 0 {
		return ""
	}
	return strconv.Itoa(len(changes)) + "@" + strconv.FormatInt(changes[len(changes)-1].At.UnixNano(), 36)
}

// refresh reads the changes now: a rule is not set or lifted on what may
// already have been changed elsewhere.
func (rules *tableRules) refresh() error {
	rules.mu.Lock()
	rules.asked = time.Time{}
	rules.mu.Unlock()
	if _, err := rules.all(); err != nil {
		return err
	}
	rules.mu.Lock()
	defer rules.mu.Unlock()
	return rules.failed
}

func (rules *tableRules) add(ctx context.Context, change model.TableRuleChange) error {
	ctx, cancel := context.WithTimeout(ctx, ruleWriteWait)
	defer cancel()
	if err := rules.repository.Append(ctx, change); err != nil {
		return err
	}
	rules.mu.Lock()
	defer rules.mu.Unlock()
	rules.changes = append(slices.Clone(rules.changes), change)
	rules.asked = time.Time{}
	return nil
}

// governed is provider keeping to the rules. A provider that cannot is refused
// once there is any rule to keep.
func (app application) governed(provider model.TableProvider) (model.TableProvider, error) {
	if app.rules == nil || provider == nil {
		return provider, nil
	}
	if governable, ok := provider.(model.Governable); ok {
		return governable.GovernedBy(app.rules), nil
	}
	if restricted, err := app.rules.restricted(""); err != nil || len(restricted) > 0 {
		return nil, errors.New("this data provider cannot keep the table rules")
	}
	return provider, nil
}

// mayChangeRules says whether the person may set and lift table rules: a
// steward where people are told apart, and the person at the computer on a
// local run. A deployment that runs everyone as one identity has nobody to ask.
func (app application) mayChangeRules(ctx context.Context) bool {
	switch {
	case app.rules == nil:
		return false
	case app.callers != nil:
		return slices.Contains(app.rules.stewards, principalFrom(ctx).ID)
	}
	return !app.supportManaged
}

// ruleExport is a file's ticket as the table rules leave it: the restricted
// columns and what is built from them are out of its list of columns, and its
// record says so. The providers enforce the rules whatever a ticket says; a
// pivot, sort or filter that reads one is refused by them.
func (app application) ruleExport(ticket model.ExportTicket) (model.ExportTicket, error) {
	if app.rules == nil {
		return ticket, nil
	}
	source := ticket.Spec.Source
	if ticket.Pivot != nil {
		source = ticket.Pivot.Source
	}
	w, err := model.WithholdingOf(app.rulesOrNil(), source)
	if err != nil || !w.Any() {
		return ticket, err
	}
	columns, err := app.rules.Withheld(source)
	if err != nil {
		return ticket, err
	}
	ticket.ForEveryone = app.forEveryone(source)
	ticket.RestrictedColumns = slices.Clone(ticket.RestrictedColumns)
	for _, column := range columns {
		if !slices.Contains(ticket.RestrictedColumns, column.Key) {
			ticket.RestrictedColumns = append(ticket.RestrictedColumns, column.Key)
		}
	}
	if ticket.Pivot != nil {
		return ticket, nil
	}
	if len(ticket.Spec.Columns) > 0 {
		ticket.Spec, _, err = w.Query(ticket.Spec, nil)
	} else {
		ticket.Spec.CalculatedColumns, _ = w.Calculated(ticket.Spec.CalculatedColumns)
	}
	return ticket, err
}

// ruledOut are the keys a view of spec goes without: the restricted columns
// of its table and the calculated columns built from them. The browser shows
// none of them, rather than work one out from values it was not given.
func (app application) ruledOut(spec model.QuerySpec) ([]string, error) {
	if app.rules == nil {
		return nil, nil
	}
	columns, err := app.rules.Withheld(spec.Source)
	if err != nil || len(columns) == 0 {
		return nil, err
	}
	out := make([]string, 0, len(columns))
	for _, column := range columns {
		out = append(out, column.Key)
	}
	kept, _ := model.NewWithholding(columns).Calculated(spec.CalculatedColumns)
	for _, column := range spec.CalculatedColumns {
		if !slices.ContainsFunc(kept, func(each model.CalculatedColumnSpec) bool { return each.Key == column.Key }) {
			out = append(out, column.Key)
		}
	}
	return out, nil
}

// sayRuledOut names on a page what ruledOut takes out of it. A page whose
// rules cannot be read is not given.
func (app application) sayRuledOut(page model.QueryPage, spec model.QuerySpec, err error) (model.QueryPage, error) {
	if err != nil {
		return page, err
	}
	page.Restricted, err = app.ruledOut(spec)
	if err != nil {
		return model.QueryPage{}, model.ShownError{Message: "The table's rules could not be read; try again shortly"}
	}
	return page, nil
}

// ruleReport restricts, in a report sheet, the columns its tables' rules do.
func (app application) ruleReport(report *sheetReport) (*sheetReport, error) {
	if app.rules == nil || report == nil {
		return report, nil
	}
	out := *report
	out.Tables = slices.Clone(report.Tables)
	for index, table := range out.Tables {
		columns, err := app.rules.Withheld(table.Source)
		if err != nil {
			return nil, model.ShownError{Message: "the table's rules could not be read"}
		}
		table.Restricted = slices.Clone(table.Restricted)
		for _, column := range columns {
			if !slices.Contains(table.Restricted, column.Key) {
				table.Restricted = append(table.Restricted, column.Key)
			}
		}
		out.Tables[index] = table
	}
	out.Pivots = slices.Clone(report.Pivots)
	for index, pivot := range out.Pivots {
		columns, err := app.rules.Withheld(pivot.Spec.Source)
		if err != nil {
			return nil, model.ShownError{Message: "the table's rules could not be read"}
		}
		pivot.Restricted = slices.Clone(pivot.Restricted)
		for _, column := range columns {
			if !slices.Contains(pivot.Restricted, column.Key) {
				pivot.Restricted = append(pivot.Restricted, column.Key)
			}
		}
		out.Pivots[index] = pivot
	}
	return &out, nil
}

// ruleMark names one restriction, as a prepared file records it.
func ruleMark(rule model.TableRuleChange) string {
	return strings.ToLower(rule.Source) + "\x1f" + strings.ToLower(rule.Column)
}

// rulesInForce are the marks of every restriction there is now.
func (app application) rulesInForce() ([]string, error) {
	if app.rules == nil {
		return nil, nil
	}
	restricted, err := app.rules.restricted("")
	if err != nil {
		return nil, model.ShownError{Message: "The table's rules could not be read; try again shortly"}
	}
	marks := make([]string, 0, len(restricted))
	for _, rule := range restricted {
		marks = append(marks, ruleMark(rule))
	}
	return marks, nil
}

// tableText is a table's name, or a formula, as it is compared to find the
// tables a formula reads.
var tableText = strings.NewReplacer(`"`, "", `\`, "", " ", "")

// readsTable says whether a definition may read the table: its own, or one a
// formula looks up, whose name the formula holds. One that names no table of
// its own may read any.
func readsTable(spec model.QuerySpec, source string) bool {
	name := strings.ToLower(tableText.Replace(source))
	if spec.Source == "" || strings.ToLower(tableText.Replace(spec.Source)) == name {
		return true
	}
	return slices.ContainsFunc(spec.CalculatedColumns, func(column model.CalculatedColumnSpec) bool {
		return strings.Contains(strings.ToLower(tableText.Replace(column.Expression)), name)
	})
}

// stagedStillAllowed refuses a prepared file whose tables had a column
// restricted since it was made. It goes by what the server recorded then and
// what the definition reads, never by what the browser said of it.
func (app application) stagedStillAllowed(job model.StagedExport) error {
	if app.rules == nil {
		return nil
	}
	restricted, err := app.rules.restricted("")
	if err != nil {
		return model.ShownError{Message: "The table's rules could not be read; try again shortly"}
	}
	for _, rule := range restricted {
		if !slices.Contains(job.RulesAtStart, ruleMark(rule)) && readsTable(job.Spec, rule.Source) {
			label := rule.Label
			if label == "" {
				label = rule.Column
			}
			return model.ShownError{Message: "This file was prepared before " + label + " was restricted for everyone, so it cannot be downloaded. Start the export again"}
		}
	}
	return nil
}

// ---- HTTP ---------------------------------------------------------------------

type tableRuleView struct {
	Column     string    `json:"column"`
	Label      string    `json:"label"`
	By         string    `json:"by,omitempty"`
	At         time.Time `json:"at"`
	Restricted bool      `json:"restricted"`
	Reason     string    `json:"reason,omitempty"`
}

type tableRulesPage struct {
	// Available says this server keeps table rules.
	Available  bool            `json:"available"`
	MayChange  bool            `json:"mayChange"`
	Restricted []tableRuleView `json:"restricted"`
	// History is every change to the table's rules, newest first.
	History []tableRuleView `json:"history,omitempty"`
	// ShowsReasons is set where a reason given is read here.
	ShowsReasons bool `json:"showsReasons,omitempty"`
}

const maximumRuleHistory = 100

func ruleView(change model.TableRuleChange) tableRuleView {
	label := change.Label
	if label == "" {
		label = change.Column
	}
	return tableRuleView{Column: change.Column, Label: label, By: change.By, At: change.At, Restricted: change.Restricted, Reason: change.Reason}
}

func (app application) writeTableRules(w http.ResponseWriter, r *http.Request, source string) {
	page := tableRulesPage{Restricted: []tableRuleView{}}
	if app.rules != nil && source != "" {
		restricted, err := app.rules.restricted(source)
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the table rules cannot be read right now; try again shortly"})
			return
		}
		for _, change := range restricted {
			page.Restricted = append(page.Restricted, ruleView(change))
		}
		changes, _ := app.rules.all()
		for index := len(changes) - 1; index >= 0 && len(page.History) < maximumRuleHistory; index-- {
			if sameSource(changes[index].Source, source) {
				page.History = append(page.History, ruleView(changes[index]))
			}
		}
	}
	page.Available, page.MayChange = app.rules != nil, app.mayChangeRules(r.Context())
	// With no audit log the app is the one place a reason can be read; with one,
	// it is for whoever reviews that.
	page.ShowsReasons = app.audit == nil
	if !page.ShowsReasons {
		for _, views := range [][]tableRuleView{page.Restricted, page.History} {
			for index := range views {
				views[index].Reason = ""
			}
		}
	}
	writeJSON(w, http.StatusOK, page)
}

func (app application) handleGetTableRules(w http.ResponseWriter, r *http.Request) {
	app.writeTableRules(w, r, r.URL.Query().Get("source"))
}

func (app application) handleSetTableRule(w http.ResponseWriter, r *http.Request) {
	refuse := func(status int, message string) { writeJSON(w, status, map[string]string{"error": message}) }
	if app.rules == nil {
		refuse(http.StatusNotFound, "this server keeps no table rules")
		return
	}
	if !app.mayChangeRules(r.Context()) {
		refuse(http.StatusForbidden, "only a data steward named by whoever runs Gridline here can change what is restricted for everyone")
		return
	}
	var request struct {
		Source     string `json:"source"`
		Column     string `json:"column"`
		Restricted bool   `json:"restricted"`
		// Reason is what a steward may give for a restriction, for the audit log.
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&request); err != nil || request.Source == "" || request.Column == "" || len(request.Source) > 800 || len(request.Column) > 300 {
		refuse(http.StatusBadRequest, "name the table and the column")
		return
	}
	err := app.rules.refresh()
	var restricted []model.TableRuleChange
	if err == nil {
		restricted, err = app.rules.restricted(request.Source)
	}
	if err != nil {
		refuse(http.StatusServiceUnavailable, "the table rules cannot be read right now, so this was not done")
		return
	}
	at := slices.IndexFunc(restricted, func(rule model.TableRuleChange) bool { return strings.EqualFold(rule.Column, request.Column) })
	change := model.TableRuleChange{Source: request.Source, Column: request.Column, Restricted: request.Restricted, By: principalFrom(r.Context()).ID, At: app.rules.now().UTC().Truncate(time.Microsecond)}
	if request.Restricted {
		if at >= 0 {
			app.writeTableRules(w, r, request.Source)
			return
		}
		provider, err := app.providerFor(r.Context())
		if err != nil {
			app.writeProviderError(w, "connect", err)
			return
		}
		catalog, ok := provider.(model.SourceCatalog)
		if !ok {
			refuse(http.StatusNotFound, "this data has no columns to restrict")
			return
		}
		columns, err := catalog.SourceColumns(r.Context(), request.Source)
		if err != nil {
			app.writeProviderError(w, "source columns", err)
			return
		}
		index := slices.IndexFunc(columns, func(column model.Column) bool { return column.Key == request.Column })
		switch {
		case index < 0:
			refuse(http.StatusBadRequest, "that table has no such column")
			return
		case len(columns) == 1:
			refuse(http.StatusBadRequest, "the last column of a table cannot be restricted")
			return
		case len(restricted) >= maximumRestrictedRules:
			refuse(http.StatusBadRequest, "too many columns of this table are restricted already")
			return
		}
		change.Label = columns[index].Label
	} else {
		if at < 0 {
			app.writeTableRules(w, r, request.Source)
			return
		}
		change.Column, change.Label = restricted[at].Column, restricted[at].Label
	}
	event := model.AuditEvent{Action: model.AuditRestrict, Source: change.Source, Columns: []string{change.Column}, Detail: "For everyone, in every workbook (table rule)", Person: change.By}
	if reason := model.PlainName(strings.TrimSpace(request.Reason)); request.Restricted && reason != "" {
		change.Reason = string([]rune(reason)[:min(len([]rune(reason)), maximumRuleReason)])
		event.Detail += ". Reason given: " + change.Reason
	}
	if !request.Restricted {
		// Lifting gives data out, so it is not done unless it can be logged.
		event.Action = model.AuditLift
		if !app.auditFirst(w, r, event) {
			return
		}
	}
	if err := app.rules.add(r.Context(), change); err != nil {
		app.logger.Error("store a table rule", "error", err)
		if !request.Restricted {
			app.auditNotDone(r, event)
		}
		refuse(http.StatusServiceUnavailable, "the table rule could not be saved, so nothing has changed")
		return
	}
	if request.Restricted && app.audit != nil {
		app.audit.later(event)
	}
	app.logger.Info("table rule changed", "person", change.By, "source", change.Source, "column", change.Column, "restricted", change.Restricted)
	if app.aggregates != nil {
		app.aggregates.reset()
	}
	app.writeTableRules(w, r, request.Source)
}

// ---- A file, or memory --------------------------------------------------------

// fileRuleRepository keeps the changes in a file with one a line, or in memory
// when path is "".
type fileRuleRepository struct {
	mu      sync.Mutex
	path    string
	changes []model.TableRuleChange
}

func (repository *fileRuleRepository) Changes(context.Context) ([]model.TableRuleChange, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if repository.path == "" {
		return slices.Clone(repository.changes), nil
	}
	file, err := os.Open(repository.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var changes []model.TableRuleChange
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 64<<10), 1<<20)
	for scanner.Scan() {
		if len(strings.TrimSpace(scanner.Text())) == 0 {
			continue
		}
		var change model.TableRuleChange
		// A rule that cannot be read might be a restriction: none is assumed
		// lifted, so the whole file is refused.
		if err := json.Unmarshal(scanner.Bytes(), &change); err != nil || change.Source == "" || change.Column == "" {
			return nil, errors.New("the table rules file has a line that cannot be read: " + repository.path)
		}
		changes = append(changes, change)
	}
	return changes, scanner.Err()
}

func (repository *fileRuleRepository) Append(_ context.Context, change model.TableRuleChange) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if repository.path == "" {
		repository.changes = append(repository.changes, change)
		return nil
	}
	line, err := json.Marshal(change)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(repository.path), 0o700); err != nil {
		return err
	}
	file, err := os.OpenFile(repository.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = file.Write(append(line, '\n'))
	return errors.Join(err, file.Close())
}

type ruleStampKey struct{}

// stamped marks a request with the rules as they are when it starts, so what
// it holds in memory is never taken for an answer under later ones.
func (app application) stamped(ctx context.Context) context.Context {
	if app.rules == nil {
		return ctx
	}
	return context.WithValue(ctx, ruleStampKey{}, app.rules.stamp())
}

// cacheOwner is whose, and under which rules, an answer held in memory is.
func (app application) cacheOwner(ctx context.Context) string {
	stamp, ok := ctx.Value(ruleStampKey{}).(string)
	if !ok {
		stamp = app.rules.stamp()
	}
	return ownerFrom(ctx) + stamp
}

// rulePivot refuses a pivot that reads a restricted column, when it is saved
// or asked for, rather than only when it runs.
func (app application) rulePivot(spec model.PivotSpec) error {
	w, err := model.WithholdingOf(app.rulesOrNil(), spec.Source)
	if err != nil || !w.Any() {
		return err
	}
	_, w = w.Calculated(spec.CalculatedColumns)
	fields := append(append([]string{}, spec.Rows...), spec.Columns...)
	filters := append(append([]model.Filter{}, spec.Filters...), spec.PivotFilters...)
	for _, measure := range spec.Measures {
		fields = append(fields, measure.Column, measure.Denominator, measure.TimeColumn)
		if measure.When != nil {
			filters = append(filters, *measure.When)
		}
	}
	if err := w.Check(fields...); err != nil {
		return err
	}
	return w.CheckFilters(filters)
}

// rulesOrNil is the rules as model.TableRules, nil (not a nil pointer in an
// interface) when there are none.
func (app application) rulesOrNil() model.TableRules {
	if app.rules == nil {
		return nil
	}
	return app.rules
}
