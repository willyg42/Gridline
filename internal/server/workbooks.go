package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// Workbooks saved on the server (docs/workbook-repository-design.md). They are
// offered only in a hosted deployment that verifies each caller, so every
// workbook has a real owner. The content is stored as the browser sends it,
// after a shape check; nothing in it is run here.

const (
	workbookMaxBytes      = 8 << 20
	workbookMaxNameRunes  = 120
	workbookMaxPerOwner   = 500
	workbookKeepVersions  = 100
	workbookVersionEvery  = 10 * time.Minute
	workbookTrashFor      = 30 * 24 * time.Hour
	workbookFileFormat    = "gridline-workbook"
	workbooksUnavailable  = "workbooks are unavailable right now; try again shortly"
	workbookNotFound      = "workbook not found"
	workbooksNotAvailable = "workbooks are not saved on this server"
)

// workbookStore holds the repository and the background sweep that empties
// the trash.
type workbookStore struct {
	repository model.WorkbookRepository
	logger     *slog.Logger
	now        func() time.Time
	started    sync.Once
	closed     sync.Once
	stop       chan struct{}

	mu sync.Mutex
	// opened is when each person last read each workbook shared with them.
	opened map[string]time.Time
}

// sharedOpenAgain is how long reading a shared workbook again is still the
// same opening: the page reads it twice as it opens, and once as it reloads.
const sharedOpenAgain = 5 * time.Minute

// opensShared says whether somebody reading what is named by `what` (a
// workbook, or a version of it) opens it, and is not still reading it.
func (store *workbookStore) opensShared(person, what string) bool {
	store.mu.Lock()
	defer store.mu.Unlock()
	now := store.now()
	for key, at := range store.opened {
		if now.Sub(at) >= sharedOpenAgain {
			delete(store.opened, key)
		}
	}
	key := person + "\n" + what
	if _, reading := store.opened[key]; reading {
		return false
	}
	store.opened[key] = now
	return true
}

func newWorkbookStore(repository model.WorkbookRepository) *workbookStore {
	return &workbookStore{repository: repository, logger: slog.Default(), now: time.Now, stop: make(chan struct{}), opened: map[string]time.Time{}}
}

// startSweeper deletes workbooks that have been in the trash longer than
// workbookTrashFor. Every instance runs it, so cleanup does not depend on any
// one instance.
func (store *workbookStore) startSweeper(every time.Duration) {
	store.started.Do(func() {
		go func() {
			ticker := time.NewTicker(every)
			defer ticker.Stop()
			for {
				select {
				case <-store.stop:
					return
				case <-ticker.C:
					store.sweep()
				}
			}
		}()
	})
}

func (store *workbookStore) sweep() {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if _, err := store.repository.DeleteTrashed(ctx, store.now().UTC().Add(-workbookTrashFor)); err != nil {
		store.logger.Error("empty the workbook trash", "error", err)
	}
}

// Close stops the sweeper.
func (store *workbookStore) Close() {
	store.closed.Do(func() { close(store.stop) })
}

// workbookRole is what the caller may do with a workbook.
type workbookRole string

const (
	workbookOwner  workbookRole = "owner"
	workbookViewer workbookRole = "viewer"
)

// open returns a workbook the person may see, and their role. A workbook they
// may not see, or one in the trash, is reported as not found.
func (store *workbookStore) open(ctx context.Context, id, person string) (model.Workbook, workbookRole, bool, error) {
	if !validOpaqueID(id) {
		return model.Workbook{}, "", false, nil
	}
	workbook, found, err := store.repository.Get(ctx, id)
	if err != nil || !found || workbook.DeletedAt != nil {
		return model.Workbook{}, "", false, err
	}
	if workbook.Owner == person {
		return workbook, workbookOwner, true, nil
	}
	shared, err := store.repository.SharedWith(ctx, id, person)
	if err != nil || !shared {
		return model.Workbook{}, "", false, err
	}
	return workbook, workbookViewer, true, nil
}

func validOpaqueID(id string) bool {
	if len(id) != 32 {
		return false
	}
	_, err := hex.DecodeString(id)
	return err == nil
}

