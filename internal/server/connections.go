package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/snowflake"
)

// Connection methods accepted from the browser. They map onto the
// SNOWFLAKE_AUTH_MODE values understood by snowflakeDriverConfig.
var connectionAuthModes = map[string]string{
	"external_browser": "external_browser",
	"password":         "password",
	"key_pair":         "key_pair",
	"pat":              "pat",
}

var connectionCountModes = map[string]bool{"": true, "off": true, "exact": true, "async": true}

// connectionRequest is the body of POST /api/v1/connection. Secrets in it are
// used to open the connection and are never echoed back or logged.
type connectionRequest struct {
	Profile         string `json:"profile,omitempty"`
	Name            string `json:"name,omitempty"`
	Remember        bool   `json:"remember,omitempty"`
	Account         string `json:"account"`
	User            string `json:"user"`
	AuthMethod      string `json:"authMethod"`
	Password        string `json:"password,omitempty"`
	Passcode        string `json:"passcode,omitempty"`
	Token           string `json:"token,omitempty"`
	PrivateKey      string `json:"privateKey,omitempty"`
	PrivateKeyFile  string `json:"privateKeyFile,omitempty"`
	Passphrase      string `json:"passphrase,omitempty"`
	Warehouse       string `json:"warehouse"`
	Role            string `json:"role"`
	Database        string `json:"database"`
	Schema          string `json:"schema"`
	CountMode       string `json:"countMode,omitempty"`
	CountCacheTable string `json:"countCacheTable,omitempty"`
}

// connectionInfo is the non-secret description of the active connection.
type connectionInfo struct {
	State      string `json:"state"` // "demo" or "connected"
	Managed    bool   `json:"managed"`
	Account    string `json:"account,omitempty"`
	User       string `json:"user,omitempty"`
	AuthMethod string `json:"authMethod,omitempty"`
	Role       string `json:"role,omitempty"`
	Warehouse  string `json:"warehouse,omitempty"`
	Database   string `json:"database,omitempty"`
	Schema     string `json:"schema,omitempty"`
	CountMode  string `json:"countMode,omitempty"`
}

var errConnectionManaged = errors.New("this deployment is configured by its environment; connections cannot be changed from the browser")

var errConnectionBusy = errors.New("another connection attempt is already in progress")

type connectionError struct {
	message string
	// unreached says Snowflake was not reached at all, as before the network
	// is up, so no sign-in was tried.
	unreached bool
}

func (err connectionError) Error() string { return err.message }

// providerFactory opens a Snowflake provider; replaced in tests.
type providerFactory func(snowflake.Settings) (model.TableProvider, error)

func defaultProviderFactory(settings snowflake.Settings) (model.TableProvider, error) {
	provider, err := snowflake.NewProvider(settings)
	if err != nil {
		return nil, err
	}
	return provider, nil
}

// connectionManager owns the active data provider so the browser can switch
// between the demo dataset and any Snowflake account while the server runs.
type connectionManager struct {
	mu         sync.RWMutex
	provider   model.TableProvider
	info       connectionInfo
	connecting bool
	onChange   func()
	open       providerFactory
	profiles   *ProfileStore
	// extras are connections added next to the primary one, by id. See
	// docs/multi-connection-design.md.
	extras map[string]*extraConnection
}

// extraConnection is a connection opened in addition to the primary one.
type extraConnection struct {
	provider model.TableProvider
	info     connectionInfo
}

func newConnectionManager(provider model.TableProvider, info connectionInfo, profiles *ProfileStore) *connectionManager {
	return &connectionManager{provider: provider, info: info, open: defaultProviderFactory, profiles: profiles}
}

func (manager *connectionManager) Provider() model.TableProvider {
	manager.mu.RLock()
	defer manager.mu.RUnlock()
	return manager.provider
}

func (manager *connectionManager) Info() connectionInfo {
	manager.mu.RLock()
	defer manager.mu.RUnlock()
	return manager.info
}

func (manager *connectionManager) setOnChange(fn func()) {
	manager.mu.Lock()
	manager.onChange = fn
	manager.mu.Unlock()
}

