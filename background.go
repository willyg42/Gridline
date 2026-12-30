package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/instance"
	"github.com/willyg42/gridline/internal/server"
	"github.com/willyg42/gridline/internal/signin"
)

// Starting without a person there, and starting when one Gridline runs already.

// wantsBackground says whether the arguments ask for a start without a window.
func wantsBackground(args []string) bool {
	for _, arg := range args {
		if arg == signin.BackgroundFlag || arg == "-"+signin.BackgroundFlag {
			return true
		}
	}
	return false
}

// localRun says whether this start is a person's own Gridline, with their
// schedules and history files, and not a deployment with a fixed connection.
func localRun() bool {
	return strings.EqualFold(strings.TrimSpace(envOr("APP_DATA_MODE", "demo")), "demo") && !demoHosted()
}

// signInStartOption offers starting at sign-in for this program's own path.
func signInStartOption(logger *slog.Logger, background, window bool, quit func()) server.RuntimeOption {
	start := server.SignInStart{Background: background, Window: window, Quit: quit}
	program, err := os.Executable()
	if err != nil {
		logger.Warn("starting at sign-in is not offered: this program's path is not known", "error", err)
		return server.WithSignInStart(start)
	}
	registrar, pretend := signin.ForThisComputer()
	// A stand-in folder starts nothing, so a test build may write to it.
	start.Registrar, start.Program, start.Temporary = registrar, program, !pretend && signin.Temporary(program)
	return server.WithSignInStart(start)
}

// personFolder is where a person's schedules, history and connections are.
func personFolder() (string, error) {
	path, err := server.DefaultProfilePath()
	return filepath.Dir(path), err
}

// takeInstance makes this the person's one Gridline. It answers
// instance.ErrRunning when another is; a lock that cannot be kept for another
// reason stops nothing.
func takeInstance(logger *slog.Logger) (*instance.Lock, error) {
	dir, err := personFolder()
	if err != nil {
		return nil, nil
	}
	lock, err := instance.Take(dir)
	if errors.Is(err, instance.ErrRunning) {
		return nil, err
	}
	if err != nil {
		logger.Warn("could not check whether Gridline already runs", "error", err)
		return nil, nil
	}
	return lock, nil
}

// announce says where this one is, for a later start.
func announce(logger *slog.Logger, lock *instance.Lock, running instance.Running) {
	if lock == nil {
		return
	}
	running.Version = version
	running.Program, _ = os.Executable()
	if err := lock.Announce(running); err != nil {
		logger.Warn("a second start will not find this one", "error", err)
	}
}

func releaseInstance(lock *instance.Lock) {
	if lock != nil {
		lock.Release()
	}
}

// findRunningWait is how long a second start waits for one still starting.
const findRunningWait = 15 * time.Second

// goToRunning is a start while Gridline runs already: it shows the one that
// runs, tells the console, and answers this process's exit code.
func goToRunning(logger *slog.Logger, console io.Writer, background bool) int {
	if background {
		logger.Info("Gridline runs already; nothing to start in the background")
		return 0
	}
	dir, err := personFolder()
	if err != nil {
		return 1
	}
	running, found := instance.Find(dir, findRunningWait)
	if !found {
		fmt.Fprintln(console, "Gridline is already running, but did not say where. Try again in a moment.")
		return 1
	}
	if running.Version != version {
		fmt.Fprintf(console, "The Gridline that runs is version %s; quit it to start this one, %s.\n", running.Version, version)
	}
	if running.Window {
		if desktopHandOver != nil {
			err = desktopHandOver()
		} else {
			err = exec.Command(running.Program).Start()
		}
		if err != nil {
			logger.Error("could not bring the open window forward", "error", err)
			fmt.Fprintln(console, "Gridline's desktop app is already running. Open its window, or close it to start this one.")
			return 1
		}
		return 0
	}
	// Asked for at another address, it cannot be: two would share one person's files.
	if wanted := "http://" + listenAddress(false); desktopRunner == nil && (os.Getenv("GRIDLINE_LISTEN_ADDR") != "" || os.Getenv("PORT") != "") && !sameAddress(wanted, running.Address) {
		fmt.Fprintf(console, "Gridline is already running at %s with your schedules and history. Use that one, or quit it first.\n", running.Address)
		return 1
	}
	fmt.Fprintf(console, "Gridline is already running at %s\n", running.Address)
	if envOr("GRIDLINE_OPEN_BROWSER", "true") == "false" {
		return 0
	}
	token, _, err := loadAccessToken(logger)
	if err != nil {
		logger.Error("could not read the access token", "error", err)
		return 1
	}
	link, err := launchLinkFrom(running.Address, token)
	if err != nil {
		logger.Error("could not open the Gridline that runs", "error", err)
		return 1
	}
	openBrowser(link)
	return 0
}

func sameAddress(a, b string) bool {
	first, errA := url.Parse(a)
	second, errB := url.Parse(b)
	return errA == nil && errB == nil && first.Port() == second.Port()
}

// launchLinkFrom asks the server that runs for a link that lets a browser in
// once. The token goes only to this computer, and never through a proxy.
func launchLinkFrom(address, token string) (string, error) {
	base, err := url.Parse(address)
	if err != nil || base.Scheme != "http" || !server.IsLoopbackListen(base.Host) {
		return "", fmt.Errorf("%q is not an address on this computer", address)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://"+base.Host+server.LaunchPath, nil)
	if err != nil {
		return "", err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	client := http.Client{
		Transport:     &http.Transport{Proxy: nil, DialContext: (&net.Dialer{Timeout: 5 * time.Second}).DialContext, DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	response, err := client.Do(request)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	var answer struct {
		Link string `json:"link"`
	}
	if response.StatusCode != http.StatusOK {
		return "", fmt.Errorf("it answered %s", response.Status)
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 4<<10)).Decode(&answer); err != nil {
		return "", err
	}
	if !strings.HasPrefix(answer.Link, "http://"+base.Host+"/?start=") {
		return "", errors.New("it answered no link of its own")
	}
	return answer.Link, nil
}