func newOpaqueID() (string, error) {
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

// workbookContent checks that raw is a workbook file and returns it compacted.
// The browser checks the workbook itself when it opens it.
func workbookContent(raw json.RawMessage) (string, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return "", errors.New("the workbook is missing")
	}
	var envelope struct {
		Format   string          `json:"format"`
		Version  json.Number     `json:"version"`
		Workbook json.RawMessage `json:"workbook"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return "", errors.New("the workbook is not valid")
	}
	version, err := envelope.Version.Int64()
	if envelope.Format != workbookFileFormat || err != nil || version < 1 {
		return "", errors.New("the workbook is not valid")
	}
	if trimmed := bytes.TrimSpace(envelope.Workbook); len(trimmed) == 0 || trimmed[0] != '{' {
		return "", errors.New("the workbook is not valid")
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, raw); err != nil {
		return "", errors.New("the workbook is not valid")
	}
	if compact.Len() > workbookMaxBytes {
		return "", errors.New("this workbook is larger than 8 MB; save it to a file instead")
	}
	return compact.String(), nil
}

// workbookName trims a name and checks its length and characters.
func workbookName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", errors.New("give the workbook a name")
	}
	if utf8.RuneCountInString(name) > workbookMaxNameRunes {
		return "", errors.New("the workbook name is longer than 120 characters")
	}
	if strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return "", errors.New("the workbook name contains characters that are not allowed")
	}
	return name, nil
}

type workbookSummaryResponse struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Owner     string `json:"owner"`
	Role      string `json:"role"`
	Revision  int64  `json:"revision"`
	UpdatedAt string `json:"updatedAt"`
	UpdatedBy string `json:"updatedBy"`
}

type workbookResponse struct {
	workbookSummaryResponse
	Content json.RawMessage `json:"content"`
}

func summaryOf(workbook model.Workbook, role workbookRole) workbookSummaryResponse {
	return workbookSummaryResponse{
		ID: workbook.ID, Name: workbook.Name, Owner: workbook.Owner, Role: string(role), Revision: workbook.Revision,
		UpdatedAt: workbook.UpdatedAt.UTC().Format(time.RFC3339), UpdatedBy: workbook.UpdatedBy,
	}
}

// workbooksFor returns the store, or writes 404 when this server does not keep
// workbooks.
func (app application) workbooksFor(w http.ResponseWriter) *workbookStore {
	if app.workbooks == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbooksNotAvailable})
	}
	return app.workbooks
}

func (app application) workbookFailed(w http.ResponseWriter, operation string, err error) {
	app.logger.Error("workbook request failed", "operation", operation, "error", err)
	writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": workbooksUnavailable})
}

func (app application) handleListWorkbooks(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	person := principalFrom(r.Context()).ID
	owned, err := store.repository.ListOwned(r.Context(), person)
	if err != nil {
		app.workbookFailed(w, "list", err)
		return
	}
	shared, err := store.repository.ListShared(r.Context(), person)
	if err != nil {
		app.workbookFailed(w, "list", err)
		return
	}
	list := make([]workbookSummaryResponse, 0, len(owned)+len(shared))
	for _, workbook := range owned {
		list = append(list, summaryOf(workbook, workbookOwner))
	}
	for _, workbook := range shared {
		// A workbook someone shares with its own owner is listed once.
		if workbook.Owner != person {
			list = append(list, summaryOf(workbook, workbookViewer))
		}
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].UpdatedAt > list[j].UpdatedAt })
	writeJSON(w, http.StatusOK, map[string]any{"workbooks": list})
}

// sharePeople checks and tidies the people a workbook is shared with: trimmed,
// without duplicates (ignoring case) or the owner, at most MaxWorkbookShares.
func sharePeople(people []string, owner string) ([]string, error) {
	var tidy []string
	seen := map[string]bool{}
	for _, person := range people {
		person = strings.TrimSpace(person)
		if person == "" {
			continue
		}
		if utf8.RuneCountInString(person) > 255 || strings.IndexFunc(person, unicode.IsControl) >= 0 {
			return nil, fmt.Errorf("%q is not a Snowflake user name", person)
		}
		key := strings.ToUpper(person)
		if seen[key] || strings.EqualFold(person, owner) {
			continue
		}
		seen[key] = true
		tidy = append(tidy, person)
	}
	if len(tidy) > model.MaxWorkbookShares {
		return nil, fmt.Errorf("a workbook can be shared with at most %d people", model.MaxWorkbookShares)
	}
	sort.Strings(tidy)
	return tidy, nil
}

// unknownPeopleAsked is how many added names are looked for at once.
const unknownPeopleAsked = 20

// unknownPeople are those of `people` a workbook is not shared with yet whom
// nobody here has been: they have saved no workbook, are in no event of the
// audit log, and have not signed in since this server started. It answers for
// names the owner typed only; whom the server knows is not listed to anyone.
func (app application) unknownPeople(ctx context.Context, id string, people []string) ([]string, error) {
	before, err := app.workbooks.repository.Shares(ctx, id)
	if err != nil {
		return nil, err
	}
	var unknown []string
	asked := 0
	for _, person := range people {
		if slices.ContainsFunc(before, func(each string) bool { return strings.EqualFold(each, person) }) {
			continue
		}
		if asked++; asked > unknownPeopleAsked {
			break
		}
		known, err := app.hasUsed(ctx, person)
		if err != nil {
			return nil, err
		}
		if !known {
			unknown = append(unknown, person)
		}
	}
	return unknown, nil
}

// hasUsed says whether somebody of that name has used Gridline here.
func (app application) hasUsed(ctx context.Context, person string) (bool, error) {
	if slices.ContainsFunc(app.demoPeople, func(each DemoPerson) bool { return strings.EqualFold(each.Name, person) }) || app.callers.hasSeen(person) {
		return true, nil
	}
	names := []string{person}
	if upper := strings.ToUpper(person); upper != person {
		// A user name without quotes is in capitals.
		names = append(names, upper)
	}
	for _, name := range names {
		if owned, err := app.workbooks.repository.ListOwned(ctx, name); err != nil || len(owned) > 0 {
			return err == nil, err
		}
		if app.audit == nil {
			continue
		}
		if events, err := app.audit.repository.List(ctx, model.AuditFilter{Only: name, Limit: 1}); err != nil || len(events) > 0 {
			return err == nil, err
		}
	}
	return false, nil
}

func (app application) handleWorkbookShares(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	person := principalFrom(r.Context()).ID
	id := r.PathValue("id")
	workbook, role, found, err := store.open(r.Context(), id, person)
	if err != nil {
		app.workbookFailed(w, "open", err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	if role != workbookOwner {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only the owner can see or change who this workbook is shared with"})
		return
	}
	if r.Method == http.MethodPut {
		var request struct {
			People []string `json:"people"`
			// Ask answers with the names nobody here has used, instead of
			// sharing, when there are any among those added.
			Ask bool `json:"ask"`
		}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
		if err := decoder.Decode(&request); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid share request"})
			return
		}
		people, err := sharePeople(request.People, person)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if request.Ask {
			unknown, err := app.unknownPeople(r.Context(), id, people)
			if err != nil {
				app.workbookFailed(w, "look for the people shared with", err)
				return
			}
			if len(unknown) > 0 {
				writeJSON(w, http.StatusOK, map[string]any{"unknown": unknown})
				return
			}
		}
		event, widens, err := app.shareEvent(r.Context(), workbook, people)
		if err != nil {
			app.workbookFailed(w, "read shares", err)
			return
		}
		if widens && !app.auditFirst(w, r, event) {
			return
		}
		changed, err := store.repository.SetShares(r.Context(), id, person, people, store.now().UTC())
		if err == nil && changed && !widens && event.Action != "" {
			app.audit.later(event)
		} else if widens && (err != nil || !changed) {
			app.auditNotDone(r, event)
		}
		if err != nil {
			app.workbookFailed(w, "share", err)
			return
		}
		if !changed {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
			return
		}
	}
	people, err := store.repository.Shares(r.Context(), id)
	if err != nil {
		app.workbookFailed(w, "read shares", err)
		return
	}
	if people == nil {
		people = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"people": people})
}

func decodeWorkbookRequest(w http.ResponseWriter, r *http.Request, into any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, workbookMaxBytes+64<<10))
	if err := decoder.Decode(into); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "this workbook is larger than 8 MB; save it to a file instead"})
			return false
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid workbook request"})
		return false
	}
	return true
}

func (app application) handleCreateWorkbook(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	var request struct {
		Name    string          `json:"name"`
		Content json.RawMessage `json:"content"`
	}
	if !decodeWorkbookRequest(w, r, &request) {
		return
	}
	name, err := workbookName(request.Name)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	content, err := workbookContent(request.Content)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	id, err := newOpaqueID()
	if err != nil {
		app.workbookFailed(w, "create id", err)
		return
	}
	versionID, err := newOpaqueID()
	if err != nil {
		app.workbookFailed(w, "create id", err)
		return
	}
	person := principalFrom(r.Context()).ID
	now := store.now().UTC()
	workbook := model.Workbook{
		ID: id, Owner: person, Name: name, Revision: 1, Content: content,
		CreatedAt: now, UpdatedAt: now, UpdatedBy: person, VersionedAt: now,
	}
	first := model.WorkbookVersion{WorkbookID: id, ID: versionID, Revision: 1, SavedAt: now, SavedBy: person, Kind: model.WorkbookSaveKind, Content: content}
	if err := store.repository.Create(r.Context(), workbook, first, workbookMaxPerOwner); err != nil {
		if errors.Is(err, model.ErrWorkbookCapacity) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
			return
		}
		app.workbookFailed(w, "create", err)
		return
	}
	writeJSON(w, http.StatusCreated, summaryOf(workbook, workbookOwner))
}

func (app application) handleGetWorkbook(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	workbook, role, found, err := store.open(r.Context(), r.PathValue("id"), principalFrom(r.Context()).ID)
	if err != nil {
		app.workbookFailed(w, "open", err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	writeJSON(w, http.StatusOK, workbookResponse{workbookSummaryResponse: summaryOf(workbook, role), Content: json.RawMessage(workbook.Content)})
	// Reading is recorded, never refused for the log's sake.
	if person := principalFrom(r.Context()).ID; role == workbookViewer && store.opensShared(person, workbook.ID) {
		app.audit.later(sharedOpenEvent(person, workbook, ""))
	}
}

func (app application) handleSaveWorkbook(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	var request struct {
		BaseRevision int64           `json:"baseRevision"`
		Name         string          `json:"name"`
		Kind         string          `json:"kind"`
		Content      json.RawMessage `json:"content"`
	}
	if !decodeWorkbookRequest(w, r, &request) {
		return
	}
	kind := request.Kind
	if kind == "" {
		kind = model.WorkbookSaveKind
	}
	if kind != model.WorkbookSaveKind && kind != model.WorkbookAutosaveKind {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "kind must be save or autosave"})
		return
	}
	name := ""
	if strings.TrimSpace(request.Name) != "" {
		checked, err := workbookName(request.Name)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		name = checked
	}
	content, err := workbookContent(request.Content)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	person := principalFrom(r.Context()).ID
	id := r.PathValue("id")
	current, role, found, err := store.open(r.Context(), id, person)
	if err != nil {
		app.workbookFailed(w, "open", err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	if role != workbookOwner {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only the owner can change this workbook"})
		return
	}
	now := store.now().UTC()
	save := model.WorkbookSave{ID: id, Owner: person, BaseRevision: request.BaseRevision, Name: name, Content: content, At: now, By: person}
	if kind == model.WorkbookSaveKind || now.Sub(current.VersionedAt) >= workbookVersionEvery {
		versionID, err := newOpaqueID()
		if err != nil {
			app.workbookFailed(w, "create id", err)
			return
		}
		save.Version = &model.WorkbookVersion{WorkbookID: id, ID: versionID, Revision: request.BaseRevision + 1, SavedAt: now, SavedBy: person, Kind: kind, Content: content}
	}
	revision, found, err := store.repository.Save(r.Context(), save, workbookKeepVersions)
	if errors.Is(err, model.ErrWorkbookConflict) {
		app.writeWorkbookConflict(w, r.Context(), store, id, person)
		return
	}
	if err != nil {
		app.workbookFailed(w, "save", err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	saved := current
	saved.Revision, saved.UpdatedAt, saved.UpdatedBy = revision, now, person
	if name != "" {
		saved.Name = name
	}
	writeJSON(w, http.StatusOK, summaryOf(saved, workbookOwner))
}

// writeWorkbookConflict reports who saved the workbook since the caller opened
// it, so the browser can offer to reload or save a copy.
func (app application) writeWorkbookConflict(w http.ResponseWriter, ctx context.Context, store *workbookStore, id, person string) {
	response := map[string]any{"error": model.ErrWorkbookConflict.Error()}
	if latest, role, found, err := store.open(ctx, id, person); err == nil && found {
		response["workbook"] = summaryOf(latest, role)
	}
	writeJSON(w, http.StatusConflict, response)
}

func (app application) handleDeleteWorkbook(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	person := principalFrom(r.Context()).ID
	id := r.PathValue("id")
	workbook, role, found, err := store.open(r.Context(), id, person)
	if err != nil {
		app.workbookFailed(w, "open", err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	if role != workbookOwner {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only the owner can delete this workbook"})
		return
	}
	event := workbookEvent(model.AuditWorkbookDelete, workbook, "Moved to the trash")
	if !app.auditFirst(w, r, event) {
		return
	}
	trashed, err := store.repository.Trash(r.Context(), id, person, store.now().UTC())
	if err != nil || !trashed {
		app.auditNotDone(r, event)
	}
	if err != nil {
		app.workbookFailed(w, "delete", err)
		return
	}
	if !trashed {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type trashedWorkbookResponse struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	DeletedAt string `json:"deletedAt"`
	// DeleteAfter is when the trash sweep removes it for good.
	DeleteAfter string `json:"deleteAfter"`
}

func (app application) handleListTrashedWorkbooks(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	trashed, err := store.repository.ListTrashed(r.Context(), principalFrom(r.Context()).ID)
	if err != nil {
		app.workbookFailed(w, "list trash", err)
		return
	}
	list := make([]trashedWorkbookResponse, 0, len(trashed))
	for _, workbook := range trashed {
		if workbook.DeletedAt == nil {
			continue
		}
		list = append(list, trashedWorkbookResponse{
			ID: workbook.ID, Name: workbook.Name,
			DeletedAt:   workbook.DeletedAt.UTC().Format(time.RFC3339),
			DeleteAfter: workbook.DeletedAt.UTC().Add(workbookTrashFor).Format(time.RFC3339),
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"workbooks": list})
}

// handleUntrashWorkbook takes one of the caller's workbooks out of the trash.
// Only the owner's own trash is searched, so anyone else gets 404.
func (app application) handleUntrashWorkbook(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	person := principalFrom(r.Context()).ID
	id := r.PathValue("id")
	if !validOpaqueID(id) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	// Taken out of the trash it is shared again with whomever it was, so this
	// is logged first; only the owner's own trash is looked in.
	event := model.AuditEvent{Action: model.AuditWorkbookBack, SubjectID: id, Detail: "Out of the trash"}
	if app.audit != nil {
		workbook, found, err := store.repository.Get(r.Context(), id)
		if err != nil {
			app.workbookFailed(w, "restore", err)
			return
		}
		if !found || workbook.Owner != person || workbook.DeletedAt == nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
			return
		}
		event.Subject = workbook.Name
		if event.People, err = store.repository.Shares(r.Context(), id); err != nil {
			app.workbookFailed(w, "restore", err)
			return
		}
		if !app.auditFirst(w, r, event) {
			return
		}
	}
	restored, err := store.repository.Untrash(r.Context(), id, person)
	if err != nil || !restored {
		app.auditNotDone(r, event)
	}
	if err != nil {
		app.workbookFailed(w, "restore", err)
		return
	}
	if !restored {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	workbook, role, found, err := store.open(r.Context(), id, person)
	if err != nil || !found {
		if err == nil {
			err = errors.New("restored workbook not found")
		}
		app.workbookFailed(w, "restore", err)
		return
	}
	writeJSON(w, http.StatusOK, summaryOf(workbook, role))
}

type workbookVersionResponse struct {
	ID       string `json:"id"`
	Revision int64  `json:"revision"`
	SavedAt  string `json:"savedAt"`
	SavedBy  string `json:"savedBy"`
	Kind     string `json:"kind"`
}

func versionOf(version model.WorkbookVersion) workbookVersionResponse {
	return workbookVersionResponse{ID: version.ID, Revision: version.Revision, SavedAt: version.SavedAt.UTC().Format(time.RFC3339), SavedBy: version.SavedBy, Kind: version.Kind}
}

// openForHistory opens a workbook the caller may see, writing 404 or 503
// when it cannot.
func (app application) openForHistory(w http.ResponseWriter, r *http.Request, store *workbookStore) (model.Workbook, workbookRole, bool) {
	workbook, role, found, err := store.open(r.Context(), r.PathValue("id"), principalFrom(r.Context()).ID)
	if err != nil {
		app.workbookFailed(w, "open", err)
		return model.Workbook{}, "", false
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return model.Workbook{}, "", false
	}
	return workbook, role, true
}

func (app application) handleListWorkbookVersions(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	workbook, _, ok := app.openForHistory(w, r, store)
	if !ok {
		return
	}
	versions, err := store.repository.ListVersions(r.Context(), workbook.ID)
	if err != nil {
		app.workbookFailed(w, "list versions", err)
		return
	}
	list := make([]workbookVersionResponse, 0, len(versions))
	for _, version := range versions {
		list = append(list, versionOf(version))
	}
	writeJSON(w, http.StatusOK, map[string]any{"versions": list})
}

// findVersion reads one version of a workbook the caller may see, writing 404
// when either is missing.
func (app application) findVersion(w http.ResponseWriter, r *http.Request, store *workbookStore, workbook model.Workbook) (model.WorkbookVersion, bool) {
	versionID := r.PathValue("version")
	if !validOpaqueID(versionID) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "version not found"})
		return model.WorkbookVersion{}, false
	}
	version, found, err := store.repository.GetVersion(r.Context(), workbook.ID, versionID)
	if err != nil {
		app.workbookFailed(w, "read version", err)
		return model.WorkbookVersion{}, false
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "version not found"})
		return model.WorkbookVersion{}, false
	}
	return version, true
}

func (app application) handleGetWorkbookVersion(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	workbook, role, ok := app.openForHistory(w, r, store)
	if !ok {
		return
	}
	version, ok := app.findVersion(w, r, store, workbook)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, struct {
		workbookVersionResponse
		Content json.RawMessage `json:"content"`
	}{versionOf(version), json.RawMessage(version.Content)})
	if person := principalFrom(r.Context()).ID; role == workbookViewer && store.opensShared(person, version.ID) {
		app.audit.later(sharedOpenEvent(person, workbook, ". An earlier version"))
	}
}

// handleRestoreWorkbookVersion saves an earlier version as the current
// workbook. It is a save like any other (a new revision, checked against the
// caller's base revision) and is recorded in the history, so it can be undone.
func (app application) handleRestoreWorkbookVersion(w http.ResponseWriter, r *http.Request) {
	store := app.workbooksFor(w)
	if store == nil {
		return
	}
	var request struct {
		BaseRevision int64 `json:"baseRevision"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid restore request"})
		return
	}
	workbook, role, ok := app.openForHistory(w, r, store)
	if !ok {
		return
	}
	if role != workbookOwner {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only the owner can restore a version"})
		return
	}
	version, ok := app.findVersion(w, r, store, workbook)
	if !ok {
		return
	}
	person := principalFrom(r.Context()).ID
	now := store.now().UTC()
	base := request.BaseRevision
	// An autosave since the last recorded version is not in the history yet.
	// Record it first, so restoring never loses the current workbook.
	if base == workbook.Revision && workbook.VersionedAt.Before(workbook.UpdatedAt) {
		checkpointID, err := newOpaqueID()
		if err != nil {
			app.workbookFailed(w, "create id", err)
			return
		}
		checkpoint := model.WorkbookSave{ID: workbook.ID, Owner: person, BaseRevision: base, Content: workbook.Content, At: now, By: workbook.UpdatedBy,
			Version: &model.WorkbookVersion{WorkbookID: workbook.ID, ID: checkpointID, Revision: base + 1, SavedAt: workbook.UpdatedAt, SavedBy: workbook.UpdatedBy,
				Kind: model.WorkbookAutosaveKind, Content: workbook.Content}}
		revision, found, err := store.repository.Save(r.Context(), checkpoint, workbookKeepVersions)
		if errors.Is(err, model.ErrWorkbookConflict) {
			app.writeWorkbookConflict(w, r.Context(), store, workbook.ID, person)
			return
		}
		if err != nil {
			app.workbookFailed(w, "restore version", err)
			return
		}
		if !found {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
			return
		}
		base = revision
	}
	versionID, err := newOpaqueID()
	if err != nil {
		app.workbookFailed(w, "create id", err)
		return
	}
	save := model.WorkbookSave{ID: workbook.ID, Owner: person, BaseRevision: base, Content: version.Content, At: now, By: person,
		Version: &model.WorkbookVersion{WorkbookID: workbook.ID, ID: versionID, Revision: base + 1, SavedAt: now, SavedBy: person,
			Kind: model.WorkbookRestoreKind, Content: version.Content}}
	revision, found, err := store.repository.Save(r.Context(), save, workbookKeepVersions)
	if errors.Is(err, model.ErrWorkbookConflict) {
		app.writeWorkbookConflict(w, r.Context(), store, workbook.ID, person)
		return
	}
	if err != nil {
		app.workbookFailed(w, "restore version", err)
		return
	}
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": workbookNotFound})
		return
	}
	workbook.Revision, workbook.UpdatedAt, workbook.UpdatedBy = revision, now, person
	writeJSON(w, http.StatusOK, workbookResponse{workbookSummaryResponse: summaryOf(workbook, workbookOwner), Content: json.RawMessage(version.Content)})
}

