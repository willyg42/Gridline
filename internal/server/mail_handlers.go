package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"
)

// mailRequestMaxBytes bounds a mail server settings request.
const mailRequestMaxBytes = 16 << 10

// mailServerRequest is the Email settings form: the password only when it is
// typed (empty keeps the one kept), or clearPassword for a server without one.
type mailServerRequest struct {
	mailSettings
	Password      string `json:"password"`
	ClearPassword bool   `json:"clearPassword"`
}

func (app application) mailUnavailable(w http.ResponseWriter) bool {
	if app.mail == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "email runs only when Gridline runs on your computer"})
		return true
	}
	return false
}

// mailIsOperators refuses a change of the mail server where whoever runs the
// server set it.
func (app application) mailIsOperators(w http.ResponseWriter) bool {
	if app.mailUnavailable(w) {
		return true
	}
	if app.mail.operator != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "the mail server is set by whoever runs Gridline here"})
		return true
	}
	return false
}

func (app application) handleGetMailServer(w http.ResponseWriter, _ *http.Request) {
	if app.mailUnavailable(w) {
		return
	}
	writeJSON(w, http.StatusOK, app.mail.view())
}

func (app application) handleSaveMailServer(w http.ResponseWriter, r *http.Request) {
	if app.mailIsOperators(w) {
		return
	}
	var request mailServerRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the email settings are not valid JSON"})
		return
	}
	if len(request.Password) > 1024 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the password is too long"})
		return
	}
	if err := app.mail.save(request.mailSettings, request.Password, request.ClearPassword); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, app.mail.view())
}

func (app application) handleRemoveMailServer(w http.ResponseWriter, _ *http.Request) {
	if app.mailIsOperators(w) {
		return
	}
	if err := app.mail.remove(); err != nil {
		app.logger.Error("remove mail server settings", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the email settings could not be removed"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleTestMailServer sends a short message to one address, to check the
// settings before a schedule relies on them.
func (app application) handleTestMailServer(w http.ResponseWriter, r *http.Request) {
	if app.mailIsOperators(w) {
		return
	}
	// With settings, the test uses them as typed in the form, without
	// saving them: Save is what keeps them.
	var request struct {
		To       string             `json:"to"`
		Settings *mailServerRequest `json:"settings"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "give the address to send the test to"})
		return
	}
	to, err := cleanAddress(request.To)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "give the address to send the test to"})
		return
	}
	message := mailMessage{
		Subject: "Gridline test email",
		Text:    "This is a test from Gridline's email settings. Scheduled exports set to email will arrive like this, with their file attached.\n\nSent " + time.Now().Format("Monday 2 January 2006 at 15:04") + ".",
	}
	deliver := func() error { return app.mail.deliver(r.Context(), []string{to}, message) }
	if typed := request.Settings; typed != nil {
		if len(typed.Password) > 1024 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the password is too long"})
			return
		}
		if err := validateMailSettings(&typed.mailSettings); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		deliver = func() error {
			return app.mail.tryDeliver(r.Context(), typed.mailSettings, typed.Password, typed.ClearPassword, []string{to}, message)
		}
	}
	if err := deliver(); err != nil {
		app.logger.Warn("test email not sent", "error", err)
		status := http.StatusBadGateway
		if errors.Is(err, errNoMailServer) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]string{"error": "Not sent: " + mailProblem(err) + "."})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"sent": to})
}
