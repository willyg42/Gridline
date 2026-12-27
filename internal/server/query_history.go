package server

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
)

// The query history keeps what one person asked of their tables, and the
// changes they made that a data steward asks about (a column restricted, a
// value typed over a cell, a note, a schedule changed), after the page closes.
// It is a record for people to read, apart from the workbook: no rows, result
// sets, session IDs, search text or typed values, and nothing a view can be
// restored from. The browser says what was asked; who asked, when a change was
// made, and that the history was cleared, are the server's to say.
//
// This is a replaceable adapter: one JSON file for the people who use this
// process. A deployment with several instances would need a shared store behind
// the same queryHistory methods.

const (
	historyMaxQueries      = 500
	historyMaxChanges      = 500
	historyMaxPeople       = 20
	historyKeptFor         = 90 * 24 * time.Hour
	historyMaxBatch        = 100
	historyMaxText         = 500
	historyMaxKeys         = 100
	historyRequestMaxBytes = 1 << 20
	historyTime            = "2006-01-02T15:04:05.000Z"
	historyNotAvailable    = "the query history is not kept on this server"
)

var (
	historyKinds = []string{"rows", "pivot", "question", "export", historyChange}
	// historyActions are the changes a browser can record. A cleared history is
	// recorded by the server itself.
	historyActions = []string{historyRestrict, historyLift, "typed", "note", "anyway", "schedule"}
)

const (
	historyChange   = "change"
	historyRestrict = "restrict"
	historyLift     = "lift"
	historyCleared  = "cleared"
)

// historyEntry is one line of the history. Text names filter values of the
// columns on screen when it was asked; Plain is the same line without them,
// which replaces Text once a column in Reads is restricted.
type historyEntry struct {
	ID     string `json:"id"`
	At     string `json:"at"`
	Kind   string `json:"kind"`
	Action string `json:"action,omitempty"`
	Source string `json:"source"`
	Sheet  string `json:"sheet,omitempty"`
	Text   string `json:"text"`
	Plain  string `json:"plain,omitempty"`
	// Reads are the columns the entry's filters read; Columns, for a
	// restriction, the columns restricted.
	Reads     []string `json:"reads,omitempty"`
	Columns   []string `json:"columns,omitempty"`
	ElapsedMS *int64   `json:"elapsedMs,omitempty"`
	Rows      *int64   `json:"rows,omitempty"`
	QueryID   string   `json:"queryId,omitempty"`
	Basis     string   `json:"basis,omitempty"`
	CountedAt string   `json:"countedAt,omitempty"`
	File      string   `json:"file,omitempty"`
	Cached    bool     `json:"cached,omitempty"`
	Failed    bool     `json:"failed,omitempty"`
	Cancelled bool     `json:"cancelled,omitempty"`
	Repeats   int      `json:"repeats,omitempty"`
	// Who is the warehouse user it ran as, set by the server.
	Who string `json:"who,omitempty"`
}

type queryHistory struct {
	mu     sync.Mutex
	path   string // empty keeps the history in memory only
	people map[string][]historyEntry
	// cleared is when each person last cleared their queries: one asked before
	// then and sent late, by this page or another tab, is not kept again.
	cleared map[string]time.Time
	logger  *slog.Logger
	now     func() time.Time
}

// newQueryHistory opens the history file; a missing file starts empty and an
// unreadable one is reported and replaced on the next save.
func newQueryHistory(path string, logger *slog.Logger) *queryHistory {
	if logger == nil {
		logger = slog.Default()
	}
	history := &queryHistory{path: path, people: map[string][]historyEntry{}, cleared: map[string]time.Time{}, logger: logger, now: time.Now}
	if path == "" {
		return history
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			logger.Warn("the query history could not be read; starting empty", "error", err)
		}
		return history
	}
	if err := json.Unmarshal(data, &history.people); err != nil || history.people == nil {
		logger.Warn("the query history is unreadable; starting empty", "error", err)
		history.people = map[string][]historyEntry{}
	}
	for person := range history.people {
		history.trimLocked(person)
	}
	return history
}

// cleanHistoryText keeps one line of a bounded length, with secrets removed as
// in the logs.
func cleanHistoryText(text string, limit int) string {
	text = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, text)
	text = redactLine(strings.TrimSpace(text))
	if runes := []rune(text); len(runes) > limit {
		text = string(runes[:limit-1]) + "…"
	}
	return text
}

func cleanHistoryKeys(keys []string) []string {
	if len(keys) > historyMaxKeys {
		keys = keys[:historyMaxKeys]
	}
	kept := make([]string, 0, len(keys))
	for _, key := range keys {
		if key != "" && len(key) <= historyMaxText {
			kept = append(kept, key)
		}
	}
	return kept
}