// memoryWorkbookRepository keeps workbooks in this process. It is for tests
// and development runs; a hosted deployment uses the Snowflake table.
type memoryWorkbookRepository struct {
	mu        sync.Mutex
	workbooks map[string]model.Workbook
	versions  map[string][]model.WorkbookVersion
	shares    map[string][]string
	maximum   int
}

func newMemoryWorkbookRepository(maximum int) *memoryWorkbookRepository {
	return &memoryWorkbookRepository{workbooks: make(map[string]model.Workbook), versions: make(map[string][]model.WorkbookVersion),
		shares: make(map[string][]string), maximum: maximum}
}

func (repository *memoryWorkbookRepository) Create(_ context.Context, workbook model.Workbook, first model.WorkbookVersion, maxPerOwner int) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	owned := 0
	for _, existing := range repository.workbooks {
		if existing.Owner == workbook.Owner {
			owned++
		}
	}
	if owned >= maxPerOwner || len(repository.workbooks) >= repository.maximum {
		return model.ErrWorkbookCapacity
	}
	repository.workbooks[workbook.ID] = workbook
	repository.versions[workbook.ID] = []model.WorkbookVersion{first}
	return nil
}

func (repository *memoryWorkbookRepository) Get(_ context.Context, id string) (model.Workbook, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	workbook, ok := repository.workbooks[id]
	return workbook, ok, nil
}