// Connect opens a Snowflake connection from the request and swaps it in. The
// previous provider keeps serving until the new one is verified.
func (manager *connectionManager) Connect(request connectionRequest) (connectionInfo, error) {
	if manager.Info().Managed {
		return connectionInfo{}, errConnectionManaged
	}
	manager.mu.Lock()
	if manager.connecting {
		manager.mu.Unlock()
		return connectionInfo{}, errConnectionBusy
	}
	manager.connecting = true
	manager.mu.Unlock()
	defer func() {
		manager.mu.Lock()
		manager.connecting = false
		manager.mu.Unlock()
	}()

	request, provider, info, err := manager.openRequest(request)
	if err != nil {
		return connectionInfo{}, err
	}

	manager.mu.Lock()
	previous := manager.provider
	manager.provider, manager.info = provider, info
	onChange := manager.onChange
	manager.mu.Unlock()
	if onChange != nil {
		onChange()
	}
	CloseProvider(previous)

	if request.Remember && manager.profiles != nil {
		if err := manager.profiles.Save(request); err != nil {
			return info, connectionError{message: "connected, but the connection could not be saved: " + err.Error()}
		}
		request.Profile = profileNameFor(request)
	}
	if request.Profile != "" && manager.profiles != nil {
		// A failure to remember it must not fail a connection that worked.
		_ = manager.profiles.SetLast(request.Profile)
	}
	return info, nil
}

// openRequest opens a provider from a connection request, filling the request
// in from a saved profile when it names one.
func (manager *connectionManager) openRequest(request connectionRequest) (connectionRequest, model.TableProvider, connectionInfo, error) {
	if request.Profile != "" {
		if manager.profiles == nil {
			return request, nil, connectionInfo{}, connectionError{message: "saved connections are not available"}
		}
		loaded, err := manager.profiles.Load(request.Profile)
		if err != nil {
			return request, nil, connectionInfo{}, connectionError{message: err.Error()}
		}
		request = mergeProfileRequest(loaded, request)
		request.Profile = loaded.Name
	}
	settings, err := settingsFromConnectionRequest(request)
	if err != nil {
		return request, nil, connectionInfo{}, err
	}
	provider, err := manager.open(settings)
	if err != nil {
		return request, nil, connectionInfo{}, friendlyConnectionError(err)
	}
	info := connectionInfo{
		State: "connected", Account: settings.Account, User: settings.User, AuthMethod: request.AuthMethod,
		Role: settings.Role, Warehouse: settings.Warehouse, Database: settings.Database, Schema: settings.Schema,
		CountMode: settings.CountMode,
	}
	return request, provider, info, nil
}

// Disconnect closes the Snowflake connection and returns to the demo dataset.
func (manager *connectionManager) Disconnect() (connectionInfo, error) {
	if manager.Info().Managed {
		return connectionInfo{}, errConnectionManaged
	}
	if manager.profiles != nil {
		// Disconnecting is a choice: do not offer to reconnect on the next launch.
		manager.profiles.ClearLast()
	}
	manager.mu.Lock()
	previous := manager.provider
	manager.provider, manager.info = demo.Provider{}, connectionInfo{State: "demo"}
	info, onChange := manager.info, manager.onChange
	manager.mu.Unlock()
	if onChange != nil {
		onChange()
	}
	CloseProvider(previous)
	return info, nil
}

func CloseProvider(provider model.TableProvider) {
	if closer, ok := provider.(interface{ Close() error }); ok {
		_ = closer.Close()
	}
}

var accountSuffix = regexp.MustCompile(`(?i)\.snowflakecomputing\.com.*$`)

// normalizeAccountIdentifier accepts what people actually paste: a full
// https URL, a hostname, or the bare identifier.
//
// A Snowsight address (app.snowflake.com/myorg/myaccount/..., or the older
// app.snowflake.com/us-east-2.aws/xy12345/...) is turned into the identifier it
// names; anything after the host, such as a path, query or fragment, is dropped.
func normalizeAccountIdentifier(raw string) string {
	account := strings.TrimSpace(raw)
	if index := strings.Index(account, "://"); index >= 0 {
		account = account[index+3:]
	}
	if index := strings.IndexAny(account, "?#"); index >= 0 {
		account = account[:index]
	}
	if host, path, found := strings.Cut(account, "/"); found {
		if lowered := strings.ToLower(host); lowered == "app.snowflake.com" || strings.HasSuffix(lowered, ".snowflake.com") && !strings.HasSuffix(lowered, ".snowflakecomputing.com") {
			segments := strings.FieldsFunc(path, func(r rune) bool { return r == '/' })
			switch {
			case len(segments) >= 2 && strings.Contains(segments[0], "."):
				return segments[1] + "." + segments[0]
			case len(segments) >= 2:
				return segments[0] + "-" + segments[1]
			}
		}
		account = host
	}
	account = accountSuffix.ReplaceAllString(account, "")
	return strings.Trim(account, "/ ")
}