// cleanHistoryEntry checks an entry from the browser, and says whether it can
// be kept.
func cleanHistoryEntry(entry historyEntry, now time.Time) (historyEntry, bool) {
	if entry.ID == "" || len(entry.ID) > 64 || !slices.Contains(historyKinds, entry.Kind) || entry.Source == "" {
		return entry, false
	}
	change := entry.Kind == historyChange
	if change != (entry.Action != "") || change && !slices.Contains(historyActions, entry.Action) {
		return entry, false
	}
	at, err := time.Parse(time.RFC3339, entry.At)
	// A change is recorded when the server hears of it, whatever the browser's clock says.
	if err != nil || change || at.After(now) {
		at = now
	}
	entry.At = at.UTC().Format(historyTime)
	entry.Source = cleanHistoryText(entry.Source, historyMaxText)
	entry.Sheet = cleanHistoryText(entry.Sheet, 100)
	entry.Text = cleanHistoryText(entry.Text, historyMaxText)
	entry.Plain = cleanHistoryText(entry.Plain, historyMaxText)
	entry.QueryID = cleanHistoryText(entry.QueryID, historyMaxText)
	entry.Basis = cleanHistoryText(entry.Basis, 20)
	entry.CountedAt = cleanHistoryText(entry.CountedAt, 40)
	entry.File = cleanHistoryText(entry.File, 260)
	entry.Reads, entry.Columns = cleanHistoryKeys(entry.Reads), cleanHistoryKeys(entry.Columns)
	entry.Who = ""
	return entry, entry.Text != ""
}

// Add keeps entries of one person, oldest first. An entry already kept is
// brought up to date (a count that arrived, a refresh); a change never is.
// Restricting a column takes the values its filters named out of every entry
// of that table.
func (history *queryHistory) Add(person string, entries []historyEntry) {
	history.mu.Lock()
	defer history.mu.Unlock()
	list := history.people[person]
	for _, entry := range entries {
		if entry.Kind != historyChange && history.beforeClearing(person, entry) {
			continue
		}
		index := slices.IndexFunc(list, func(kept historyEntry) bool { return kept.ID == entry.ID })
		switch {
		case index < 0:
			list = append(list, entry)
		case list[index].Kind != historyChange && entry.Kind != historyChange:
			list[index] = entry
		}
		if entry.Action == historyRestrict {
			forgetFilterValues(list, entry.Source, entry.Columns)
		}
	}
	history.people[person] = list
	history.trimLocked(person)
	history.dropPeopleLocked(person)
	if err := history.save(); err != nil {
		history.logger.Warn("the query history could not be saved", "error", err)
	}
}

func (history *queryHistory) beforeClearing(person string, entry historyEntry) bool {
	cleared, ok := history.cleared[person]
	if !ok {
		return false
	}
	at, err := time.Parse(time.RFC3339, entry.At)
	return err != nil || !at.After(cleared)
}

// Clear deletes one person's queries, and keeps the changes they made: those
// are the record a data steward asks about, with an entry saying it was
// cleared, by whom and of how many queries. It is about no one table. When the
// file cannot be written nothing is cleared, so what is listed is what is on
// disk.
func (history *queryHistory) Clear(person, who string) error {
	history.mu.Lock()
	defer history.mu.Unlock()
	before := history.people[person]
	changes := make([]historyEntry, 0, len(before)+1)
	for _, entry := range before {
		if entry.Kind == historyChange {
			changes = append(changes, entry)
		}
	}
	now := history.now()
	text := "Cleared the query history"
	if queries := len(before) - len(changes); queries == 1 {
		text += ": 1 query deleted"
	} else if queries > 1 {
		text += fmt.Sprintf(": %d queries deleted", queries)
	}
	history.people[person] = append(changes, historyEntry{ID: "cleared-" + rand.Text(), At: now.UTC().Format(historyTime), Kind: historyChange, Action: historyCleared, Text: text, Who: who})
	if err := history.save(); err != nil {
		if len(before) > 0 {
			history.people[person] = before
		} else {
			delete(history.people, person)
		}
		return err
	}
	history.cleared[person] = now
	return nil
}

func forgetFilterValues(list []historyEntry, source string, columns []string) {
	for index := range list {
		entry := &list[index]
		if entry.Source == source && entry.Plain != "" && slices.ContainsFunc(entry.Reads, func(key string) bool { return slices.Contains(columns, key) }) {
			entry.Text, entry.Plain = entry.Plain, ""
		}
	}
}

// List is one person's history, oldest first.
func (history *queryHistory) List(person string) []historyEntry {
	history.mu.Lock()
	defer history.mu.Unlock()
	history.trimLocked(person)
	return append([]historyEntry{}, history.people[person]...)
}