func (repository *memoryWorkbookRepository) ListOwned(_ context.Context, owner string) ([]model.Workbook, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var list []model.Workbook
	for _, workbook := range repository.workbooks {
		if workbook.Owner == owner && workbook.DeletedAt == nil {
			workbook.Content = ""
			list = append(list, workbook)
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].UpdatedAt.After(list[j].UpdatedAt) })
	return list, nil
}

func (repository *memoryWorkbookRepository) Save(_ context.Context, save model.WorkbookSave, keepVersions int) (int64, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	workbook, ok := repository.workbooks[save.ID]
	if !ok || workbook.Owner != save.Owner || workbook.DeletedAt != nil {
		return 0, false, nil
	}
	if workbook.Revision != save.BaseRevision {
		return 0, true, model.ErrWorkbookConflict
	}
	workbook.Revision++
	workbook.Content, workbook.UpdatedAt, workbook.UpdatedBy = save.Content, save.At, save.By
	if save.Name != "" {
		workbook.Name = save.Name
	}
	if save.Version != nil {
		workbook.VersionedAt = save.At
		history := append(repository.versions[save.ID], *save.Version)
		if len(history) > keepVersions {
			history = append([]model.WorkbookVersion(nil), history[len(history)-keepVersions:]...)
		}
		repository.versions[save.ID] = history
	}
	repository.workbooks[save.ID] = workbook
	return workbook.Revision, true, nil
}

