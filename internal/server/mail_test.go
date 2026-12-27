package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"net/mail"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// fakeMailServer is a mail server on this computer that keeps what it is sent.
type fakeMailServer struct {
	listener net.Listener
	mu       sync.Mutex
	auth     []string
	from     []string
	to       [][]string
	messages []string
}

func startFakeMailServer(t *testing.T) *fakeMailServer {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := &fakeMailServer{listener: listener}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go server.serve(conn)
		}
	}()
	return server
}

func (server *fakeMailServer) port() int { return server.listener.Addr().(*net.TCPAddr).Port }

func (server *fakeMailServer) serve(conn net.Conn) {
	defer conn.Close()
	reader := bufio.NewReader(conn)
	reply := func(line string) { io.WriteString(conn, line+"\r\n") }
	reply("220 fake ready")
	var from string
	var to []string
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		command := strings.ToUpper(strings.SplitN(line, " ", 2)[0])
		switch command {
		case "EHLO", "HELO":
			reply("250-fake")
			reply("250 AUTH PLAIN")
		case "AUTH":
			server.mu.Lock()
			server.auth = append(server.auth, line)
			server.mu.Unlock()
			reply("235 ok")
		case "MAIL":
			from, to = strings.TrimSuffix(strings.TrimPrefix(line, "MAIL FROM:<"), ">"), nil
			reply("250 ok")
		case "RCPT":
			to = append(to, strings.TrimSuffix(strings.TrimPrefix(line, "RCPT TO:<"), ">"))
			reply("250 ok")
		case "DATA":
			reply("354 go on")
			var body strings.Builder
			for {
				data, err := reader.ReadString('\n')
				if err != nil {
					return
				}
				if data == ".\r\n" {
					break
				}
				body.WriteString(strings.TrimPrefix(data, "."))
			}
			server.mu.Lock()
			server.from, server.to, server.messages = append(server.from, from), append(server.to, to), append(server.messages, body.String())
			server.mu.Unlock()
			reply("250 kept")
		case "QUIT":
			reply("221 bye")
			return
		default:
			reply("250 ok")
		}
	}
}

func (server *fakeMailServer) received() (auth []string, from []string, to [][]string, messages []string) {
	server.mu.Lock()
	defer server.mu.Unlock()
	return append([]string(nil), server.auth...), append([]string(nil), server.from...), append([][]string(nil), server.to...), append([]string(nil), server.messages...)
}

func TestMailSettingsMustBeSafeToUse(t *testing.T) {
	settings := mailSettings{Host: " smtp.example.com ", Security: "starttls", From: "Reports <reports@example.com>"}
	if err := validateMailSettings(&settings); err != nil || settings.Port != 587 || settings.Host != "smtp.example.com" || settings.From != "reports@example.com" {
		t.Errorf("STARTTLS defaults to port 587, and the sender is its address: %+v %v", settings, err)
	}
	tls := mailSettings{Host: "smtp.example.com", Security: "tls", From: "a@example.com"}
	if err := validateMailSettings(&tls); err != nil || tls.Port != 465 {
		t.Errorf("TLS defaults to port 465: %+v %v", tls, err)
	}
	local := mailSettings{Host: "127.0.0.1", Port: 2525, Security: "none", From: "a@example.com"}
	if err := validateMailSettings(&local); err != nil {
		t.Errorf("a relay on this computer may go without encryption: %v", err)
	}
	for name, bad := range map[string]mailSettings{
		"no encryption to another computer": {Host: "smtp.example.com", Security: "none", From: "a@example.com"},
		"no host":                           {Security: "tls", From: "a@example.com"},
		"a host with a path":                {Host: "smtp.example.com/x", Security: "tls", From: "a@example.com"},
		"no sender":                         {Host: "smtp.example.com", Security: "tls"},
		"a sender with a new line":          {Host: "smtp.example.com", Security: "tls", From: "a@example.com\r\nBcc: x@y.z"},
		"an unknown security":               {Host: "smtp.example.com", Security: "ssl3", From: "a@example.com"},
		"a port out of range":               {Host: "smtp.example.com", Port: 70000, Security: "tls", From: "a@example.com"},
	} {
		if err := validateMailSettings(&bad); err == nil {
			t.Errorf("%s is refused", name)
		}
	}
}