var connectionFieldNames = strings.NewReplacer(
	"SNOWFLAKE_ACCOUNT", "Account",
	"SNOWFLAKE_USER", "User",
	"SNOWFLAKE_PASSWORD", "Password",
	"SNOWFLAKE_PAT", "Access token",
	"SNOWFLAKE_PRIVATE_KEY_FILE or SNOWFLAKE_PRIVATE_KEY", "a private key",
	"SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE or SNOWFLAKE_PRIVATE_KEY_PASSPHRASE", "the key passphrase",
	"SNOWFLAKE_PRIVATE_KEY_PASSPHRASE", "the key passphrase",
	"SNOWFLAKE_SOURCE", "Source",
	"SNOWFLAKE_COUNT_MODE", "Count mode",
	"SNOWFLAKE_COUNT_CACHE_TABLE", "Count cache table",
)

// connectionProblems turns what Snowflake and the network report into a
// sentence a person can act on; the first match wins. The detailed provider
// text is not shown.
var connectionProblems = []struct {
	markers []string
	message string
}{
	{[]string{"HTTP: 404", "no such host", "failed to find account"},
		"Snowflake could not find that account. Check the account identifier (for example myorg-myaccount), or paste the address you use to sign in."},
	{[]string{"390100", "Incorrect username or password"},
		"Snowflake did not accept that user name and password. Check both, and that the user can sign in with a password."},
	{[]string{"390144", "JWT token is invalid"},
		"Snowflake did not accept that key pair. Check that the key belongs to this user and that its public half is registered on the user."},
	{[]string{"390303", "Invalid OAuth access token", "programmatic access token"},
		"Snowflake did not accept that access token. It may have expired, been revoked, or belong to another user."},
	{[]string{"390189", "role '"},
		"That role does not exist or this user cannot use it. Leave the role empty to use the user's default role."},
	{[]string{"390201", "requested database does not exist"},
		"That database does not exist or this role cannot see it. Check the name, or try another role."},
	{[]string{"000606", "no active warehouse", "warehouse '"},
		"No warehouse is available to run queries. Enter a warehouse this role can use, or ask for one to be set as the user's default."},
	{[]string{"failed to get saml response", "authentication timed out"},
		"The sign-in window was closed or timed out before it finished. Try again and complete the sign-in in your browser."},
	{[]string{"context deadline exceeded", "i/o timeout", "connection refused", "dial tcp", "TLS handshake timeout"},
		"Could not reach Snowflake. Check your network connection, proxy and VPN, then try again."},
}

// neverReached says whether a sign-in failed before it reached Snowflake. An
// answer that did not come in time is not among them: a sign-in may be waiting
// for somebody to approve it.
func neverReached(lowered string) bool {
	return slices.ContainsFunc([]string{"no such host", "dial tcp", "connection refused", "network is unreachable"}, func(marker string) bool {
		return strings.Contains(lowered, marker)
	})
}

func friendlyConnectionError(err error) error {
	message := err.Error()
	lowered := strings.ToLower(message)
	for _, problem := range connectionProblems {
		for _, marker := range problem.markers {
			if strings.Contains(lowered, strings.ToLower(marker)) {
				return connectionError{message: problem.message, unreached: neverReached(lowered)}
			}
		}
	}
	return connectionError{message: connectionFieldNames.Replace(message), unreached: neverReached(lowered)}
}