func (repository *memoryWorkbookRepository) Trash(_ context.Context, id, owner string, at time.Time) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	workbook, ok := repository.workbooks[id]
	if !ok || workbook.Owner != owner || workbook.DeletedAt != nil {
		return false, nil
	}
	workbook.DeletedAt = &at
	repository.workbooks[id] = workbook
	return true, nil
}

func (repository *memoryWorkbookRepository) ListTrashed(_ context.Context, owner string) ([]model.Workbook, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var list []model.Workbook
	for _, workbook := range repository.workbooks {
		if workbook.Owner == owner && workbook.DeletedAt != nil {
			workbook.Content = ""
			list = append(list, workbook)
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].DeletedAt.After(*list[j].DeletedAt) })
	return list, nil
}

func (repository *memoryWorkbookRepository) Untrash(_ context.Context, id, owner string) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	workbook, ok := repository.workbooks[id]
	if !ok || workbook.Owner != owner || workbook.DeletedAt == nil {
		return false, nil
	}
	workbook.DeletedAt = nil
	repository.workbooks[id] = workbook
	return true, nil
}

func (repository *memoryWorkbookRepository) ListVersions(_ context.Context, id string) ([]model.WorkbookVersion, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	history := repository.versions[id]
	list := make([]model.WorkbookVersion, 0, len(history))
	for index := len(history) - 1; index >= 0; index-- {
		version := history[index]
		version.Content = ""
		list = append(list, version)
	}
	return list, nil
}

