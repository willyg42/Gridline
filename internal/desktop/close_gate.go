package desktop

import (
	"sync"
	"time"
)

// closeWaitLimit is how long the desktop window waits for the page to finish
// saving before it closes anyway.
const closeWaitLimit = 3 * time.Second

// closeGate decides whether a window close should wait for the page. The first
// close request is held while the page saves; the page then closes the window,
// or the wait limit does. Any later request goes through, so a page that never
// answers can never keep the window open.
type closeGate struct {
	mu     sync.Mutex
	asked  bool
	closed bool
}

// hold reports whether this close request should wait for the page.
func (gate *closeGate) hold() bool {
	gate.mu.Lock()
	defer gate.mu.Unlock()
	if gate.asked || gate.closed {
		return false
	}
	gate.asked = true
	return true
}

// release lets the next close request through.
func (gate *closeGate) release() {
	gate.mu.Lock()
	defer gate.mu.Unlock()
	gate.closed = true
}