func TestRecipientsAreAddressesEachOnce(t *testing.T) {
	got, err := cleanRecipients([]string{" ana@example.com ", "", "Ben <ben@example.com>", "ANA@example.com"})
	if err != nil || strings.Join(got, ",") != "ana@example.com,Ben <ben@example.com>" {
		t.Errorf("addresses, each once: %v %v", got, err)
	}
	if _, err := cleanRecipients([]string{"not an address"}); err == nil || !strings.Contains(err.Error(), `"not an address"`) {
		t.Errorf("a bad address is named: %v", err)
	}
	many := make([]string, maximumMailRecipients+1)
	for index := range many {
		many[index] = "p" + strconv.Itoa(index) + "@example.com"
	}
	if _, err := cleanRecipients(many); err == nil {
		t.Error("at most 20 people")
	}
	if got := emailedText([]string{"a@x.io", "b@x.io"}); got != "Emailed to a@x.io, b@x.io" {
		t.Error(got)
	}
	if got := emailedText(many[:5]); got != "Emailed to 5 people" {
		t.Error(got)
	}
}

func TestAMessageCarriesItsFileAndNoInjectedHeaders(t *testing.T) {
	message := mailMessage{Subject: "Monday pack · Q4\r\nBcc: evil@example.com", Text: "Rows: 12\nAttached.", FileName: "Monday pack 2026-12-28 0700.xlsx", File: []byte("PK\x03\x04 spreadsheet bytes")}
	data, err := message.build("reports@example.com", []string{"ana@example.com", "ben@example.com"}, time.Date(2026, 12, 28, 7, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := mail.ReadMessage(strings.NewReader(string(data)))
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Header.Get("Bcc") != "" || parsed.Header.Get("To") != "<ana@example.com>, <ben@example.com>" {
		t.Errorf("headers: %v", parsed.Header)
	}
	if subject, err := new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject")); err != nil || !strings.HasPrefix(subject, "Monday pack · Q4") {
		t.Errorf("the subject is encoded and kept on one line: %q %v", subject, err)
	}
	_, params, _ := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	parts := multipart.NewReader(parsed.Body, params["boundary"])
	text, _ := parts.NextPart()
	body, _ := io.ReadAll(text)
	if !strings.Contains(string(body), "Rows: 12\r\nAttached.") {
		t.Errorf("the text: %q", body)
	}
	file, err := parts.NextPart()
	if err != nil || file.FileName() != "Monday pack 2026-12-28 0700.xlsx" {
		t.Fatalf("the attachment: %v", err)
	}
	encoded, _ := io.ReadAll(file)
	decoded, _ := base64.StdEncoding.DecodeString(strings.ReplaceAll(string(encoded), "\r\n", ""))
	if string(decoded) != "PK\x03\x04 spreadsheet bytes" || !strings.Contains(file.Header.Get("Content-Type"), "spreadsheetml") {
		t.Errorf("the file arrives as written: %q %s", decoded, file.Header.Get("Content-Type"))
	}
}

func TestThePasswordStaysInTheCredentialStore(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "mail.json")
	secrets := memorySecrets{}
	store := newMailStore(path, secrets, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err := store.save(mailSettings{Host: "smtp.example.com", Security: "starttls", From: "reports@example.com", Username: "reports"}, "s3cret-pass", false); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(path)
	if strings.Contains(string(data), "s3cret-pass") || secrets[mailPasswordKey] != "s3cret-pass" {
		t.Errorf("the password is in the credential store, not the file: %s", data)
	}
	view, _ := json.Marshal(store.view())
	if strings.Contains(string(view), "s3cret-pass") || !store.view().PasswordSaved {
		t.Errorf("the browser is told a password is kept, never the password: %s", view)
	}
	// Saving again without a password keeps it; clearing forgets it.
	if err := store.save(mailSettings{Host: "smtp.example.com", Security: "starttls", From: "reports@example.com", Username: "reports"}, "", false); err != nil || secrets[mailPasswordKey] != "s3cret-pass" {
		t.Errorf("kept: %v", err)
	}
	reopened := newMailStore(path, secrets, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if view := reopened.view(); !view.Configured || view.Host != "smtp.example.com" || !view.PasswordSaved {
		t.Errorf("the settings are read again: %+v", view)
	}
	if err := reopened.remove(); err != nil || secrets[mailPasswordKey] != "" {
		t.Errorf("removing forgets the password too: %v", err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Error("and the file")
	}
}

func TestAScheduledFileIsEmailedToItsPeople(t *testing.T) {
	server := startFakeMailServer(t)
	dir := t.TempDir()
	folder := filepath.Join(dir, "Scheduled exports")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), folder), WithMailServer(filepath.Join(dir, "mail.json"), nil))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	settings := `{"host":"127.0.0.1","port":` + strconv.Itoa(server.port()) + `,"security":"none","from":"reports@example.com","username":"reports","password":"pass-123"}`
	if saved := send(http.MethodPut, "/api/v1/mail-server", settings); saved.Code != http.StatusOK || strings.Contains(saved.Body.String(), "pass-123") {
		t.Fatalf("settings saved, the password never sent back: %d %s", saved.Code, saved.Body.String())
	}
	if test := send(http.MethodPost, "/api/v1/mail-server/test", `{"to":"ana@example.com"}`); test.Code != http.StatusOK {
		t.Fatalf("test email: %d %s", test.Code, test.Body.String())
	}
	if bad := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Rows","every":"day","at":"07:00","emailTo":["nope"],"export":{"format":"csv","source":"`+demoSource+`","limit":100,"offset":0}}`); bad.Code != http.StatusBadRequest {
		t.Fatalf("a bad address is refused: %d", bad.Code)
	}
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Monday rows","every":"day","at":"07:00","emailTo":["ana@example.com","ben@example.com"],"intro":"DCs below forecast:\r\nBcc: eve@example.com please comment","export":{"format":"csv","source":"`+demoSource+`","limit":100,"offset":0,"columns":["order_id","region"],"restrictedLeftOut":1,"restrictedColumns":["net_sales"]}}`)
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated || len(schedule.EmailTo) != 2 {
		t.Fatalf("created: %d %v %+v", created.Code, err, schedule.EmailTo)
	}
	send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
	var listed scheduleList
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
			t.Fatal(err)
		}
		if len(listed.Schedules) == 1 && listed.Schedules[0].LastOutcome != "" {
			break
		}
	}
	run := listed.Schedules[0]
	if run.LastEmailed != "Emailed to ana@example.com, ben@example.com" || len(run.Runs) != 1 || run.Runs[0].Emailed != run.LastEmailed {
		t.Fatalf("the run log says whom it went to: %+v", run)
	}
	auth, from, to, messages := server.received()
	if len(messages) != 2 || from[1] != "reports@example.com" || strings.Join(to[1], ",") != "ana@example.com,ben@example.com" {
		t.Fatalf("the test, then the file: %v %v %d", from, to, len(messages))
	}
	if want := "AUTH PLAIN " + base64.StdEncoding.EncodeToString([]byte("\x00reports\x00pass-123")); len(auth) != 2 || auth[0] != want {
		t.Errorf("signed in with the kept password: %v", auth)
	}
	parsed, err := mail.ReadMessage(strings.NewReader(messages[1]))
	if err != nil {
		t.Fatal(err)
	}
	if subject, _ := new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject")); !strings.HasPrefix(subject, "Monday rows · ") {
		t.Errorf("the subject names the schedule: %q", subject)
	}
	_, params, _ := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	parts := multipart.NewReader(parsed.Body, params["boundary"])
	body, err := parts.NextPart()
	if err != nil {
		t.Fatal(err)
	}
	// The schedule's own line opens the message, as one plain line: a line
	// break in it cannot start a header of its own.
	if text, _ := io.ReadAll(body); !strings.HasPrefix(string(text), "DCs below forecast: Bcc: eve@example.com please comment\r\n\r\nMonday rows, written by Gridline") || parsed.Header.Get("Bcc") != "" {
		t.Errorf("the message opens with the schedule's line: %q", text)
	} else if !strings.Contains(string(text), "\r\n\r\nLeft out: Net sales (restricted).\r\n\r\n") {
		// hr (round 25): the message did not say a restricted column was left out.
		t.Errorf("the message names the restricted column left out: %q", text)
	}
	if file, err := parts.NextPart(); err != nil || file.FileName() != run.LastFile {
		t.Errorf("the file is attached by its name %q: %v", run.LastFile, err)
	}
	if record, err := parts.NextPart(); err != nil || record.FileName() != recordFileName(run.LastFile) || !strings.HasPrefix(record.Header.Get("Content-Type"), "text/plain") {
		t.Errorf("and its record beside it: %v", err)
	} else if encoded, _ := io.ReadAll(record); true {
		decoded, _ := base64.StdEncoding.DecodeString(strings.ReplaceAll(string(encoded), "\r\n", ""))
		if !strings.HasPrefix(string(decoded), "Record of "+run.LastFile) || !strings.Contains(string(decoded), demoSource) {
			t.Errorf("the record says where the file came from: %q", decoded)
		}
	}
	// No longer emailed once the people are taken off.
	changed := send(http.MethodPut, "/api/v1/export-schedules/"+schedule.ID+"/email", `{"to":[]}`)
	if changed.Code != http.StatusOK || strings.Contains(changed.Body.String(), "emailTo") || strings.Contains(changed.Body.String(), "intro") {
		t.Errorf("recipients cleared: %d %s", changed.Code, changed.Body.String())
	}
	// A server that turns the message away is named in the run log, not hidden.
	send(http.MethodPut, "/api/v1/export-schedules/"+schedule.ID+"/email", `{"to":["ana@example.com"]}`)
	server.listener.Close()
	send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
			t.Fatal(err)
		}
		if len(listed.Schedules[0].Runs) == 2 {
			break
		}
	}
	if got := listed.Schedules[0].LastEmailed; !strings.HasPrefix(got, "Not emailed: 127.0.0.1 on port "+strconv.Itoa(server.port())+" refused the connection. Check the port") || !strings.HasSuffix(got, "The settings are in File › Scheduled exports › Email settings") || !strings.HasPrefix(listed.Schedules[0].LastOutcome, "Written") {
		t.Errorf("written, and why it was not emailed: %q %q", got, listed.Schedules[0].LastOutcome)
	}
}

