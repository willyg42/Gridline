package server

import (
	"encoding/json"
	"net/http"
	"os"

	"github.com/willyg42/gridline/internal/signin"
)

// SignInStart is what a local run knows of starting when its person signs in
// to this computer.
type SignInStart struct {
	Registrar signin.Registrar
	// Program is this program's own path, the only one ever registered, and
	// Temporary says it runs from a place that is emptied.
	Program   string
	Temporary bool
	// Background says this process was started without a person there, and
	// Window that it is the desktop app.
	Background bool
	Window     bool
	// Quit ends a process that has no window of its own to close.
	Quit func()
}

type signInStart struct{ start SignInStart }

// WithSignInStart offers to start Gridline at sign-in. Local runs with
// schedules only, and only where the system has a place for it.
func WithSignInStart(start SignInStart) RuntimeOption {
	return func(app *application) {
		if start.Registrar != nil || start.Background {
			app.signIn = &signInStart{start: start}
		}
	}
}

// signInStartState is what the browser is told. Other is another copy of
// Gridline that is registered, and Missing that it is no longer there.
type signInStartState struct {
	On         bool        `json:"on"`
	Other      string      `json:"other,omitempty"`
	Missing    bool        `json:"missing,omitempty"`
	Blocked    string      `json:"blocked,omitempty"` // "temporary" or "system"
	Background bool        `json:"background,omitempty"`
	Window     bool        `json:"window,omitempty"`
	CanQuit    bool        `json:"canQuit,omitempty"`
	SignIn     *signInPlan `json:"signIn,omitempty"`
}

func (signIn *signInStart) state() (signInStartState, error) {
	start := signIn.start
	state := signInStartState{Background: start.Background, Window: start.Window, CanQuit: start.Background && start.Quit != nil}
	status, err := start.Registrar.Status()
	if err != nil {
		return state, err
	}
	state.On = status.Found && !status.Disabled
	if status.Found && !signin.SameProgram(status.Program, start.Program) {
		state.Other = status.Program
		if _, err := os.Stat(status.Program); err != nil {
			// It starts nothing.
			state.Missing, state.On = true, false
		}
	}
	switch {
	case status.Found && status.Disabled:
		state.Blocked = "system"
	case start.Temporary:
		state.Blocked = "temporary"
	}
	return state, nil
}

func (app application) signInStartUnavailable(w http.ResponseWriter) bool {
	if app.signIn == nil || app.signIn.start.Registrar == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Gridline cannot start by itself here"})
		return true
	}
	return false
}

func (app application) writeSignInStart(w http.ResponseWriter) {
	state, err := app.signIn.state()
	if err != nil {
		app.logger.Error("read what starts at sign-in", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "this computer did not say what starts when you sign in"})
		return
	}
	plan := app.connections.signInPlan()
	state.SignIn = &plan
	writeJSON(w, http.StatusOK, state)
}

func (app application) handleGetSignInStart(w http.ResponseWriter, _ *http.Request) {
	if app.signInStartUnavailable(w) {
		return
	}
	app.writeSignInStart(w)
}

// handleSetSignInStart turns it on or off. The request names no program: only
// this one is ever registered.
func (app application) handleSetSignInStart(w http.ResponseWriter, r *http.Request) {
	if app.signInStartUnavailable(w) {
		return
	}
	var request struct {
		On *bool `json:"on"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&request); err != nil || request.On == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "say whether to start at sign-in"})
		return
	}
	start := app.signIn.start
	if *request.On {
		state, err := app.signIn.state()
		switch {
		case err != nil:
			app.writeSignInStart(w)
			return
		case state.Blocked == "temporary":
			writeJSON(w, http.StatusConflict, map[string]string{"error": "Gridline runs from a temporary folder, which this computer empties; move it to a folder of its own, start it there, and turn this on again"})
			return
		case state.Blocked == "system":
			writeJSON(w, http.StatusConflict, map[string]string{"error": "Gridline is turned off in this computer's own list of startup apps; turn it on there"})
			return
		}
	}
	change := start.Registrar.TurnOff
	if *request.On {
		change = func() error { return start.Registrar.TurnOn(start.Program) }
	}
	if err := change(); err != nil {
		app.logger.Error("change what starts at sign-in", "on", *request.On, "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "this computer did not take the change: " + err.Error()})
		return
	}
	app.logger.Info("starting at sign-in changed", "on", *request.On)
	app.writeSignInStart(w)
}

// handleQuit ends a Gridline started in the background, which has no window
// or terminal to close. Not in the middle of a run.
func (app application) handleQuit(w http.ResponseWriter, _ *http.Request) {
	if app.signIn == nil || !app.signIn.start.Background || app.signIn.start.Quit == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "close Gridline's own window to quit it"})
		return
	}
	if app.schedules.busy() {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "a scheduled export is being written; quit once it has finished"})
		return
	}
	w.WriteHeader(http.StatusAccepted)
	go app.signIn.start.Quit()
}
