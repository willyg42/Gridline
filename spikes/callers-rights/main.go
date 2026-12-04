// Command callers-rights is a throwaway probe, not part of Gridline. Deployed as
// a Snowpark Container Services service with executeAsCaller enabled, it shows
// what a service can learn about the person calling it and whether it can run
// queries as that person. See README.md for how to deploy it and what to read
// from its output.
//
// It never prints a token. It reports only whether each header is present, how
// long it is, and the results of a few harmless queries.
package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
)

const (
	userHeader  = "Sf-Context-Current-User"
	emailHeader = "Sf-Context-Current-User-Email"
	tokenHeader = "Sf-Context-Current-User-Token"

	defaultTokenFile = "/snowflake/session/token"
)

// loginToken is what the driver is given to run queries as the caller: the
// service's own OAuth token, a dot, then the caller token. With no caller token
// it is the service token alone, which runs queries as the service.
func loginToken(serviceToken, callerToken string) string {
	serviceToken = strings.TrimSpace(serviceToken)
	callerToken = strings.TrimSpace(callerToken)
	if callerToken == "" {
		return serviceToken
	}
	return serviceToken + "." + callerToken
}

// headerReport says what arrived without revealing any value that could be used
// as a credential.
type headerReport struct {
	UserPresent  bool   `json:"userPresent"`
	User         string `json:"user,omitempty"`
	EmailPresent bool   `json:"emailPresent"`
	TokenPresent bool   `json:"callerTokenPresent"`
	TokenLength  int    `json:"callerTokenLength"`
}

func reportHeaders(h http.Header) headerReport {
	token := strings.TrimSpace(h.Get(tokenHeader))
	return headerReport{
		UserPresent:  h.Get(userHeader) != "",
		User:         h.Get(userHeader),
		EmailPresent: h.Get(emailHeader) != "",
		TokenPresent: token != "",
		TokenLength:  len(token),
	}
}

// probeResult is the outcome of the same queries run under one identity.
type probeResult struct {
	Identity       string         `json:"identity"`
	Error          string         `json:"error,omitempty"`
	CurrentUser    string         `json:"currentUser,omitempty"`
	CurrentRole    string         `json:"currentRole,omitempty"`
	SecondaryRoles string         `json:"secondaryRoles,omitempty"`
	Warehouse      string         `json:"warehouse,omitempty"`
	ConnectMillis  int64          `json:"connectMillis,omitempty"`
	TokenExpiry    string         `json:"callerTokenExpiry,omitempty"`
	TableRows      map[string]any `json:"table,omitempty"`
}

type settings struct {
	Account, Host, Warehouse, Table string
	TokenFile                       string
}

func settingsFromEnv() settings {
	file := os.Getenv("SNOWFLAKE_TOKEN_FILE")
	if file == "" {
		file = defaultTokenFile
	}
	return settings{
		Account: os.Getenv("SNOWFLAKE_ACCOUNT"), Host: os.Getenv("SNOWFLAKE_HOST"),
		Warehouse: os.Getenv("SPIKE_WAREHOUSE"), Table: os.Getenv("SPIKE_TABLE"), TokenFile: file,
	}
}

// probe connects with the given login token and runs the comparison queries.
// callerToken is only used to ask Snowflake how long that token is valid.
func probe(ctx context.Context, s settings, identity, login, callerToken string) probeResult {
	result := probeResult{Identity: identity}
	config := &gosnowflake.Config{
		Account: s.Account, Host: s.Host, Authenticator: gosnowflake.AuthTypeOAuth,
		Token: login, Warehouse: s.Warehouse, Application: "gridline-identity-spike",
	}
	started := time.Now()
	db := sql.OpenDB(gosnowflake.NewConnector(gosnowflake.SnowflakeDriver{}, *config))
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err := db.PingContext(ctx); err != nil {
		result.Error = "connect: " + err.Error()
		return result
	}
	result.ConnectMillis = time.Since(started).Milliseconds()
	row := db.QueryRowContext(ctx, "SELECT CURRENT_USER(), CURRENT_ROLE(), CURRENT_SECONDARY_ROLES(), CURRENT_WAREHOUSE()")
	var user, role, secondary, warehouse sql.NullString
	if err := row.Scan(&user, &role, &secondary, &warehouse); err != nil {
		result.Error = "identity query: " + err.Error()
		return result
	}
	result.CurrentUser, result.CurrentRole, result.SecondaryRoles, result.Warehouse = user.String, role.String, secondary.String, warehouse.String
	if callerToken != "" {
		var expiry sql.NullString
		if err := db.QueryRowContext(ctx, "SELECT SYSTEM$GET_SERVICE_CALLER_TOKEN_EXPIRY(?)", callerToken).Scan(&expiry); err != nil {
			result.TokenExpiry = "unavailable: " + err.Error()
		} else {
			result.TokenExpiry = expiry.String
		}
	}
	if s.Table != "" {
		result.TableRows = tableProbe(ctx, db, s.Table)
	}
	return result
}

// tableProbe counts rows in the table named by SPIKE_TABLE, so two identities
// with different access policies can be compared. The name comes from the
// deployer's environment, never from a request.
func tableProbe(ctx context.Context, db *sql.DB, table string) map[string]any {
	out := map[string]any{"name": table}
	var count int64
	if err := db.QueryRowContext(ctx, "SELECT COUNT(*) FROM "+table).Scan(&count); err != nil {
		out["error"] = err.Error()
		return out
	}
	out["count"] = count
	return out
}

func serviceToken(path string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("read service token: %w", err)
	}
	return strings.TrimSpace(string(data)), nil
}

type report struct {
	Headers headerReport `json:"headers"`
	Caller  *probeResult `json:"asCaller,omitempty"`
	Service *probeResult `json:"asService,omitempty"`
	Notes   []string     `json:"notes"`
	Elapsed int64        `json:"elapsedMillis"`
}

func handler(s settings) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
		defer cancel()
		out := report{Headers: reportHeaders(r.Header)}
		base, err := serviceToken(s.TokenFile)
		if err != nil {
			out.Notes = append(out.Notes, err.Error())
		} else {
			callerToken := strings.TrimSpace(r.Header.Get(tokenHeader))
			if callerToken != "" {
				res := probe(ctx, s, "caller", loginToken(base, callerToken), callerToken)
				out.Caller = &res
			} else {
				out.Notes = append(out.Notes, "no caller token header: executeAsCaller is off or the request did not come through authenticated ingress")
			}
			res := probe(ctx, s, "service", loginToken(base, ""), "")
			out.Service = &res
		}
		out.Elapsed = time.Since(started).Milliseconds()
		w.Header().Set("Content-Type", "application/json")
		enc := json.NewEncoder(w)
		enc.SetIndent("", "  ")
		if err := enc.Encode(out); err != nil {
			log.Printf("write response: %v", err)
		}
	}
}

func main() {
	s := settingsFromEnv()
	if s.Account == "" || s.Host == "" {
		log.Fatal(errors.New("SNOWFLAKE_ACCOUNT and SNOWFLAKE_HOST must be set (Snowflake sets them inside a service)"))
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.Handle("/", handler(s))
	addr := ":8080"
	log.Printf("identity spike listening on %s", addr)
	log.Fatal((&http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}).ListenAndServe())
}
