package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The mail server of a hosted deployment is the operator's: it comes from the
// environment (GRIDLINE_MAIL_*), cannot be changed or tried from the browser,
// and may be held to recipients of the domains the operator names.

// MailConfig is a mail server set by the operator.
type MailConfig struct {
	settings mailSettings
	password string
	// passwordFile is read again for each message, so that a secret changed
	// where it is mounted is used without a restart.
	passwordFile string
	domains      []string
}

// MailFromEnvironment reads GRIDLINE_MAIL_*; nil when no host is named.
func MailFromEnvironment(get func(string) string) (*MailConfig, error) {
	value := func(name string) string { return strings.TrimSpace(get("GRIDLINE_MAIL_" + name)) }
	config := &MailConfig{passwordFile: value("PASSWORD_FILE"), password: get("GRIDLINE_MAIL_PASSWORD")}
	config.settings = mailSettings{Host: value("HOST"), Security: strings.ToLower(value("SECURITY")), From: value("FROM"), Username: value("USER")}
	if config.settings.Host == "" {
		for _, name := range []string{"PORT", "SECURITY", "FROM", "USER", "PASSWORD", "PASSWORD_FILE", "ALLOWED_DOMAINS"} {
			if value(name) != "" {
				return nil, fmt.Errorf("GRIDLINE_MAIL_%s needs GRIDLINE_MAIL_HOST, the mail server", name)
			}
		}
		return nil, nil
	}
	if config.settings.Security == "" {
		config.settings.Security = "starttls"
	}
	if text := value("PORT"); text != "" {
		port, err := strconv.Atoi(text)
		if err != nil {
			return nil, errors.New("GRIDLINE_MAIL_PORT is a number from 1 to 65535, usually 587")
		}
		config.settings.Port = port
	}
	if err := validateMailSettings(&config.settings); err != nil {
		return nil, fmt.Errorf("GRIDLINE_MAIL_*: %w", err)
	}
	if config.password != "" && config.passwordFile != "" {
		return nil, errors.New("set GRIDLINE_MAIL_PASSWORD or GRIDLINE_MAIL_PASSWORD_FILE, not both")
	}
	if config.passwordFile != "" {
		if _, err := os.Stat(config.passwordFile); err != nil {
			return nil, errors.New("the file named by GRIDLINE_MAIL_PASSWORD_FILE cannot be read")
		}
	}
	for _, domain := range strings.Split(value("ALLOWED_DOMAINS"), ",") {
		domain = strings.ToLower(strings.TrimPrefix(strings.TrimSpace(domain), "@"))
		if domain == "" {
			continue
		}
		if !plainAddress("someone@" + domain) {
			return nil, fmt.Errorf("GRIDLINE_MAIL_ALLOWED_DOMAINS: %q is not a domain", domain)
		}
		config.domains = append(config.domains, domain)
	}
	return config, nil
}

// WithOperatorMail sends a hosted deployment's scheduled emails through the
// mail server its operator set.
func WithOperatorMail(config *MailConfig) RuntimeOption {
	return func(app *application) {
		app.mail = newMailStore("", nil, app.logger)
		settings := config.settings
		app.mail.settings, app.mail.operator = &settings, config
	}
}

// operatorPassword is the password to send with now.
func (config *MailConfig) operatorPassword() (string, error) {
	if config.passwordFile == "" {
		return config.password, nil
	}
	data, err := os.ReadFile(config.passwordFile)
	if err != nil {
		return "", errors.New("the mail server's password could not be read by the server")
	}
	return strings.TrimRight(string(data), "\r\n"), nil
}

// allows checks recipients against the domains the operator named.
func (store *mailStore) allows(to []string) error {
	if store.operator == nil || len(store.operator.domains) == 0 {
		return nil
	}
	for _, address := range bareAddresses(to) {
		domain := strings.ToLower(address[strings.LastIndexByte(address, '@')+1:])
		if !slices.Contains(store.operator.domains, domain) {
			return fmt.Errorf("%s cannot be emailed from here; the domains allowed are %s", address, strings.Join(store.operator.domains, ", "))
		}
	}
	return nil
}

// through is the same mail server with `around` called for each message, which
// sends it by calling send.
func (store *mailStore) through(around func(ctx context.Context, to []string, send func() error) error) *mailStore {
	store.mu.Lock()
	defer store.mu.Unlock()
	return &mailStore{secrets: store.secrets, settings: store.settings, password: store.password, operator: store.operator, logger: store.logger,
		send: func(ctx context.Context, settings mailSettings, password string, to []string, message []byte) error {
			return around(ctx, to, func() error { return store.send(ctx, settings, password, to, message) })
		}}
}

// checkRecipients is what a hosted deployment asks of a schedule's recipients
// beside their being addresses.
func (app application) checkRecipients(to []string) error {
	switch {
	case app.hosted == nil:
		return nil
	case app.mail == nil:
		return errors.New("email is not set up here, and scheduled exports are only emailed; tell whoever runs Gridline here")
	case len(to) == 0:
		return errors.New("give at least one person to email: the server keeps no files. To stop the emails, pause or delete the schedule")
	}
	return app.mail.allows(to)
}

// auditRefusal records that somebody asked to email people outside the domains
// allowed. A list refused for another reason is no matter for the log.
func (app application) auditRefusal(r *http.Request, schedule exportSchedule, to []string) {
	if app.hosted == nil || app.mail == nil {
		return
	}
	if err := app.mail.allows(to); err != nil {
		app.audit.later(refusedEvent(principalFrom(r.Context()).ID, schedule, to, err))
	}
}

// hostedWords puts what a run says for someone at their own computer in words
// for a hosted deployment.
func (app application) hostedWords(text string) string {
	if app.hosted == nil {
		return text
	}
	return strings.NewReplacer(
		"File › Download support bundle has the details", "whoever runs Gridline here has the details in its log",
		"The settings are in File › Scheduled exports › Email settings", "Tell whoever runs Gridline here",
	).Replace(text)
}

// runContext is what a scheduled run works under: on a hosted deployment it
// names the owner, and ends when the run may not go on.
func (app application) runContext() context.Context {
	if app.runCtx != nil {
		return app.runCtx
	}
	return context.Background()
}

// scheduleZone keeps the time zone the browser names for a new schedule. On a
// local run the computer's own clock tells the time.
func (app application) scheduleZone(name string) (string, error) {
	if app.hosted == nil {
		return "", nil
	}
	if name == "" || strings.EqualFold(name, "local") || len(name) > 64 {
		return "UTC", nil
	}
	if _, err := time.LoadLocation(name); err != nil {
		return "", errors.New("the time zone is not known")
	}
	return name, nil
}
