package server

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"net/mail"
	"net/textproto"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
)

// answeringServer is a mail server that gives each command the reply named
// for it, "250 ok" when none is, and returns its port. An empty greeting
// hangs up instead; with encrypt it speaks TLS from the start, with a
// certificate this computer does not trust.
func answeringServer(t *testing.T, replies map[string]string, encrypt bool) int {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	if encrypt {
		web := httptest.NewTLSServer(http.NotFoundHandler())
		t.Cleanup(web.Close)
		listener = tls.NewListener(listener, &tls.Config{Certificates: web.TLS.Certificates, MinVersion: tls.VersionTLS12})
	}
	t.Cleanup(func() { listener.Close() })
	reply := func(command string) string {
		if text, ok := replies[command]; ok {
			return text
		}
		return "250 ok"
	}
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				if greeting, ok := replies["greeting"]; ok && greeting == "" {
					return
				}
				io.WriteString(conn, "220 ready\r\n")
				for reader := bufio.NewReader(conn); ; {
					line, err := reader.ReadString('\n')
					if err != nil {
						return
					}
					io.WriteString(conn, reply(strings.ToUpper(strings.Fields(line + " x")[0]))+"\r\n")
				}
			}()
		}
	}()
	return listener.Addr().(*net.TCPAddr).Port
}

// firstrun (round 32): a failed test said only that the server could not be
// reached, whatever had gone wrong and wherever it had tried.
func TestAFailedEmailNamesTheServerAndWhatToCheck(t *testing.T) {
	const password = "s3cret-pass"
	for name, test := range map[string]struct {
		replies  map[string]string
		encrypt  bool
		security string
		username string
		password string
		reason   string
		check    string
	}{
		"hangs up":           {replies: map[string]string{"greeting": ""}, security: "none", reason: "was reached but did not answer as a mail server", check: "choose TLS, usually port 465"},
		"not TLS":            {security: "tls", reason: "does not use TLS from the start", check: "choose STARTTLS, usually port 587"},
		"no STARTTLS":        {security: "starttls", reason: "does not offer STARTTLS", check: "choose TLS, usually port 465"},
		"certificate":        {encrypt: true, security: "tls", reason: "has a certificate this computer does not trust", check: "IT team"},
		"sign-in":            {replies: map[string]string{"AUTH": "535 5.7.8 server's own words"}, security: "none", username: "reports", password: password, reason: "refused the user name or password", check: "app password"},
		"sign-in, no secret": {replies: map[string]string{"AUTH": "535 no"}, security: "none", username: "reports", reason: "no password was given", check: "clear User name"},
		"no sign-in here":    {replies: map[string]string{"AUTH": "502 not implemented"}, security: "none", username: "reports", password: password, reason: "does not take a user name and password", check: "Leave both empty"},
		"wants a sign-in":    {replies: map[string]string{"MAIL": "530 sign in first"}, security: "none", reason: "wants a sign-in", check: "Enter User name and Password"},
		"sender":             {replies: map[string]string{"MAIL": "550 no"}, security: "none", reason: "refused the sender reports@example.com", check: "Check Send from"},
		"recipient":          {replies: map[string]string{"RCPT": "550 no"}, security: "none", reason: "refused the recipient ana@example.com", check: "Check the address"},
		"busy":               {replies: map[string]string{"RCPT": "451 later"}, security: "none", reason: "put off the recipient ana@example.com", check: "Try again"},
	} {
		t.Run(name, func(t *testing.T) {
			settings := mailSettings{Host: "127.0.0.1", Port: answeringServer(t, test.replies, test.encrypt), Security: test.security, From: "reports@example.com", Username: test.username}
			err := sendMail(t.Context(), settings, test.password, []string{"ana@example.com"}, []byte("x"))
			if err == nil {
				t.Fatal("the send fails")
			}
			said := mailProblem(err)
			if !strings.Contains(said, "127.0.0.1 on port "+strconv.Itoa(settings.Port)) || !strings.Contains(said, test.reason) || !strings.Contains(said, test.check) {
				t.Errorf("names the server, the reason and what to check: %q", said)
			}
			if strings.Contains(said, "server's own words") || strings.Contains(err.Error(), password) {
				t.Errorf("the server's words are for the log, the password for nowhere: %q, %q", said, err)
			}
		})
	}
}

