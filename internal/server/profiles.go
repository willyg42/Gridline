package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"

	"github.com/99designs/keyring"
)

// secretStore keeps connection secrets (passwords, tokens, key material) out
// of the profile file. The default implementation uses the operating-system
// credential store.
type secretStore interface {
	Get(key string) (string, error)
	Set(key, value string) error
	Delete(key string) error
}

var errSecretNotFound = errors.New("secret not found")

type keyringSecrets struct{ ring keyring.Keyring }

func OpenOSKeyring() (secretStore, error) {
	ring, err := keyring.Open(keyring.Config{
		ServiceName: "Gridline",
		AllowedBackends: []keyring.BackendType{
			keyring.WinCredBackend, keyring.KeychainBackend, keyring.SecretServiceBackend, keyring.KWalletBackend,
		},
	})
	if err != nil {
		return nil, err
	}
	return keyringSecrets{ring: ring}, nil
}

func (store keyringSecrets) Get(key string) (string, error) {
	item, err := store.ring.Get(key)
	if errors.Is(err, keyring.ErrKeyNotFound) {
		return "", errSecretNotFound
	}
	if err != nil {
		return "", err
	}
	return string(item.Data), nil
}

func (store keyringSecrets) Set(key, value string) error {
	return store.ring.Set(keyring.Item{Key: key, Data: []byte(value), Label: "Gridline connection secret"})
}

func (store keyringSecrets) Delete(key string) error {
	err := store.ring.Remove(key)
	if errors.Is(err, keyring.ErrKeyNotFound) {
		return nil
	}
	return err
}

// profileSummary is what the browser sees about a saved connection.
type profileSummary struct {
	Name            string `json:"name"`
	Account         string `json:"account"`
	User            string `json:"user"`
	AuthMethod      string `json:"authMethod"`
	Role            string `json:"role,omitempty"`
	Warehouse       string `json:"warehouse,omitempty"`
	Database        string `json:"database"`
	Schema          string `json:"schema,omitempty"`
	CountMode       string `json:"countMode,omitempty"`
	CountCacheTable string `json:"countCacheTable,omitempty"`
	PrivateKeyFile  string `json:"privateKeyFile,omitempty"`
}

var profileNamePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 _.@-]{0,63}$`)

// ProfileStore persists named connection profiles. Non-secret settings live in
// a JSON file in the user's config directory; secrets live in the OS keychain.
type ProfileStore struct {
	mu      sync.Mutex
	path    string
	secrets secretStore // nil when no OS credential store is available
}

func NewProfileStore(path string, secrets secretStore) *ProfileStore {
	return &ProfileStore{path: path, secrets: secrets}
}

func DefaultProfilePath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Gridline", "connections.json"), nil
}

func (store *ProfileStore) read() ([]profileSummary, error) {
	data, err := os.ReadFile(store.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var profiles []profileSummary
	if err := json.Unmarshal(data, &profiles); err != nil {
		return nil, fmt.Errorf("saved connections file is unreadable: %w", err)
	}
	return profiles, nil
}

func (store *ProfileStore) write(profiles []profileSummary) error {
	if err := os.MkdirAll(filepath.Dir(store.path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(profiles, "", "  ")
	if err != nil {
		return err
	}
	temporary := store.path + ".tmp"
	if err := os.WriteFile(temporary, data, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, store.path)
}

func (store *ProfileStore) List() []profileSummary {
	store.mu.Lock()
	defer store.mu.Unlock()
	profiles, err := store.read()
	if err != nil || profiles == nil {
		return []profileSummary{}
	}
	sort.Slice(profiles, func(i, j int) bool { return strings.ToLower(profiles[i].Name) < strings.ToLower(profiles[j].Name) })
	return profiles
}

func secretKey(profile, field string) string { return "profile:" + profile + ":" + field }

func profileSecrets(request connectionRequest) map[string]string {
	return map[string]string{
		"password": request.Password, "token": request.Token,
		"privateKey": request.PrivateKey, "passphrase": request.Passphrase,
	}
}

// profileNameFor is the name a request is saved under.
func profileNameFor(request connectionRequest) string {
	name := strings.TrimSpace(request.Name)
	if name == "" {
		name = strings.TrimSpace(request.User) + "@" + normalizeAccountIdentifier(request.Account)
	}
	return name
}

// The last connection used is remembered in a small file beside the profiles so
// the app can offer to pick up where the person left off. It holds only a
// profile name, never a secret.
func (store *ProfileStore) lastPath() string {
	return filepath.Join(filepath.Dir(store.path), "last-connection")
}

// Last returns the name of the saved connection used most recently, or "" when
// there is none, it was cleared by disconnecting, or it has since been deleted.
func (store *ProfileStore) Last() string {
	data, err := os.ReadFile(store.lastPath())
	if err != nil {
		return ""
	}
	name := strings.TrimSpace(string(data))
	store.mu.Lock()
	defer store.mu.Unlock()
	profiles, err := store.read()
	if err != nil {
		return ""
	}
	for _, profile := range profiles {
		if strings.EqualFold(profile.Name, name) {
			return profile.Name
		}
	}
	return ""
}

func (store *ProfileStore) SetLast(name string) error {
	if err := os.MkdirAll(filepath.Dir(store.path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(store.lastPath(), []byte(name), 0o600)
}

func (store *ProfileStore) ClearLast() {
	_ = os.Remove(store.lastPath())
}

func (store *ProfileStore) Save(request connectionRequest) error {
	name := profileNameFor(request)
	if !profileNamePattern.MatchString(name) {
		return errors.New("connection names may use letters, numbers, spaces, and . _ @ -")
	}
	summary := profileSummary{
		Name: name, Account: normalizeAccountIdentifier(request.Account), User: strings.TrimSpace(request.User),
		AuthMethod: request.AuthMethod, Role: strings.TrimSpace(request.Role), Warehouse: strings.TrimSpace(request.Warehouse),
		Database: strings.TrimSpace(request.Database), Schema: strings.TrimSpace(request.Schema),
		CountMode: request.CountMode, CountCacheTable: strings.TrimSpace(request.CountCacheTable),
		PrivateKeyFile: strings.TrimSpace(request.PrivateKeyFile),
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	profiles, err := store.read()
	if err != nil {
		return err
	}
	var secretErr error
	for field, value := range profileSecrets(request) {
		if value == "" {
			continue
		}
		if store.secrets == nil {
			secretErr = errors.New("this computer has no password store Gridline can use, so passwords and keys were not saved")
			break
		}
		if err := store.secrets.Set(secretKey(name, field), value); err != nil {
			secretErr = fmt.Errorf("could not keep %s in this computer's password store: %w", field, err)
		}
	}
	replaced := false
	for index := range profiles {
		if strings.EqualFold(profiles[index].Name, name) {
			profiles[index], replaced = summary, true
		}
	}
	if !replaced {
		profiles = append(profiles, summary)
	}
	if err := store.write(profiles); err != nil {
		return err
	}
	return secretErr
}

func (store *ProfileStore) Load(name string) (connectionRequest, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	profiles, err := store.read()
	if err != nil {
		return connectionRequest{}, err
	}
	for _, profile := range profiles {
		if !strings.EqualFold(profile.Name, name) {
			continue
		}
		request := connectionRequest{
			Name: profile.Name, Account: profile.Account, User: profile.User, AuthMethod: profile.AuthMethod,
			Role: profile.Role, Warehouse: profile.Warehouse, Database: profile.Database, Schema: profile.Schema,
			CountMode: profile.CountMode, CountCacheTable: profile.CountCacheTable, PrivateKeyFile: profile.PrivateKeyFile,
		}
		if store.secrets != nil {
			request.Password = store.secret(profile.Name, "password")
			request.Token = store.secret(profile.Name, "token")
			request.PrivateKey = store.secret(profile.Name, "privateKey")
			request.Passphrase = store.secret(profile.Name, "passphrase")
		}
		return request, nil
	}
	return connectionRequest{}, fmt.Errorf("no saved connection named %q", name)
}

func (store *ProfileStore) secret(profile, field string) string {
	value, err := store.secrets.Get(secretKey(profile, field))
	if err != nil {
		return ""
	}
	return value
}

func (store *ProfileStore) Delete(name string) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	profiles, err := store.read()
	if err != nil {
		return err
	}
	kept := profiles[:0]
	var removed string
	for _, profile := range profiles {
		if strings.EqualFold(profile.Name, name) {
			removed = profile.Name
			continue
		}
		kept = append(kept, profile)
	}
	if removed == "" {
		return fmt.Errorf("no saved connection named %q", name)
	}
	if store.secrets != nil {
		for field := range profileSecrets(connectionRequest{}) {
			_ = store.secrets.Delete(secretKey(removed, field))
		}
	}
	return store.write(kept)
}

// mergeProfileRequest applies one-time values from the browser (a fresh MFA
// passcode, or a re-entered secret) on top of a loaded profile.
func mergeProfileRequest(loaded, overlay connectionRequest) connectionRequest {
	merged := loaded
	merged.Passcode = overlay.Passcode
	if overlay.Password != "" {
		merged.Password = overlay.Password
	}
	if overlay.Token != "" {
		merged.Token = overlay.Token
	}
	if overlay.PrivateKey != "" {
		merged.PrivateKey = overlay.PrivateKey
	}
	if overlay.Passphrase != "" {
		merged.Passphrase = overlay.Passphrase
	}
	return merged
}