func settingsFromConnectionRequest(request connectionRequest) (snowflake.Settings, error) {
	mode, ok := connectionAuthModes[strings.TrimSpace(request.AuthMethod)]
	if !ok {
		return snowflake.Settings{}, connectionError{message: "Choose how to sign in: single sign-on, password, key pair, or access token."}
	}
	if !connectionCountModes[request.CountMode] {
		return snowflake.Settings{}, connectionError{message: "Count mode must be off, exact, or async."}
	}
	settings := snowflake.Settings{
		AuthMode: mode, Account: normalizeAccountIdentifier(request.Account), User: strings.TrimSpace(request.User),
		Password: request.Password, Passcode: strings.TrimSpace(request.Passcode), AccessToken: strings.TrimSpace(request.Token),
		PrivateKeyPEM: request.PrivateKey, PrivateKeyFile: strings.TrimSpace(request.PrivateKeyFile), Passphrase: request.Passphrase,
		Warehouse: strings.TrimSpace(request.Warehouse), Role: strings.TrimSpace(request.Role),
		Database: strings.TrimSpace(request.Database), Schema: strings.TrimSpace(request.Schema),
		CountMode: strings.ToLower(strings.TrimSpace(request.CountMode)), CountCacheTable: strings.TrimSpace(request.CountCacheTable),
		CountCacheTTL: "24h", CountTimeout: "30m",
		// A person at their own desk expects the search box to work; the
		// cost is bounded by searching at most eight text columns.
		SearchColumns: "auto",
	}
	if settings.CountMode == "" {
		settings.CountMode = "exact"
	}
	if settings.PrivateKeyFile != "" && strings.TrimSpace(settings.PrivateKeyPEM) != "" {
		settings.PrivateKeyPEM = ""
	}
	return settings, nil
}

// ---- HTTP handlers ----

func (app application) handleConnection(w http.ResponseWriter, r *http.Request) {
	if app.connections == nil {
		writeJSON(w, http.StatusOK, connectionInfo{State: "demo", Managed: true})
		return
	}
	switch r.Method {
	case http.MethodGet:
		response := map[string]any{"connection": app.connections.Info(), "workbooks": app.workbooks != nil, "largeExports": app.staged != nil, "audit": app.audit != nil}
		if app.callers != nil {
			response["person"] = principalFrom(r.Context()).ID
			if len(app.demoPeople) > 0 {
				response["demoPeople"] = app.demoPeople
			}
		}
		if app.staged != nil && app.exports != nil {
			// The browser offers a large export when more rows match than a
			// direct download holds.
			response["exportRowLimit"] = app.exports.rowLimit
			response["largeExportRowLimit"] = app.staged.rowLimit
		}
		if app.connections.profiles != nil {
			response["profiles"] = app.connections.profiles.List()
			if last := app.connections.profiles.Last(); last != "" {
				response["lastProfile"] = last
			}
		}
		if again := app.unattended.reconnecting(); again != nil {
			response["reconnecting"] = again
		}
		writeJSON(w, http.StatusOK, response)
	case http.MethodPost:
		var request connectionRequest
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
		if err := decoder.Decode(&request); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid connection request"})
			return
		}
		info, err := app.connections.Connect(request)
		app.writeConnectionResult(w, info, err)
	case http.MethodDelete:
		info, err := app.connections.Disconnect()
		app.writeConnectionResult(w, info, err)
	default:
		w.Header().Set("Allow", "GET, POST, DELETE")
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
	}
}

func (app application) writeConnectionResult(w http.ResponseWriter, info connectionInfo, err error) {
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, map[string]any{"connection": info})
	case errors.Is(err, errConnectionManaged):
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
	case errors.Is(err, errConnectionBusy):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	default:
		// The connection itself may have succeeded (info set) even when saving
		// the profile failed; report both so the UI can refresh.
		status := http.StatusBadRequest
		body := map[string]any{"error": err.Error()}
		if info.State == "connected" {
			status = http.StatusOK
			body["connection"] = info
			body["warning"] = err.Error()
			delete(body, "error")
		} else {
			app.logger.Warn("connection attempt failed", "error", err)
		}
		writeJSON(w, status, body)
	}
}

func (app application) handleConnectionProfile(w http.ResponseWriter, r *http.Request) {
	if app.connections == nil || app.connections.profiles == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "saved connections are not available"})
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/api/v1/connection/profiles/")
	if r.Method != http.MethodDelete || name == "" {
		w.Header().Set("Allow", "DELETE")
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	if err := app.connections.profiles.Delete(name); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profiles": app.connections.profiles.List()})
}

