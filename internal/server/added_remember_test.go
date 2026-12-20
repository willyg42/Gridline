package server

import (
	"errors"
	"os"
	"strings"
	"testing"
)

func connectMain(t *testing.T, manager *connectionManager) {
	t.Helper()
	if _, err := manager.Connect(connectionRequest{Account: "org-main", User: "ada", AuthMethod: "password", Password: "main-secret"}); err != nil {
		t.Fatal(err)
	}
}

func TestAnAddedConnectionIsSavedWhenRememberedAndNeverBecomesTheLastOne(t *testing.T) {
	manager, _, secrets := testManager(t, false)
	connectMain(t, manager)
	view, err := manager.AddConnection(connectionRequest{Remember: true, Account: "org-west", User: "ben", Role: "ANALYST", AuthMethod: "password", Password: "west-secret"})
	if err != nil || view.Warning != "" {
		t.Fatalf("add: %v %q", err, view.Warning)
	}
	profiles := manager.profiles.List()
	if len(profiles) != 1 || profiles[0].Name != "ben@org-west ANALYST" || profiles[0].Role != "ANALYST" {
		t.Fatalf("saved = %+v", profiles)
	}
	if secrets[secretKey("ben@org-west ANALYST", "password")] != "west-secret" {
		t.Errorf("the password belongs in the credential store: %v", secrets)
	}
	if manager.profiles.Last() != "" {
		t.Errorf("an added connection must not be reopened by itself, last = %q", manager.profiles.Last())
	}
	file, _ := os.ReadFile(manager.profiles.path)
	if strings.Contains(string(file), "west-secret") {
		t.Error("the profile file must hold no secret")
	}
}

func TestTwoRolesOnOneAccountAreSavedSeparately(t *testing.T) {
	manager, _, _ := testManager(t, false)
	connectMain(t, manager)
	for _, role := range []string{"ANALYST", "ADMIN"} {
		if _, err := manager.AddConnection(connectionRequest{Remember: true, Account: "org-west", User: "ben", Role: role, AuthMethod: "password", Password: "x"}); err != nil {
			t.Fatal(err)
		}
	}
	if got := len(manager.profiles.List()); got != 2 {
		t.Fatalf("one saved entry per role, got %d", got)
	}
}

func TestAnAddedConnectionNotRememberedIsNotSaved(t *testing.T) {
	manager, _, _ := testManager(t, false)
	connectMain(t, manager)
	if _, err := manager.AddConnection(connectionRequest{Account: "org-west", User: "ben", AuthMethod: "password", Password: "x"}); err != nil {
		t.Fatal(err)
	}
	if got := manager.profiles.List(); len(got) != 0 {
		t.Fatalf("saved = %+v", got)
	}
}

func TestAddingFromASavedConnectionSavesNothingNew(t *testing.T) {
	manager, _, _ := testManager(t, false)
	connectMain(t, manager)
	if _, err := manager.AddConnection(connectionRequest{Name: "west", Remember: true, Account: "org-west", User: "ben", AuthMethod: "password", Password: "x"}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AddConnection(connectionRequest{Profile: "west", Remember: true}); err != nil {
		t.Fatal(err)
	}
	if got := len(manager.profiles.List()); got != 1 {
		t.Fatalf("saved = %d", got)
	}
}

func TestAFailedAddIsNotSaved(t *testing.T) {
	manager, _, _ := testManager(t, false)
	connectMain(t, manager)
	if _, err := manager.AddConnection(connectionRequest{Remember: true, Account: "bad-account", User: "ben", AuthMethod: "password", Password: "x"}); err == nil {
		t.Fatal("the sign-in fails")
	}
	if got := manager.profiles.List(); len(got) != 0 {
		t.Fatalf("a connection that never worked is not remembered: %+v", got)
	}
}

type failingSecrets struct{ memorySecrets }

func (failingSecrets) Set(string, string) error { return errors.New("locked") }

func TestAnAddedConnectionThatCannotBeSavedStaysOpenWithAWarning(t *testing.T) {
	manager, _, _ := testManager(t, false)
	manager.profiles.secrets = failingSecrets{memorySecrets{}}
	connectMain(t, manager)
	view, err := manager.AddConnection(connectionRequest{Remember: true, Account: "org-west", User: "ben", AuthMethod: "password", Password: "x"})
	if err != nil || view.ID == "" || !strings.Contains(view.Warning, "could not be saved") {
		t.Fatalf("view %+v err %v", view, err)
	}
	if len(manager.Connections()) != 1 {
		t.Error("the connection stays open")
	}
}
