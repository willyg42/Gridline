package server

import (
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// Signing in to Snowflake with no person there, after a start at sign-in. It
// goes back to the saved connection used last, as the page does, when that
// needs nobody: a key pair, or a token or password kept in this computer's
// password store. It never opens a sign-in page. A sign-in that is refused is
// not tried again; only a network that is not up yet is waited for, a few
// times with growing pauses.

var reconnectPauses = []time.Duration{30 * time.Second, 2 * time.Minute, 5 * time.Minute, 15 * time.Minute, 30 * time.Minute, time.Hour}

// signInPlan says which connection such a start opens and whether it can.
type signInPlan struct {
	Profile string `json:"profile,omitempty"`
	// Connection is named as schedules name theirs: "ACCOUNT as USER".
	Connection string `json:"connection,omitempty"`
	Method     string `json:"method,omitempty"`
	Alone      bool   `json:"alone"`
	// Why it cannot: "none" (no saved connection to go back to), "browser",
	// "secret" (it was not saved) or "keyFile" (it is not there).
	Why string `json:"why,omitempty"`
}

// connectionName names a connection as schedules do.
func connectionName(account, user string) string { return account + " as " + user }

func (manager *connectionManager) signInPlan() signInPlan {
	if manager.profiles == nil {
		return signInPlan{Why: "none"}
	}
	last := manager.profiles.Last()
	if last == "" {
		return signInPlan{Why: "none"}
	}
	saved, err := manager.profiles.Load(last)
	if err != nil {
		return signInPlan{Why: "none"}
	}
	plan := signInPlan{Profile: saved.Name, Connection: connectionName(saved.Account, saved.User), Method: saved.AuthMethod}
	switch saved.AuthMethod {
	case "key_pair":
		if saved.PrivateKeyFile != "" {
			if _, err := os.Stat(saved.PrivateKeyFile); err != nil {
				plan.Why = "keyFile"
			}
		} else if saved.PrivateKey == "" {
			plan.Why = "secret"
		}
	case "pat":
		if saved.Token == "" {
			plan.Why = "secret"
		}
	case "password":
		if saved.Password == "" {
			plan.Why = "secret"
		}
	default:
		plan.Why = "browser"
	}
	plan.Alone = plan.Why == ""
	return plan
}

// unattendedStart signs in after a start in the background. A nil one, as on
// any other start, does nothing.
type unattendedStart struct {
	manager *connectionManager
	logger  *slog.Logger
	pauses  []time.Duration
	ended   chan struct{}
	once    sync.Once

	mu      sync.Mutex
	profile string // being reconnected to, while it goes on
	trying  bool   // a sign-in is under way, not a pause
	failed  string // why it gave up
}

func newUnattendedStart(manager *connectionManager, logger *slog.Logger) *unattendedStart {
	return &unattendedStart{manager: manager, logger: logger, pauses: reconnectPauses, ended: make(chan struct{})}
}

func (start *unattendedStart) set(profile string, trying bool, failed string) {
	start.mu.Lock()
	defer start.mu.Unlock()
	start.profile, start.trying, start.failed = profile, trying, failed
}

func (start *unattendedStart) begin() {
	if start == nil {
		return
	}
	plan := start.manager.signInPlan()
	if !plan.Alone {
		start.logger.Info("started in the background without signing in to Snowflake", "reason", plan.Why)
		return
	}
	start.set(plan.Profile, true, "")
	go start.run(plan.Profile)
}

func (start *unattendedStart) run(profile string) {
	for try := 0; ; try++ {
		// The person may have connected, disconnected or changed it meanwhile.
		plan := start.manager.signInPlan()
		if start.stopped() || start.manager.Info().State == "connected" || plan.Profile != profile || !plan.Alone {
			start.set("", false, "")
			return
		}
		start.set(profile, true, "")
		_, err := start.manager.Connect(connectionRequest{Profile: profile})
		if err == nil {
			start.logger.Info("signed in to Snowflake after a start in the background")
			start.set("", false, "")
			return
		}
		var problem connectionError
		unreached := errors.As(err, &problem) && problem.unreached
		start.logger.Warn("sign-in after a start in the background failed", "error", err, "unreached", unreached)
		if !unreached && !errors.Is(err, errConnectionBusy) {
			start.set("", false, "its saved sign-in did not work")
			return
		}
		if try >= len(start.pauses) {
			start.set("", false, "Snowflake could not be reached")
			return
		}
		start.set(profile, false, "")
		select {
		case <-start.ended:
			start.set("", false, "")
			return
		case <-time.After(start.pauses[try]):
		}
	}
}

func (start *unattendedStart) stopped() bool {
	select {
	case <-start.ended:
		return true
	default:
		return false
	}
}

func (start *unattendedStart) stop() {
	if start != nil {
		start.once.Do(func() { close(start.ended) })
	}
}

// reconnection is what the page is told, so that it waits rather than signs in
// a second time.
type reconnection struct {
	Profile string `json:"profile"`
	Trying  bool   `json:"trying"`
}

func (start *unattendedStart) reconnecting() *reconnection {
	if start == nil || start.stopped() {
		return nil
	}
	start.mu.Lock()
	defer start.mu.Unlock()
	if start.profile == "" {
		return nil
	}
	return &reconnection{Profile: start.profile, Trying: start.trying}
}

// whyWaiting says, after "Waiting for Gridline to connect to X", why a start
// in the background did not connect there. It holds no provider's own words:
// it is kept with the schedule.
func (start *unattendedStart) whyWaiting(connection string) string {
	if start == nil || start.manager.Info().State == "connected" {
		return ""
	}
	const open = "open Gridline and connect"
	if again := start.reconnecting(); again != nil {
		if again.Trying {
			return ""
		}
		return ". Snowflake cannot be reached yet; Gridline tries again by itself for a while"
	}
	plan := start.manager.signInPlan()
	start.mu.Lock()
	failed := start.failed
	start.mu.Unlock()
	switch {
	case plan.Why == "none":
		return ". Gridline started by itself and has no saved connection to go back to: " + open
	case !strings.EqualFold(plan.Connection, connection):
		return ". Gridline started by itself, and the saved connection used last is another one: " + open
	case plan.Why == "browser":
		return ". Gridline started by itself, and this connection signs in on a page in the browser: " + open
	case plan.Why == "secret":
		return ". Gridline started by itself, and what this connection signs in with is not saved: " + open
	case plan.Why == "keyFile":
		return ". Gridline started by itself, and this connection's key file is not where it was: " + open
	case failed != "":
		return ". Gridline started by itself, but " + failed + ": " + open
	}
	return ""
}

// handleStopReconnecting leaves the demo data to a person who chose to look at
// it, rather than swap it under them once the network is up.
func (app application) handleStopReconnecting(w http.ResponseWriter, _ *http.Request) {
	app.unattended.stop()
	w.WriteHeader(http.StatusNoContent)
}
