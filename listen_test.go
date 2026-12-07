package main

import (
	"testing"

	"github.com/willyg42/gridline/internal/server"
)

func TestListenAddress(t *testing.T) {
	t.Setenv("GRIDLINE_LISTEN_ADDR", "")
	t.Setenv("PORT", "9000")
	if got := listenAddress(false); got != "127.0.0.1:9000" {
		t.Errorf("local = %q", got)
	}
	if got := listenAddress(true); got != ":9000" {
		t.Errorf("managed = %q", got)
	}
	t.Setenv("GRIDLINE_LISTEN_ADDR", "0.0.0.0:8080")
	if got := listenAddress(false); got != "0.0.0.0:8080" || server.IsLoopbackListen(got) {
		t.Errorf("override = %q", got)
	}
	if !server.IsLoopbackListen("127.0.0.1:1") || !server.IsLoopbackListen("localhost:1") || server.IsLoopbackListen(":8080") {
		t.Error("loopback detection wrong")
	}
}
