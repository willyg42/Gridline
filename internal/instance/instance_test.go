package instance

import (
	"errors"
	"testing"
	"time"
)

func TestOnlyOneHoldsTheLockAndSaysWhereItIs(t *testing.T) {
	dir := t.TempDir()
	first, err := Take(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Take(dir); !errors.Is(err, ErrRunning) {
		t.Fatalf("a second must be told one is running: %v", err)
	}
	if _, found := Find(dir, 0); found {
		t.Fatal("nothing is said until it can be reached")
	}
	go func() {
		time.Sleep(150 * time.Millisecond)
		_ = first.Announce(Running{Address: "http://127.0.0.1:8080", Version: "v1"})
	}()
	if running, found := Find(dir, 10*time.Second); !found || running.Address != "http://127.0.0.1:8080" || running.Version != "v1" {
		t.Fatalf("one still starting is waited for: %+v %v", running, found)
	}
	first.Release()
	second, err := Take(dir)
	if err != nil {
		t.Fatalf("the lock is free once the first has ended: %v", err)
	}
	defer second.Release()
	if _, found := Find(dir, 0); found {
		t.Fatal("where an earlier one was is forgotten")
	}
}