// ---- local-only request protection ----

// LocalGuard defends a server bound to the loopback interface against DNS
// rebinding and cross-site requests: the browser must reach it through a
// loopback host name, and state-changing requests must come from the same
// origin. It is only installed when the listener is loopback-only.
func LocalGuard(allowedHosts []string, next http.Handler) http.Handler {
	allowed := map[string]bool{"localhost": true, "127.0.0.1": true, "::1": true}
	for _, host := range allowedHosts {
		if host = strings.ToLower(strings.TrimSpace(host)); host != "" {
			allowed[host] = true
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if stripped, _, err := net.SplitHostPort(host); err == nil {
			host = stripped
		}
		host = strings.Trim(strings.ToLower(host), "[]")
		if !allowed[host] {
			http.Error(w, "unexpected host", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			if origin := r.Header.Get("Origin"); origin != "" {
				if !strings.EqualFold(strings.TrimPrefix(strings.TrimPrefix(origin, "http://"), "https://"), r.Host) {
					http.Error(w, "cross-origin request refused", http.StatusForbidden)
					return
				}
			}
			if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
				http.Error(w, "cross-site request refused", http.StatusForbidden)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func IsLoopbackListen(address string) bool {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return false
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func (info connectionInfo) String() string {
	if info.State != "connected" {
		return "demo"
	}
	return fmt.Sprintf("%s (%s)", info.Account, info.User)
}

// ---- connections added next to the primary one ----

const maxExtraConnections = 3

var (
	errTooManyConnections = errors.New("close one of the other connections before adding another")
	errNoSuchConnection   = errors.New("that connection was closed")
)

// extraConnectionView is what the browser sees of an added connection: an id
// and the same non-secret description as the primary one.
type extraConnectionView struct {
	ID         string         `json:"id"`
	Connection connectionInfo `json:"connection"`
	// Warning says the connection is open but could not be saved as asked.
	Warning string `json:"warning,omitempty"`
}

// AddConnection opens another connection beside the primary one, which keeps
// serving. It never resets the primary connection's sessions or caches.
func (manager *connectionManager) AddConnection(request connectionRequest) (extraConnectionView, error) {
	if manager.Info().Managed {
		return extraConnectionView{}, errConnectionManaged
	}
	manager.mu.RLock()
	count := len(manager.extras)
	manager.mu.RUnlock()
	if count >= maxExtraConnections {
		return extraConnectionView{}, errTooManyConnections
	}
	// "Remember" saves the connection as a profile, secrets in the system
	// credential store. The last-used profile stays the primary connection's: an
	// added connection is offered from the saved list, never reopened by itself.
	remember := request.Remember && request.Profile == ""
	request.Remember = false
	if remember && strings.TrimSpace(request.Name) == "" {
		request.Name = addedProfileName(request)
	}
	request, provider, info, err := manager.openRequest(request)
	if err != nil {
		return extraConnectionView{}, err
	}
	id, err := model.NewID()
	if err != nil {
		CloseProvider(provider)
		return extraConnectionView{}, err
	}
	manager.mu.Lock()
	if len(manager.extras) >= maxExtraConnections {
		manager.mu.Unlock()
		CloseProvider(provider)
		return extraConnectionView{}, errTooManyConnections
	}
	if manager.extras == nil {
		manager.extras = make(map[string]*extraConnection)
	}
	manager.extras[id] = &extraConnection{provider: provider, info: info}
	manager.mu.Unlock()
	view := extraConnectionView{ID: id, Connection: info}
	if remember {
		if manager.profiles == nil {
			view.Warning = "connected, but saved connections are not available here, so it was not remembered"
		} else if err := manager.profiles.Save(request); err != nil {
			view.Warning = "connected, but the connection could not be saved: " + err.Error()
		}
	}
	return view, nil
}

// addedProfileName is the name an added connection is saved under: who and
// where, plus the role, because one person may add the same account in two
// roles and each needs its own saved entry.
func addedProfileName(request connectionRequest) string {
	name := profileNameFor(request)
	if role := strings.TrimSpace(request.Role); role != "" {
		name += " " + role
	}
	return name
}

// RemoveConnection closes an added connection. It reports whether there was one.
func (manager *connectionManager) RemoveConnection(id string) bool {
	manager.mu.Lock()
	extra, ok := manager.extras[id]
	delete(manager.extras, id)
	manager.mu.Unlock()
	if ok {
		CloseProvider(extra.provider)
	}
	return ok
}

// ExtraProvider returns the provider of an added connection.
func (manager *connectionManager) ExtraProvider(id string) (model.TableProvider, bool) {
	manager.mu.RLock()
	defer manager.mu.RUnlock()
	extra, ok := manager.extras[id]
	if !ok {
		return nil, false
	}
	return extra.provider, true
}

// extraUser is the Snowflake user of an added connection, or "" when it is
// not open.
func (manager *connectionManager) extraUser(id string) string {
	manager.mu.RLock()
	defer manager.mu.RUnlock()
	if extra, ok := manager.extras[id]; ok {
		return extra.info.User
	}
	return ""
}

// Connections lists the added connections, oldest id first.
func (manager *connectionManager) Connections() []extraConnectionView {
	manager.mu.RLock()
	defer manager.mu.RUnlock()
	views := make([]extraConnectionView, 0, len(manager.extras))
	for id, extra := range manager.extras {
		views = append(views, extraConnectionView{ID: id, Connection: extra.info})
	}
	sort.Slice(views, func(i, j int) bool { return views[i].ID < views[j].ID })
	return views
}

// CloseAll closes the primary connection and every added one, at shutdown.
func (manager *connectionManager) CloseAll() {
	manager.mu.Lock()
	primary := manager.provider
	extras := manager.extras
	manager.extras = nil
	manager.mu.Unlock()
	CloseProvider(primary)
	for _, extra := range extras {
		CloseProvider(extra.provider)
	}
}

func (app application) handleConnections(w http.ResponseWriter, r *http.Request) {
	if app.connections == nil || app.connections.Info().Managed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": errConnectionManaged.Error()})
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"connections": app.connections.Connections(), "max": maxExtraConnections})
	case http.MethodPost:
		var request connectionRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&request); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid connection request"})
			return
		}
		view, err := app.connections.AddConnection(request)
		switch {
		case err == nil:
			writeJSON(w, http.StatusCreated, view)
		case errors.Is(err, errTooManyConnections):
			writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		default:
			app.writeConnectionResult(w, connectionInfo{}, err)
		}
	default:
		w.Header().Set("Allow", "GET, POST")
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
	}
}

func (app application) handleConnectionByID(w http.ResponseWriter, r *http.Request) {
	if app.connections == nil || app.connections.Info().Managed {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": errConnectionManaged.Error()})
		return
	}
	if r.Method != http.MethodDelete {
		w.Header().Set("Allow", "DELETE")
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	id := r.PathValue("id")
	if !app.connections.RemoveConnection(id) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": errNoSuchConnection.Error()})
		return
	}
	// What was made on the connection goes with it.
	app.sessions.stopOwner(ownerID(localPrincipal.ID, id))
	w.WriteHeader(http.StatusNoContent)
}

// connectionHeader names, in a request, the added connection it runs on. A
// request without it runs on the primary connection.
const connectionHeader = "X-Gridline-Connection"

type connectionContextKey struct{}

// withConnection records the added connection a request runs on.
func withConnection(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, connectionContextKey{}, id)
}

// connectionFrom returns the added connection a request runs on, or "".
func connectionFrom(ctx context.Context) string {
	id, _ := ctx.Value(connectionContextKey{}).(string)
	return id
}

// ownerID is the key everything cached for a request is stored under: the
// person, and the added connection when there is one, so the same source name
// on two connections never shares a page, count or result.
func ownerID(person, connection string) string {
	if connection == "" {
		return person
	}
	return person + "#" + connection
}

// ownerFrom is ownerID for the request in ctx.
func ownerFrom(ctx context.Context) string {
	owner := ownerID(principalFrom(ctx).ID, connectionFrom(ctx))
	// A pinned time reads different rows, so it never shares a cache entry.
	if at, ok := model.AsOfFrom(ctx); ok {
		owner += "@" + at.Format(time.RFC3339)
	}
	return owner
}