func TestAnAddressCannotCarryEnvelopeParameters(t *testing.T) {
	for _, bad := range []string{
		`"victim@example.com> NOTIFY=SUCCESS ORCPT=rfc822;x"@example.com`,
		`"a b"@example.com`,
		`a@exa mple.com`,
		`a@[127.0.0.1]`,
		`a..b@example.com`,
		`.a@example.com`,
		`a@-example.com`,
		`a@example..com`,
		`ana@exämple.com`,
		`änä@example.com`,
		`a<b>@example.com`,
	} {
		if address, err := cleanAddress(bad); err == nil {
			t.Errorf("%s is refused, got %q", bad, address)
		}
	}
	for text, want := range map[string]string{
		"ana@example.com":                       "ana@example.com",
		"Ana Lee <ana.lee+q4@mail.example.com>": "ana.lee+q4@mail.example.com",
		"o'neil@example.co.uk":                  "o'neil@example.co.uk",
		"x_y-z@sub-domain.example.com":          "x_y-z@sub-domain.example.com",
	} {
		if got, err := cleanAddress(text); err != nil || got != want {
			t.Errorf("cleanAddress(%q) = %q, %v; want %q", text, got, err, want)
		}
	}
}

func TestMailSettingsTakeIPv6LoopbackAndSayWhatIsWrong(t *testing.T) {
	for _, host := range []string{"::1", "[::1]"} {
		settings := mailSettings{Host: host, Port: 2525, Security: "none", From: "a@example.com"}
		if err := validateMailSettings(&settings); err != nil || settings.Host != "::1" {
			t.Errorf("%s is this computer: %+v %v", host, settings, err)
		}
	}
	if err := validateMailSettings(&mailSettings{Host: "smtp.example.com:25", Security: "tls", From: "a@example.com"}); err == nil {
		t.Error("a port in the host name is refused")
	}
	settings := mailSettings{Host: "smtp.example.com", Security: "tls", From: "a@example.com", Username: "ana\r\nRCPT TO:<x@y.z>"}
	if err := validateMailSettings(&settings); err == nil || !strings.Contains(err.Error(), "line break") {
		t.Errorf("a line break in the user name is named as one: %v", err)
	}
}