func (repository *memoryWorkbookRepository) GetVersion(_ context.Context, id, versionID string) (model.WorkbookVersion, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	for _, version := range repository.versions[id] {
		if version.ID == versionID {
			return version, true, nil
		}
	}
	return model.WorkbookVersion{}, false, nil
}

func (repository *memoryWorkbookRepository) DeleteTrashed(_ context.Context, cutoff time.Time) (int64, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var removed int64
	for id, workbook := range repository.workbooks {
		if workbook.DeletedAt != nil && workbook.DeletedAt.Before(cutoff) {
			delete(repository.workbooks, id)
			delete(repository.versions, id)
			delete(repository.shares, id)
			removed++
		}
	}
	return removed, nil
}

func (repository *memoryWorkbookRepository) SharedWith(_ context.Context, id, person string) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	for _, shared := range repository.shares[id] {
		if strings.EqualFold(shared, person) {
			return true, nil
		}
	}
	return false, nil
}

func (repository *memoryWorkbookRepository) ListShared(_ context.Context, person string) ([]model.Workbook, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var list []model.Workbook
	for id, people := range repository.shares {
		workbook, ok := repository.workbooks[id]
		if !ok || workbook.DeletedAt != nil {
			continue
		}
		for _, shared := range people {
			if strings.EqualFold(shared, person) {
				workbook.Content = ""
				list = append(list, workbook)
				break
			}
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].UpdatedAt.After(list[j].UpdatedAt) })
	return list, nil
}

func (repository *memoryWorkbookRepository) Shares(_ context.Context, id string) ([]string, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	return append([]string(nil), repository.shares[id]...), nil
}

func (repository *memoryWorkbookRepository) SetShares(_ context.Context, id, owner string, people []string, _ time.Time) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	workbook, ok := repository.workbooks[id]
	if !ok || workbook.Owner != owner || workbook.DeletedAt != nil {
		return false, nil
	}
	repository.shares[id] = append([]string(nil), people...)
	return true, nil
}
