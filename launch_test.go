package main

import (
	"testing"
)

func TestVersionFlag(t *testing.T) {
	if !wantsVersion([]string{"--version"}) || wantsVersion([]string{"--other"}) {
		t.Fatal("version flag detection is wrong")
	}
}

func TestBrowserHost(t *testing.T) {
	cases := map[string]string{"127.0.0.1:8080": "127.0.0.1:8080", "[::]:9000": "127.0.0.1:9000", "0.0.0.0:80": "127.0.0.1:80"}
	for input, want := range cases {
		listener := fakeAddr(input)
		if got := browserHost(listener); got != want {
			t.Errorf("browserHost(%q) = %q; want %q", input, got, want)
		}
	}
}

type fakeAddr string

func (addr fakeAddr) Network() string { return "tcp" }

func (addr fakeAddr) String() string { return string(addr) }