func TestAFailureToReachTheServerSaysWhichKind(t *testing.T) {
	settings := mailSettings{Host: "smtp.example.com", Port: 587, Security: "starttls"}
	dial := func(err error) error { return &net.OpError{Op: "dial", Net: "tcp", Err: err} }
	for want, err := range map[string]error{
		"no server named smtp.example.com was found (tried port 587). Check the spelling":      settings.unreachable(dial(&net.DNSError{Name: "smtp.example.com", IsNotFound: true})),
		"the name smtp.example.com could not be looked up (tried port 587). Check":             settings.unreachable(dial(&net.DNSError{Name: "smtp.example.com", IsTimeout: true})),
		"smtp.example.com on port 587 refused the connection. Check the port":                  settings.unreachable(dial(windowsConnectionRefused)),
		"smtp.example.com on port 587 did not answer in time. Check the server's name and p":   settings.unreachable(dial(context.DeadlineExceeded)),
		"smtp.example.com on port 587 could not be reached. Check":                             settings.unreachable(dial(errors.New("no route"))),
		"smtp.example.com on port 587 has a certificate for another name. Enter":               settings.notEncrypted(x509.HostnameError{Certificate: &x509.Certificate{}, Host: "smtp.example.com"}),
		"smtp.example.com on port 587 has a certificate that has expired or is not valid yet.": settings.notEncrypted(x509.CertificateInvalidError{Reason: x509.Expired}),
		"smtp.example.com on port 587 stopped answering. Try again":                            settings.lost(context.DeadlineExceeded),
	} {
		if got := mailProblem(err); !strings.HasPrefix(got, want) {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

func TestAFailedTestEmailKeepsTheServersWordsInTheLog(t *testing.T) {
	var logged bytes.Buffer
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, slog.New(slog.NewTextHandler(&logged, nil)), WithMailServer(filepath.Join(t.TempDir(), "mail.json"), nil))
	defer runtime.Close()
	port := answeringServer(t, map[string]string{"AUTH": "535 5.7.8 server's own words"}, false)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/mail-server/test", strings.NewReader(`{"to":"ana@example.com","settings":{"host":"127.0.0.1","port":`+strconv.Itoa(port)+`,"security":"none","from":"reports@example.com","username":"reports","password":"s3cret-pass"}}`))
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	runtime.Handler.ServeHTTP(recorder, request)
	var body struct{ Error string }
	if err := json.NewDecoder(recorder.Body).Decode(&body); err != nil || recorder.Code != http.StatusBadGateway {
		t.Fatalf("%d %v", recorder.Code, err)
	}
	if !strings.HasPrefix(body.Error, "Not sent: 127.0.0.1 on port "+strconv.Itoa(port)+" refused the user name or password. ") || strings.Contains(body.Error, "own words") {
		t.Errorf("said in plain words: %q", body.Error)
	}
	if log := logged.String(); !strings.Contains(log, "server's own words") || strings.Contains(log, "s3cret-pass") {
		t.Errorf("the log has the server's words and no password: %s", log)
	}
}

// firstrun (round 32): the table read "-2.9% U", and only the app said what U is.
func TestTheMessageExplainsFAndUOnlyWhenItHasThem(t *testing.T) {
	server := startFakeMailServer(t)
	dir := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), filepath.Join(dir, "Scheduled exports")), WithMailServer(filepath.Join(dir, "mail.json"), nil))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	send(http.MethodPut, "/api/v1/mail-server", `{"host":"127.0.0.1","port":`+strconv.Itoa(server.port())+`,"security":"none","from":"reports@example.com"}`)
	for at, flag := range []string{`,"flag":{"direction":"higher"}`, ""} {
		created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Change `+strconv.Itoa(at)+`","every":"day","at":"07:00","emailTo":["ana@example.com"],"export":{"format":"xlsx","fileName":"P","pivot":{"source":"`+demoSource+`","rows":["region"],"columns":["business_date@month"],"measures":[{"function":"sum","column":"net_sales"}],"limit":500},"pivotOptions":{"wholePeriods":true,"latestPeriods":2,"values":[{"measure":0},{"measure":0,"kind":"percentDiffFromPreviousColumn","code":"0.0%"`+flag+`}]}}}`)
		var schedule exportSchedule
		if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
			t.Fatalf("created: %d %v %s", created.Code, err, created.Body.String())
		}
		send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
		var messages []string
		for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline) && len(messages) <= at; time.Sleep(50 * time.Millisecond) {
			_, _, _, messages = server.received()
		}
		if len(messages) <= at {
			t.Fatal("no message")
		}
		parsed, err := mail.ReadMessage(strings.NewReader(messages[at]))
		if err != nil {
			t.Fatal(err)
		}
		_, params, _ := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
		outer, err := multipart.NewReader(parsed.Body, params["boundary"]).NextPart()
		if err != nil {
			t.Fatal(err)
		}
		// The page is made from the plain text, paragraph by paragraph.
		_, params, _ = mime.ParseMediaType(outer.Header.Get("Content-Type"))
		plain, err := multipart.NewReader(outer, params["boundary"]).NextPart()
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := io.ReadAll(plain)
		text := string(raw)
		marked := strings.Contains(text, "% worse") || strings.Contains(text, "% better")
		if marked != (flag != "") {
			t.Errorf("words %v: %q", marked, text)
		}
	}
}

// A personal account's usual password is the commonest failure: each provider
// is answered with what it wants instead, and a port that does not get through
// with the other to try.
func TestMailFailuresNameTheProvidersAppPassword(t *testing.T) {
	rejected := &textproto.Error{Code: 535, Msg: "5.7.8 Username and Password not accepted"}
	for host, want := range map[string]string{
		"smtp.gmail.com":        "myaccount.google.com/apppasswords",
		"smtp.mail.yahoo.com":   "login.yahoo.com/account/security",
		"smtp.mail.me.com":      "account.apple.com",
		"smtp-mail.outlook.com": "a sign-in Gridline does not have",
		"smtp.example.com":      "ask your IT team for a mail relay",
	} {
		settings := mailSettings{Host: host, Port: 587, Security: "starttls"}
		if got := mailProblem(settings.notSignedIn("secret", rejected)); !strings.Contains(got, want) || strings.Contains(got, "secret") {
			t.Errorf("%s: %q, want it to say %q", host, got, want)
		}
	}
	settings := mailSettings{Host: "smtp.gmail.com", Port: 587, Security: "starttls"}
	for _, err := range []error{context.DeadlineExceeded, windowsConnectionRefused, windowsAccessDenied} {
		if got := mailProblem(settings.unreachable(err)); !strings.Contains(got, "try TLS on port 465") {
			t.Errorf("%v: %q", err, got)
		}
	}
	local := mailSettings{Host: "127.0.0.1", Port: 587, Security: "starttls"}
	if got := mailProblem(local.unreachable(windowsConnectionRefused)); strings.Contains(got, "465") {
		t.Errorf("a server on this computer: %q", got)
	}
}