// trimLocked drops entries past their time, and the oldest beyond the limits.
// Queries, typed values and notes, and the other changes (restrictions,
// schedules, a cleared history) are counted apart, so a day of scrolling or
// typing does not push out the record of a restriction.
func (history *queryHistory) trimLocked(person string) {
	list, oldest := history.people[person], history.now().Add(-historyKeptFor)
	queries, edits, others := 0, 0, 0
	kept := make([]historyEntry, 0, len(list))
	for index := len(list) - 1; index >= 0; index-- {
		entry := list[index]
		at, err := time.Parse(time.RFC3339, entry.At)
		if err != nil || at.Before(oldest) {
			continue
		}
		count, limit := &queries, historyMaxQueries
		if entry.Kind == historyChange {
			count, limit = &edits, historyMaxChanges
			if entry.Action != "typed" && entry.Action != "note" {
				count = &others
			}
		}
		if *count++; *count <= limit {
			kept = append(kept, entry)
		}
	}
	if len(kept) == 0 {
		delete(history.people, person)
		return
	}
	slices.Reverse(kept)
	history.people[person] = kept
}

// dropPeopleLocked forgets whoever was away longest beyond the limit.
func (history *queryHistory) dropPeopleLocked(current string) {
	for len(history.people) > historyMaxPeople {
		away, last := "", ""
		for person, list := range history.people {
			if at := list[len(list)-1].At; person != current && (away == "" || at < last) {
				away, last = person, at
			}
		}
		delete(history.people, away)
	}
}

func (history *queryHistory) save() error {
	if history.path == "" {
		return nil
	}
	data, err := json.Marshal(history.people)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(history.path), 0o700)
	}
	if err == nil {
		temp := history.path + ".tmp"
		if err = os.WriteFile(temp, data, 0o600); err == nil {
			err = os.Rename(temp, history.path)
		}
	}
	return err
}

// ---- HTTP ---------------------------------------------------------------

// historyPerson keys a history by who made the request and the account and
// user signed in to, so two people who sign in on one computer each see their
// own.
func (app application) historyPerson(r *http.Request) string {
	person := principalFrom(r.Context()).ID
	if app.connections == nil {
		return person
	}
	info := app.connections.Info()
	return strings.Join([]string{person, info.State, strings.ToUpper(info.Account), strings.ToUpper(info.User)}, "|")
}

// historyUser names the warehouse user a table is read as: that of the added
// connection it is on, or of the main one.
func (app application) historyUser(r *http.Request, connection string) string {
	if who := principalFrom(r.Context()); who.ID != localPrincipalID {
		return who.ID
	}
	if app.connections == nil {
		return ""
	}
	if connection != "" {
		return app.connections.extraUser(connection)
	}
	if info := app.connections.Info(); info.State == "connected" {
		return info.User
	}
	return "demo user"
}

func (app application) historyOr404(w http.ResponseWriter) *queryHistory {
	if app.history == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": historyNotAvailable})
	}
	return app.history
}

func (app application) handleGetQueryHistory(w http.ResponseWriter, r *http.Request) {
	if history := app.historyOr404(w); history != nil {
		writeJSON(w, http.StatusOK, map[string]any{"entries": history.List(app.historyPerson(r)), "who": app.historyUser(r, "")})
	}
}

// handleClearQueryHistory deletes the queries of the person asking, no one else's.
func (app application) handleClearQueryHistory(w http.ResponseWriter, r *http.Request) {
	history := app.historyOr404(w)
	if history == nil {
		return
	}
	if err := history.Clear(app.historyPerson(r), app.historyUser(r, "")); err != nil {
		app.logger.Error("the query history could not be cleared", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "The history file could not be written, so nothing was cleared."})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (app application) handleAddQueryHistory(w http.ResponseWriter, r *http.Request) {
	history := app.historyOr404(w)
	if history == nil {
		return
	}
	var request struct {
		Entries []struct {
			historyEntry
			// Connection is the added connection the table is on, by ID.
			Connection string `json:"connection"`
		} `json:"entries"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, historyRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the request could not be read"})
		return
	}
	if len(request.Entries) > historyMaxBatch {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "too many entries at once"})
		return
	}
	entries := make([]historyEntry, 0, len(request.Entries))
	for _, sent := range request.Entries {
		if entry, ok := cleanHistoryEntry(sent.historyEntry, history.now()); ok {
			entry.Who = app.historyUser(r, sent.Connection)
			entries = append(entries, entry)
		}
	}
	history.Add(app.historyPerson(r), entries)
	writeJSON(w, http.StatusOK, map[string]int{"kept": len(entries)})
}
