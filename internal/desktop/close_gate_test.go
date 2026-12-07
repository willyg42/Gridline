package desktop

import "testing"

func TestCloseGateHoldsOnlyTheFirstRequest(t *testing.T) {
	var gate closeGate
	if !gate.hold() {
		t.Fatal("the first close should wait for the page to save")
	}
	if gate.hold() {
		t.Fatal("a second close must go through even if the page never answered")
	}
}

func TestCloseGateLetsCloseThroughAfterTheSave(t *testing.T) {
	var gate closeGate
	gate.release()
	if gate.hold() {
		t.Fatal("once the page has saved, closing must not wait again")
	}
}

func TestCloseWaitLimitIsShort(t *testing.T) {
	if closeWaitLimit.Seconds() > 5 {
		t.Fatalf("closing should not hang for %v", closeWaitLimit)
	}
}