func TestTLSToAPlainServerSaysTheEncryptionFailed(t *testing.T) {
	server := startFakeMailServer(t)
	settings := mailSettings{Host: "127.0.0.1", Port: server.port(), Security: "tls", From: "a@example.com"}
	err := sendMail(t.Context(), settings, "", []string{"b@example.com"}, []byte("x"))
	if err == nil || !strings.Contains(mailProblem(err), "does not use TLS from the start. Under Security choose STARTTLS") {
		t.Fatalf("reached, but not over TLS: %v", err)
	}
	if _, _, _, messages := server.received(); len(messages) != 0 {
		t.Error("nothing is sent")
	}
}

func TestARecipientKeepsAPlainDisplayNameForTheToLine(t *testing.T) {
	got, err := cleanRecipients([]string{"Jo Smith <cro+pipe@example.com>", "jo smith <CRO+pipe@example.com>", "\"x, y\" <xy@example.com>", "ops@example.com", "Zoë Lee <zoe@example.com>"})
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"Jo Smith <cro+pipe@example.com>", "xy@example.com", "ops@example.com", "Zoë Lee <zoe@example.com>"}; !slices.Equal(got, want) {
		t.Errorf("recipients %q, want %q", got, want)
	}
	if bare := bareAddresses(got); !slices.Equal(bare, []string{"cro+pipe@example.com", "xy@example.com", "ops@example.com", "zoe@example.com"}) {
		t.Errorf("the envelope takes addresses alone: %q", bare)
	}
	if line := headerAddresses(got); !strings.HasPrefix(line, "\"Jo Smith\" <cro+pipe@example.com>,\r\n <xy@example.com>,\r\n <ops@example.com>,\r\n =?utf-8?") {
		t.Errorf("To line: %s", line)
	}
}

func TestALongToLineIsFoldedAndABadStoredEntryIsLeftOut(t *testing.T) {
	var to []string
	for index := range 20 {
		to = append(to, fmt.Sprintf("Firstname Lastname <firstname.lastname%d@company.example.com>", index))
	}
	body, err := mailMessage{Subject: "Pack", Text: "Hi"}.build("reports@example.com", to, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(body), "\r\n") {
		if len(line) > 998 {
			t.Fatalf("a header line of %d characters", len(line))
		}
	}
	parsed, err := mail.ReadMessage(bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if list, err := parsed.Header.AddressList("To"); err != nil || len(list) != 20 || list[19].Name != "Firstname Lastname" {
		t.Errorf("the folded To line reads back as 20 people: %v %v", len(list), err)
	}
	if got := bareAddresses([]string{"ok@example.com", "not an address\r\nRCPT TO:<x@evil.example>"}); !slices.Equal(got, []string{"ok@example.com"}) {
		t.Errorf("an entry that is not an address stays out of the envelope: %q", got)
	}
}

// A pack's message says what each sheet holds and read, not every row as
// read from the first sheet's table.
func TestAPackMessageCountsRowsSheetBySheet(t *testing.T) {
	pack := scheduleRun{Outcome: "Written, 2 sheets", Rows: 81, Headlines: []sheetHeadline{
		{sheet: "Pivot", rows: 3, source: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE"},
		{sheet: "Worksheet 2", rows: 78, source: "DEMO.PUBLIC.SALES_TARGETS"},
	}}
	got := runSummary(pack, "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", "Demo")
	want := "Written, 2 sheets, 81 rows in all, on Demo:\n  Pivot: 3 rows from DEMO.PUBLIC.RESTAURANT_PERFORMANCE\n  Worksheet 2: 78 rows from DEMO.PUBLIC.SALES_TARGETS\n"
	if got != want {
		t.Fatalf("pack summary:\n%s\nwant:\n%s", got, want)
	}
	laid := &model.SliceExportStream{DataRows: 2, Rows: [][]any{{"East", 1.0}, {"West", 2.0}, {totalCell{"Grand total"}, totalCell{3.0}}}}
	pivot := runSummary(scheduleRun{Outcome: "Written", Rows: 3, Headlines: []sheetHeadline{{laid: laid}}}, "DEMO.PUBLIC.SALES", "Demo")
	if pivot != "Written: 2 rows and a total line from DEMO.PUBLIC.SALES, on Demo.\n" {
		t.Fatalf("a pivot's total line is counted apart: %q", pivot)
	}
	// marketing (round 25): the email said 64 rows in all where the schedule said
	// 61; a pivot sheet's total lines are named, not added in.
	mixed := scheduleRun{Outcome: "Written, 2 sheets", Rows: 81, Headlines: []sheetHeadline{
		{sheet: "Pivot", rows: 3, laid: laid, source: "DEMO.PUBLIC.SALES"},
		{sheet: "Worksheet 2", rows: 78, source: "DEMO.PUBLIC.SALES_TARGETS"},
	}}
	if got, want := runSummary(mixed, "DEMO.PUBLIC.SALES", "Demo"), "Written, 2 sheets, 80 rows in all, on Demo:\n  Pivot: 2 rows and a total line from DEMO.PUBLIC.SALES\n  Worksheet 2: 78 rows from DEMO.PUBLIC.SALES_TARGETS\n"; got != want {
		t.Fatalf("pack with a pivot:\n%s\nwant:\n%s", got, want)
	}
	if dataRowsOf(mixed) != 80 {
		t.Fatalf("the card counts the same 80: %d", dataRowsOf(mixed))
	}
	one := runSummary(scheduleRun{Outcome: "Written", Rows: 1}, "DEMO.PUBLIC.SALES_TARGETS", "Demo")
	if one != "Written: 1 row from DEMO.PUBLIC.SALES_TARGETS, on Demo.\n" {
		t.Fatalf("one file: %q", one)
	}
}

// An exceptions report set to email only when there are rows writes its
// file on a clean run but sends nothing, and says so in the run log.
func TestAScheduleCanEmailOnlyWhenThereAreRows(t *testing.T) {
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
	settings := `{"host":"127.0.0.1","port":` + strconv.Itoa(server.port()) + `,"security":"none","from":"reports@example.com"}`
	if saved := send(http.MethodPut, "/api/v1/mail-server", settings); saved.Code != http.StatusOK {
		t.Fatalf("settings: %d %s", saved.Code, saved.Body.String())
	}
	run := func(name, export string) exportSchedule {
		t.Helper()
		created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"`+name+`","every":"day","at":"07:00","emailTo":["ana@example.com"],"onlyWithRows":true,"export":`+export+`}`)
		var schedule exportSchedule
		if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated || !schedule.OnlyWithRows {
			t.Fatalf("created: %d %v %+v", created.Code, err, schedule)
		}
		send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
		for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
			var listed scheduleList
			if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
				t.Fatal(err)
			}
			for _, got := range listed.Schedules {
				if got.ID == schedule.ID && got.LastOutcome != "" {
					return got
				}
			}
		}
		t.Fatalf("%s did not run", name)
		return exportSchedule{}
	}
	// A pivot whose filter keeps no region still writes its grand total
	// line; that is not a row to send.
	none := `"filters":[{"column":"region","operator":"equals","value":"Nowhere"}]`
	pivot := run("No regions", `{"format":"xlsx","fileName":"P","pivot":{"source":"`+demoSource+`",`+none+`,"rows":["region"],"columns":[],"measures":[{"function":"count"}],"limit":500}}`)
	if pivot.LastFile == "" || pivot.LastEmailed != "Not emailed: no rows this time, as asked" {
		t.Errorf("an empty pivot is not sent: %+v", pivot)
	}
	rows := run("Some rows", `{"format":"csv","source":"`+demoSource+`","limit":100,"offset":0}`)
	if rows.LastEmailed != "Emailed to ana@example.com" {
		t.Errorf("a run with rows is sent: %+v", rows)
	}
	if _, _, _, messages := server.received(); len(messages) != 1 {
		t.Errorf("one message, for the run with rows: %d", len(messages))
	}
	// Taking the people off clears the choice too; giving it back on its own keeps it.
	cleared := send(http.MethodPut, "/api/v1/export-schedules/"+rows.ID+"/email", `{"to":[]}`)
	if strings.Contains(cleared.Body.String(), "onlyWithRows") {
		t.Errorf("no people, nothing to hold back: %s", cleared.Body.String())
	}
	again := send(http.MethodPut, "/api/v1/export-schedules/"+rows.ID+"/email", `{"to":["ana@example.com"],"onlyWithRows":true}`)
	if !strings.Contains(again.Body.String(), `"onlyWithRows":true`) {
		t.Errorf("set from the Email edit: %s", again.Body.String())
	}
}

func TestARunsDataRowsLeaveOutTotalLines(t *testing.T) {
	pivot := &model.SliceExportStream{DataRows: 0, Rows: [][]any{{totalCell{"Grand total"}}}}
	for name, check := range map[string]struct {
		run  scheduleRun
		want int64
	}{
		"a table":                  {scheduleRun{Rows: 0, Headlines: []sheetHeadline{{}}}, 0},
		"a table with rows":        {scheduleRun{Rows: 12, Headlines: []sheetHeadline{{}}}, 12},
		"a pivot with only totals": {scheduleRun{Rows: 1, Headlines: []sheetHeadline{{laid: pivot}}}, 0},
		"a pack":                   {scheduleRun{Rows: 5, Headlines: []sheetHeadline{{laid: pivot, rows: 1}, {rows: 4}}}, 4},
		"cut short":                {scheduleRun{Rows: 100}, 100},
		// steward (round 25): a view's rows, handed over as a slice, were counted as 0.
		"rows as a slice":            {scheduleRun{Rows: 78, Headlines: []sheetHeadline{{laid: &model.SliceExportStream{Rows: [][]any{{"a"}}}}}}, 78},
		"a pack of rows and a pivot": {scheduleRun{Rows: 81, Headlines: []sheetHeadline{{laid: &model.SliceExportStream{Rows: [][]any{{"a"}}}, rows: 78}, {laid: &model.SliceExportStream{DataRows: 2, Rows: [][]any{{"b"}, {"c"}, {totalCell{"Grand total"}}}}, rows: 3}}}, 80},
	} {
		if got := dataRowsOf(check.run); got != check.want {
			t.Errorf("%s: %d data rows, want %d", name, got, check.want)
		}
	}
}

func TestAScheduleMessageLineIsKeptShort(t *testing.T) {
	if _, err := cleanIntro(strings.Repeat("a", maximumIntro+1)); err == nil {
		t.Error("a line over the limit is refused, not cut")
	}
	if got, err := cleanIntro("  Please\ncomment  "); err != nil || got != "Please comment" {
		t.Errorf("one plain line: %q %v", got, err)
	}
}

// firstrun (round 24): Send test email saved the settings before Save.
func TestATestEmailUsesTheTypedSettingsWithoutSavingThem(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mail.json")
	secrets := memorySecrets{}
	store := newMailStore(path, secrets, slog.New(slog.NewTextHandler(io.Discard, nil)))
	saved := mailSettings{Host: "smtp.example.com", Security: "starttls", From: "reports@example.com", Username: "reports"}
	if err := store.save(saved, "kept-pass", false); err != nil {
		t.Fatal(err)
	}
	var sentHost, sentPassword string
	store.send = func(_ context.Context, settings mailSettings, password string, _ []string, _ []byte) error {
		sentHost, sentPassword = settings.Host, password
		return nil
	}
	message := mailMessage{Subject: "Gridline test email", Text: "Test"}
	// The same server, with a new port: the kept password is used.
	typed := saved
	typed.Port = 2525
	if err := store.tryDeliver(context.Background(), typed, "", false, []string{"me@example.com"}, message); err != nil || sentHost != "smtp.example.com" || sentPassword != "kept-pass" {
		t.Errorf("the typed settings with the kept password: %v %s %q", err, sentHost, sentPassword)
	}
	// Another server is never sent the kept password.
	typed.Host = "mail.example.org"
	if err := store.tryDeliver(context.Background(), typed, "", false, []string{"me@example.com"}, message); err != nil || sentHost != "mail.example.org" || sentPassword != "" {
		t.Errorf("another server gets no kept password: %v %s %q", err, sentHost, sentPassword)
	}
	if err := store.tryDeliver(context.Background(), typed, "typed-pass", false, []string{"me@example.com"}, message); err != nil || sentPassword != "typed-pass" {
		t.Errorf("a typed password is used: %v %q", err, sentPassword)
	}
	// Nothing was saved.
	if view := store.view(); view.Host != "smtp.example.com" || view.Port != 587 || secrets[mailPasswordKey] != "kept-pass" {
		t.Errorf("the saved settings are unchanged: %+v", view)
	}
	data, _ := os.ReadFile(path)
	if strings.Contains(string(data), "example.org") {
		t.Errorf("the file is unchanged: %s", data)
	}
}

// firstrun (round 28): the message called September the latest complete period
// and never said the data had stopped at Oct 27, two months before.
func TestTheMessageSaysWhereOldDataEnds(t *testing.T) {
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
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Months","every":"day","at":"07:00","emailTo":["ana@example.com"],"export":{"format":"xlsx","fileName":"P","pivot":{"source":"`+demoSource+`","rows":["region"],"columns":["business_date@month"],"measures":[{"function":"sum","column":"net_sales"}],"limit":500}}}`)
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("created: %d %v %s", created.Code, err, created.Body.String())
	}
	send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
	var messages []string
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline) && len(messages) == 0; time.Sleep(50 * time.Millisecond) {
		_, _, _, messages = server.received()
	}
	if len(messages) != 1 {
		t.Fatalf("one message: %d", len(messages))
	}
	parsed, err := mail.ReadMessage(strings.NewReader(messages[0]))
	if err != nil {
		t.Fatal(err)
	}
	_, params, _ := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	body, err := multipart.NewReader(parsed.Body, params["boundary"]).NextPart()
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(body)
	text := string(raw)
	t.Log(text)
	note, headline := strings.Index(text, "NOTE: the data ends Oct 27, 2026, "), strings.Index(text, "the latest complete period (the data ends Oct 27, 2026)")
	if note < 0 || headline < 0 || note > headline {
		t.Errorf("the message says where the data ends, above its numbers: %q", text)
	}
	if strings.Contains(text, "Warehouse query ID") {
		t.Errorf("the query ID is named as Snowflake's: %q", text)
	}
}
