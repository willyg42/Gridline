package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"maps"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// The mail server sends scheduled files to the people named on a schedule.
// Its settings are kept in a file beside the schedules; the password is kept
// in the operating system's password store, or in memory for this run when
// there is none, and is never written to a file, a log or a reply.

const (
	mailPasswordKey = "mail-server:password"
	// maximumMailRecipients is how many people one schedule may email.
	maximumMailRecipients = 20
	// maximumMailAttachment is the largest file sent attached; a larger one
	// is named in the message instead, with where it was written.
	maximumMailAttachment = 20 << 20
	mailDialTimeout       = 30 * time.Second
	mailGreetingTimeout   = 30 * time.Second
	mailSendTimeout       = 2 * time.Minute
)

// mailSettings are the mail server's settings, without its password.
type mailSettings struct {
	Host string `json:"host"`
	Port int    `json:"port"`
	// Security is "starttls" (usually port 587), "tls" (port 465), or "none",
	// which only a server on this computer may use.
	Security string `json:"security"`
	From     string `json:"from"`
	Username string `json:"username,omitempty"`
}

// mailServerView is what the browser is told: the settings, and whether a
// password is kept, never the password itself.
type mailServerView struct {
	Configured    bool   `json:"configured"`
	Host          string `json:"host,omitempty"`
	Port          int    `json:"port,omitempty"`
	Security      string `json:"security,omitempty"`
	From          string `json:"from,omitempty"`
	Username      string `json:"username,omitempty"`
	PasswordSaved bool   `json:"passwordSaved"`
	// SessionOnly says the password is held until Gridline closes, as this
	// computer has no password store to keep it in.
	SessionOnly bool `json:"sessionOnly,omitempty"`
	// Managed says whoever runs the server set it, and that it cannot be
	// changed here; AllowedDomains are those a recipient may be of, if any.
	Managed        bool     `json:"managed,omitempty"`
	AllowedDomains []string `json:"allowedDomains,omitempty"`
}

type mailStore struct {
	mu       sync.Mutex
	path     string
	secrets  secretStore
	settings *mailSettings
	// password is the password held for this run when there is no
	// password store.
	password string
	// operator, when set, is a hosted deployment's mail server, which only
	// whoever runs it can change.
	operator *MailConfig
	logger   *slog.Logger
	// send is how a message leaves; tests replace it.
	send func(ctx context.Context, settings mailSettings, password string, to []string, message []byte) error
}

func newMailStore(path string, secrets secretStore, logger *slog.Logger) *mailStore {
	store := &mailStore{path: path, secrets: secrets, logger: logger, send: sendMail}
	if path == "" {
		return store
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			logger.Warn("mail server settings could not be read", "error", err)
		}
		return store
	}
	var settings mailSettings
	if err := json.Unmarshal(data, &settings); err != nil || validateMailSettings(&settings) != nil {
		logger.Warn("mail server settings are not valid; set them again", "error", err)
		return store
	}
	store.settings = &settings
	return store
}

func (store *mailStore) view() mailServerView {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.settings == nil {
		return mailServerView{SessionOnly: store.secrets == nil}
	}
	settings := *store.settings
	if store.operator != nil {
		return mailServerView{Configured: true, Managed: true, From: settings.From, AllowedDomains: store.operator.domains}
	}
	return mailServerView{Configured: true, Host: settings.Host, Port: settings.Port, Security: settings.Security, From: settings.From, Username: settings.Username, PasswordSaved: store.passwordLocked() != "", SessionOnly: store.secrets == nil}
}

func (store *mailStore) passwordLocked() string {
	if store.secrets == nil {
		return store.password
	}
	password, err := store.secrets.Get(mailPasswordKey)
	if err != nil {
		if !errors.Is(err, errSecretNotFound) {
			store.logger.Warn("the mail server password could not be read from the password store", "error", err)
		}
		return ""
	}
	return password
}

// save keeps new settings. An empty password keeps the one already kept;
// clearPassword forgets it (a server that needs none).
func (store *mailStore) save(settings mailSettings, password string, clearPassword bool) error {
	if err := validateMailSettings(&settings); err != nil {
		return err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	// A password is only ever for the server and user it was typed for: it
	// goes first, so that no failure leaves it beside another's settings.
	if clearPassword || store.settings == nil || !sameAccount(*store.settings, settings) {
		if err := store.forgetPasswordLocked(); err != nil {
			return errors.New("the password saved for the last mail server could not be removed from this computer's password store")
		}
	}
	if store.path != "" {
		data, err := json.MarshalIndent(settings, "", "  ")
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(store.path), 0o700); err != nil {
			return err
		}
		if err := writeFileAtomically(store.path, data); err != nil {
			return err
		}
	}
	store.settings = &settings
	if password != "" && !clearPassword {
		if store.secrets == nil {
			store.password = password
		} else if err := store.secrets.Set(mailPasswordKey, password); err != nil {
			store.logger.Warn("the mail server password could not be kept in the password store", "error", err)
			return errors.New("the password could not be kept in this computer's password store")
		}
	}
	return nil
}

func (store *mailStore) forgetPasswordLocked() error {
	store.password = ""
	if store.secrets != nil {
		if err := store.secrets.Delete(mailPasswordKey); err != nil && !errors.Is(err, errSecretNotFound) {
			store.logger.Warn("the mail server password could not be removed from the password store", "error", err)
			return err
		}
	}
	return nil
}

// sameAccount says whether a password kept for one server's settings belongs
// with others: the same server and user name.
func sameAccount(one, two mailSettings) bool {
	return strings.EqualFold(one.Host, two.Host) && one.Username == two.Username
}

// remove forgets the mail server and its password.
func (store *mailStore) remove() error {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.settings = nil
	_ = store.forgetPasswordLocked()
	if store.path != "" {
		if err := os.Remove(store.path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}

// errNoMailServer is the reason a file is not emailed when no server is set.
var errNoMailServer = errors.New("no mail server is set up: File › Scheduled exports › Email settings")

// deliver sends one message to `to`.
func (store *mailStore) deliver(ctx context.Context, to []string, message mailMessage) error {
	store.mu.Lock()
	if store.settings == nil {
		store.mu.Unlock()
		return errNoMailServer
	}
	settings, password := *store.settings, ""
	var err error
	if store.operator != nil {
		password, err = store.operator.operatorPassword()
	} else {
		password = store.passwordLocked()
	}
	store.mu.Unlock()
	if err != nil {
		return err
	}
	return store.deliverWith(ctx, settings, password, to, message)
}

// tryDeliver sends one message with settings as typed, not saved: the
// Email settings form's Send test email, before Save. An empty password
// uses the one kept, but only for the same server and user name, so a
// saved password is never sent to a server typed in its place.
func (store *mailStore) tryDeliver(ctx context.Context, settings mailSettings, password string, clearPassword bool, to []string, message mailMessage) error {
	if err := validateMailSettings(&settings); err != nil {
		return err
	}
	if password == "" && !clearPassword {
		store.mu.Lock()
		if saved := store.settings; saved != nil && sameAccount(*saved, settings) {
			password = store.passwordLocked()
		}
		store.mu.Unlock()
	}
	return store.deliverWith(ctx, settings, password, to, message)
}

func (store *mailStore) deliverWith(ctx context.Context, settings mailSettings, password string, to []string, message mailMessage) error {
	// Checked again as they are sent: a hand-edited schedules file may hold
	// an entry the API would have refused.
	to, err := cleanRecipients(to)
	if err != nil {
		return err
	}
	if len(to) == 0 {
		return errors.New("no one to email")
	}
	if err := store.allows(to); err != nil {
		return err
	}
	body, err := message.build(settings.From, to, time.Now())
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, mailSendTimeout)
	defer cancel()
	return store.send(ctx, settings, password, bareAddresses(to), body)
}

func validateMailSettings(settings *mailSettings) error {
	settings.Host = strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(settings.Host), "["), "]")
	settings.Username = strings.TrimSpace(settings.Username)
	// An IPv6 address such as ::1 has colons; a host name never does.
	ipLiteral := net.ParseIP(settings.Host) != nil
	if settings.Host == "" || len(settings.Host) > 253 || strings.ContainsAny(settings.Host, " /\\@\r\n") || (!ipLiteral && strings.Contains(settings.Host, ":")) {
		return errors.New("give the mail server's name, such as smtp.example.com")
	}
	if settings.Port == 0 {
		settings.Port = map[string]int{"tls": 465, "none": 25}[settings.Security]
		if settings.Port == 0 {
			settings.Port = 587
		}
	}
	if settings.Port < 1 || settings.Port > 65535 {
		return errors.New("the port is a number from 1 to 65535, usually 587")
	}
	switch settings.Security {
	case "starttls", "tls":
	case "none":
		// Without encryption the password and the files would cross the
		// network in the open: only a server on this computer may.
		if !loopbackHost(settings.Host) {
			return errors.New("a mail server on another computer must use encryption (STARTTLS or TLS)")
		}
	default:
		return errors.New("choose STARTTLS, TLS or none")
	}
	from, err := cleanAddress(settings.From)
	if err != nil {
		return errors.New("give the address the files are sent from, such as reports@example.com")
	}
	settings.From = from
	if strings.ContainsAny(settings.Username, "\r\n") {
		return errors.New("the user name cannot hold a line break")
	}
	if len(settings.Username) > 254 {
		return errors.New("the user name is too long")
	}
	return nil
}

func loopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// namedAddress is a checked address with the display name it was typed with,
// when that name is plain words (letters, digits, spaces, . ' -), as
// "Jo Smith <jo@example.com>"; otherwise the address alone.
func namedAddress(text, address string) string {
	parsed, err := mail.ParseAddress(strings.TrimSpace(text))
	if err != nil {
		return address
	}
	name := strings.Join(strings.Fields(parsed.Name), " ")
	if name == "" || len(name) > 64 {
		return address
	}
	for _, r := range name {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && !strings.ContainsRune(" .'-", r) {
			return address
		}
	}
	return name + " <" + address + ">"
}

// bareAddresses is each checked recipient's address alone, for the
// envelope; an entry that is not an address is left out.
func bareAddresses(to []string) []string {
	out := make([]string, 0, len(to))
	for _, entry := range to {
		if parsed, err := mail.ParseAddress(entry); err == nil {
			out = append(out, parsed.Address)
		}
	}
	return out
}

// headerAddresses is the To line's value: each checked recipient with its
// name, encoded as a header needs, one to a folded line so a long list stays
// within the 998 characters a header line may have.
func headerAddresses(to []string) string {
	out := make([]string, 0, len(to))
	for _, entry := range to {
		if parsed, err := mail.ParseAddress(entry); err == nil {
			out = append(out, parsed.String())
		}
	}
	return strings.Join(out, ",\r\n ")
}

// cleanAddress is one email address, without a display name, or an error.
func cleanAddress(text string) (string, error) {
	text = strings.TrimSpace(text)
	if text == "" || len(text) > 254 || strings.ContainsAny(text, "\r\n") {
		return "", errors.New("not an email address")
	}
	address, err := mail.ParseAddress(text)
	if err != nil || !plainAddress(address.Address) {
		return "", errors.New("not an email address")
	}
	return address.Address, nil
}

// plainAddress says an address can be written as it is into the mail
// envelope and headers: a dot-atom local part and a host name, in ASCII.
// The parser accepts a quoted local part ("a b"@x) and hands it back without
// its quotes, which would let spaces, angle brackets and envelope parameters
// through; such addresses are refused instead.
func plainAddress(address string) bool {
	at := strings.LastIndexByte(address, '@')
	if at <= 0 || at == len(address)-1 || len(address) > 254 {
		return false
	}
	local, domain := address[:at], address[at+1:]
	if len(local) > 64 || !dotAtom(local, "!#$%&'*+/=?^_`{|}~-") {
		return false
	}
	labels := strings.Split(domain, ".")
	for _, label := range labels {
		if label == "" || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' || !dotAtom(label, "-") {
			return false
		}
	}
	return true
}

// dotAtom says text is letters, digits and the given symbols, in dot-separated
// parts that are not empty.
func dotAtom(text, symbols string) bool {
	for _, part := range strings.Split(text, ".") {
		if part == "" {
			return false
		}
		for _, r := range part {
			if !(r < 0x80 && (r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune(symbols, r))) {
				return false
			}
		}
	}
	return true
}

// cleanRecipients checks a schedule's recipients: addresses, at most
// maximumMailRecipients, each once. A recipient keeps a plain display name
// ("Jo Smith <jo@example.com>") for the message's To line.
func cleanRecipients(list []string) ([]string, error) {
	var out []string
	seen := map[string]bool{}
	for _, text := range list {
		if strings.TrimSpace(text) == "" {
			continue
		}
		address, err := cleanAddress(text)
		if err != nil {
			return nil, fmt.Errorf("%q is not an email address", truncateRunes(strings.TrimSpace(text), 60))
		}
		if key := strings.ToLower(address); !seen[key] {
			seen[key] = true
			out = append(out, namedAddress(text, address))
		}
	}
	if len(out) > maximumMailRecipients {
		return nil, fmt.Errorf("a schedule can email at most %d people", maximumMailRecipients)
	}
	return out, nil
}

// mailMessage is a plain-text message with at most one file, and its record, attached. With
// Charts it is also written as a page, the same text with each chart's
// picture in it after its first ChartsAfter paragraphs; the plain text stays
// for a reader that shows no pages.
type mailMessage struct {
	Subject     string
	Text        string
	Charts      []mailChartImage
	ChartsAfter int
	// Tables are paragraphs of Text that the page shows as tables.
	Tables   []mailTable
	FileName string
	File     []byte
	// RecordName and Record are the file's record, when it cannot hold its own.
	RecordName string
	Record     []byte
}

// mailChartImage is a chart's picture, as a PNG, and its title. Note says
// which of its periods are partial, for a reader who cannot see it.
type mailChartImage struct {
	Title string
	Note  string
	PNG   []byte
}

// mailTable is a block of a message's numbers as a table. Text is the
// paragraph of the message it stands for, which stays in the plain text. Head,
// when given, heads the columns; the first column names each row. Groups, when
// given, are a row of headings over Head from its second column on (a week
// over its values). Looks are cells' conditional formatting, by row and column.
type mailTable struct {
	Text   string
	Title  string
	Groups []mailHeadGroup
	Head   []string
	Rows   [][]string
	Looks  map[[2]int]mailCellLook
	Notes  []string
	// Grid is a report sheet's cells, laid out as typed: no row is named by
	// its first cell, and Right are the cells set to the right, numbers.
	Grid  bool
	Right map[[2]int]bool
	Bold  map[[2]int]bool
}

// mailHeadGroup is a heading over the next Span columns.
type mailHeadGroup struct {
	Name string
	Span int
}

// mailCellLook is a cell's look; one of a partial month is in italics.
type mailCellLook struct {
	model.CellLook
	partial bool
}

// maximumMailTableRows bounds a table of a message; the file has every row.
const maximumMailTableRows = 50

// A table of more than a few columns is set smaller, and its headings break
// at their spaces.
const (
	compactMailColumns = 5
	mailCharacter      = 6.4
	mailCellPadding    = 12
)

// wide is about how many pixels wide the table is at the smaller size.
func (table mailTable) wide() int {
	total := 0
	for column := range table.Head {
		most := 0
		for _, word := range strings.Fields(table.Head[column]) {
			most = max(most, utf8.RuneCountInString(word))
		}
		for row, cells := range table.Rows {
			if column >= len(cells) {
				continue
			}
			characters := utf8.RuneCountInString(cells[column])
			if table.Looks[[2]int{row, column}].Icon.Glyph != "" {
				characters += 2
			}
			if column == 0 {
				characters = min(characters, 24)
			}
			most = max(most, characters)
		}
		total += int(float64(most)*mailCharacter) + mailCellPadding
	}
	return total
}

// page is the table as HTML, every text in it escaped.
func (table mailTable) page() string {
	if table.Grid {
		return table.gridPage()
	}
	compact := len(table.Head) > compactMailColumns
	size, padding := 14, "4px 12px 4px 0"
	coloured := slices.ContainsFunc(slices.Collect(maps.Values(table.Looks)), func(look mailCellLook) bool { return look.Fill != "" })
	if coloured {
		padding = "4px 8px"
	}
	if compact {
		size, padding = 12, "3px 6px"
	}
	cell := "padding:" + padding + ";border-bottom:1px solid #e3e7ee;vertical-align:top;"
	var out strings.Builder
	fmt.Fprintf(&out, "<p style=\"margin:0 0 4px\"><strong>%s</strong></p>\n<table style=\"border-collapse:collapse;margin:0 0 14px;font-size:%dpx\">\n", html.EscapeString(table.Title), size)
	align := func(column int) string {
		if column == 0 {
			return cell + "text-align:left"
		}
		return cell + "text-align:right"
	}
	const heading = ";color:#5b6780;font-weight:600"
	if len(table.Groups) > 0 {
		// The columns' heading (a week) once, over its values.
		fmt.Fprintf(&out, "<tr><th scope=\"col\" rowspan=\"2\" style=\"%s;vertical-align:bottom%s\">%s</th>", align(0), heading, html.EscapeString(table.Head[0]))
		for _, group := range table.Groups {
			fmt.Fprintf(&out, "<th scope=\"colgroup\" colspan=\"%d\" style=\"%stext-align:center;border-left:1px solid #e3e7ee%s\">%s</th>", group.Span, cell, heading, html.EscapeString(group.Name))
		}
		out.WriteString("</tr>\n")
	}
	if len(table.Head) > 0 {
		out.WriteString("<tr>")
		for column, name := range table.Head {
			if column == 0 && len(table.Groups) > 0 {
				continue
			}
			fmt.Fprintf(&out, "<th scope=\"col\" style=\"%s;vertical-align:bottom%s\">%s</th>", align(column), heading, html.EscapeString(name))
		}
		out.WriteString("</tr>\n")
	}
	rows, notes := table.Rows, table.Notes
	if len(rows) > maximumMailTableRows {
		rows, notes = rows[:maximumMailTableRows], append([]string{"and more, in the file"}, notes...)
	}
	for at, row := range rows {
		out.WriteString("<tr>")
		for column, value := range row {
			// The first cell names its row, and is read out with each value of it.
			if column == 0 {
				fmt.Fprintf(&out, "<th scope=\"row\" style=\"%s;font-weight:400\">%s</th>", align(column), html.EscapeString(value))
				continue
			}
			look, icon := table.Looks[[2]int{at, column}], ""
			style := align(column) + ";white-space:nowrap"
			if look.Fill != "" {
				style += ";background-color:#" + look.Fill
			}
			if look.Fill != "" || look.Text != "" {
				style += ";color:#" + readableText(look.Text, look.Fill)
			}
			if look.partial {
				style += ";font-style:italic"
			}
			if look.Icon.Glyph != "" {
				icon = fmt.Sprintf("<span role=\"img\" aria-label=\"%s\" style=\"color:#%s;font-style:normal\">%s</span> ", html.EscapeString(look.Icon.Name), readableText(look.Icon.Colour, look.Fill), html.EscapeString(look.Icon.Glyph))
			}
			fmt.Fprintf(&out, "<td style=\"%s\">%s%s</td>", style, icon, html.EscapeString(value))
		}
		out.WriteString("</tr>\n")
	}
	out.WriteString("</table>\n")
	for _, note := range notes {
		fmt.Fprintf(&out, "<p style=\"margin:0 0 14px\">%s</p>\n", html.EscapeString(note))
	}
	return out.String()
}

// gridPage is a report sheet's cells as HTML, every text in it escaped.
func (table mailTable) gridPage() string {
	var out strings.Builder
	fmt.Fprintf(&out, "<p style=\"margin:0 0 4px\"><strong>%s</strong></p>\n<table style=\"border-collapse:collapse;margin:0 0 14px;font-size:14px\">\n", html.EscapeString(table.Title))
	for at, row := range table.Rows {
		out.WriteString("<tr>")
		for column, value := range row {
			style := "padding:3px 12px 3px 0;vertical-align:top;text-align:left"
			if table.Right[[2]int{at, column}] {
				style = "padding:3px 12px 3px 0;vertical-align:top;text-align:right;white-space:nowrap"
			}
			if table.Bold[[2]int{at, column}] {
				style += ";font-weight:600"
			}
			fmt.Fprintf(&out, "<td style=\"%s\">%s</td>", style, html.EscapeString(value))
		}
		out.WriteString("</tr>\n")
	}
	out.WriteString("</table>\n")
	for _, note := range table.Notes {
		fmt.Fprintf(&out, "<p style=\"margin:0 0 14px\">%s</p>\n", html.EscapeString(note))
	}
	return out.String()
}

// writeQuotedPrintable writes text as a quoted-printable part's body.
func writeQuotedPrintable(out *bytes.Buffer, text string) error {
	writer := quotedprintable.NewWriter(out)
	if _, err := writer.Write([]byte(strings.ReplaceAll(text, "\n", "\r\n"))); err != nil {
		return err
	}
	if err := writer.Close(); err != nil {
		return err
	}
	out.WriteString("\r\n")
	return nil
}

// writeBase64 writes data in base64, in lines of 76 characters.
func writeBase64(out *bytes.Buffer, data []byte) {
	encoded := base64.StdEncoding.EncodeToString(data)
	for len(encoded) > 76 {
		out.WriteString(encoded[:76] + "\r\n")
		encoded = encoded[76:]
	}
	out.WriteString(encoded + "\r\n")
}

// chartPage is the message's text as a simple page, every character of it
// escaped, with each chart's picture (by its Content-ID) after the first
// `after` paragraphs, and each paragraph that has a table as that table. It
// loads nothing from elsewhere.
func chartPage(text string, after int, charts []mailChartImage, ids []string, tables []mailTable) string {
	var page strings.Builder
	page.WriteString("<!DOCTYPE html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"></head>\n<body style=\"font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.45;color:#1f2a44\">\n")
	pictures := func() {
		for index, chart := range charts {
			fmt.Fprintf(&page, "<p style=\"margin:0 0 14px\"><img src=\"cid:%s\" alt=\"%s\" width=\"640\" style=\"display:block;width:100%%;max-width:640px;height:auto;border:1px solid #e3e7ee\"></p>\n", html.EscapeString(ids[index]), html.EscapeString(strings.TrimSuffix("Chart: "+chart.Title+". "+chart.Note, ". ")))
		}
	}
	paragraphs := 0
	for _, block := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n\n") {
		block = strings.Trim(block, "\n")
		if block == "" {
			continue
		}
		if paragraphs == after {
			pictures()
		}
		paragraphs++
		if at := slices.IndexFunc(tables, func(table mailTable) bool { return table.Text == block }); at >= 0 && len(tables[at].Rows) > 0 {
			page.WriteString(tables[at].page())
			continue
		}
		lines := strings.Split(block, "\n")
		for at, line := range lines {
			// Indented lines (a headline's values) keep their indent.
			trimmed := strings.TrimLeft(line, " ")
			lines[at] = strings.Repeat("&nbsp;", len(line)-len(trimmed)) + html.EscapeString(trimmed)
		}
		page.WriteString("<p style=\"margin:0 0 12px\">" + strings.Join(lines, "<br>\n") + "</p>\n")
	}
	if paragraphs <= after {
		pictures()
	}
	page.WriteString("</body></html>\n")
	return page.String()
}

// build writes the message as MIME: headers, the text (and its page with
// the charts), and the file.
func (message mailMessage) build(from string, to []string, at time.Time) ([]byte, error) {
	var out bytes.Buffer
	boundary, err := randomToken(12)
	if err != nil {
		return nil, err
	}
	id, err := randomToken(16)
	if err != nil {
		return nil, err
	}
	domain := from[strings.LastIndex(from, "@")+1:]
	header := func(name, value string) {
		out.WriteString(name + ": " + strings.NewReplacer("\r", " ", "\n", " ").Replace(value) + "\r\n")
	}
	header("From", from)
	// Folded by headerAddresses, whose parts hold no line breaks of their own.
	out.WriteString("To: " + headerAddresses(to) + "\r\n")
	header("Subject", mime.QEncoding.Encode("utf-8", message.Subject))
	header("Date", at.Format(time.RFC1123Z))
	header("Message-ID", "<"+id+"@"+domain+">")
	header("MIME-Version", "1.0")
	header("Content-Type", `multipart/mixed; boundary="`+boundary+`"`)
	out.WriteString("\r\n--" + boundary + "\r\n")
	const plainHeader = "Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n"
	if len(message.Charts) == 0 && len(message.Tables) == 0 {
		out.WriteString(plainHeader)
		if err := writeQuotedPrintable(&out, message.Text); err != nil {
			return nil, err
		}
	} else {
		// The text, or the same text as a page with the charts in it.
		// Boundaries of their own: none may begin another's.
		alternative, err := randomToken(12)
		if err != nil {
			return nil, err
		}
		related, err := randomToken(12)
		if err != nil {
			return nil, err
		}
		ids := make([]string, len(message.Charts))
		for index := range message.Charts {
			ids[index] = fmt.Sprintf("chart%d.%s@%s", index+1, id, domain)
		}
		out.WriteString(`Content-Type: multipart/alternative; boundary="` + alternative + "\"\r\n\r\n--" + alternative + "\r\n" + plainHeader)
		if err := writeQuotedPrintable(&out, message.Text); err != nil {
			return nil, err
		}
		out.WriteString("--" + alternative + "\r\n")
		out.WriteString(`Content-Type: multipart/related; type="text/html"; boundary="` + related + "\"\r\n\r\n--" + related + "\r\n")
		out.WriteString("Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n")
		if err := writeQuotedPrintable(&out, chartPage(message.Text, message.ChartsAfter, message.Charts, ids, message.Tables)); err != nil {
			return nil, err
		}
		for index, chart := range message.Charts {
			out.WriteString("--" + related + "\r\n")
			out.WriteString("Content-Type: image/png\r\nContent-Transfer-Encoding: base64\r\n")
			out.WriteString("Content-ID: <" + ids[index] + ">\r\n")
			out.WriteString("Content-Disposition: " + mime.FormatMediaType("inline", map[string]string{"filename": fmt.Sprintf("chart-%d.png", index+1)}) + "\r\n\r\n")
			writeBase64(&out, chart.PNG)
		}
		out.WriteString("--" + related + "--\r\n--" + alternative + "--\r\n")
	}
	for _, attached := range []struct {
		name string
		data []byte
	}{{message.FileName, message.File}, {message.RecordName, message.Record}} {
		if attached.name == "" || attached.data == nil {
			continue
		}
		name := strings.Map(func(r rune) rune {
			if r < 0x20 || r == '"' || r == '\\' {
				return '_'
			}
			return r
		}, attached.name)
		out.WriteString("--" + boundary + "\r\n")
		out.WriteString("Content-Type: " + attachmentType(name) + "\r\n")
		out.WriteString("Content-Transfer-Encoding: base64\r\n")
		out.WriteString("Content-Disposition: " + mime.FormatMediaType("attachment", map[string]string{"filename": name}) + "\r\n\r\n")
		writeBase64(&out, attached.data)
	}
	out.WriteString("--" + boundary + "--\r\n")
	return out.Bytes(), nil
}

func attachmentType(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".xlsx":
		return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	case ".csv":
		return "text/csv"
	case ".tsv":
		return "text/tab-separated-values"
	case ".jsonl":
		return "application/jsonl"
	case ".txt":
		return "text/plain; charset=utf-8"
	default:
		return "application/octet-stream"
	}
}

func randomToken(size int) (string, error) {
	data := make([]byte, size)
	if _, err := rand.Read(data); err != nil {
		return "", err
	}
	return hex.EncodeToString(data), nil
}

// sendMail hands a message to the mail server: over TLS from the start, or
// upgraded with STARTTLS, which must be offered; signing in only over
// encryption (or to a server on this computer). What went wrong is a
// mailFailure, which says it in plain words.
func sendMail(ctx context.Context, settings mailSettings, password string, to []string, message []byte) error {
	address := net.JoinHostPort(settings.Host, strconv.Itoa(settings.Port))
	dialer := &net.Dialer{Timeout: mailDialTimeout}
	security := &tls.Config{ServerName: settings.Host, MinVersion: tls.VersionTLS12}
	conn, err := dialer.DialContext(ctx, "tcp", address)
	if err != nil {
		return settings.unreachable(err)
	}
	// The connection closes if the run is cancelled.
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	// A server that expects another kind of security says nothing at all: it
	// is given less time to begin than to take the message.
	_ = conn.SetDeadline(time.Now().Add(mailGreetingTimeout))
	if settings.Security == "tls" {
		// Reached, so a failure now is the encryption, not the network.
		encrypted := tls.Client(conn, security)
		if err := encrypted.HandshakeContext(ctx); err != nil {
			conn.Close()
			return settings.notEncrypted(err)
		}
		conn = encrypted
	}
	client, err := smtp.NewClient(conn, settings.Host)
	if err != nil {
		conn.Close()
		return settings.noGreeting(err)
	}
	defer client.Close()
	deadline, ok := ctx.Deadline()
	if !ok {
		deadline = time.Now().Add(mailSendTimeout)
	}
	_ = conn.SetDeadline(deadline)
	if err := client.Hello("localhost"); err != nil {
		return settings.refused("the connection", "Ask your IT team whether it takes mail from this computer", err)
	}
	if settings.Security == "starttls" {
		if offered, _ := client.Extension("STARTTLS"); !offered {
			return &mailFailure{settings.where() + " does not offer STARTTLS", "Under Security choose TLS, usually port 465, or try another port", nil}
		}
		if err := client.StartTLS(security); err != nil {
			return settings.notEncrypted(err)
		}
	}
	if settings.Username != "" {
		if err := client.Auth(smtp.PlainAuth("", settings.Username, password, settings.Host)); err != nil {
			return settings.notSignedIn(password, err)
		}
	}
	if err := client.Mail(settings.From); err != nil {
		return settings.refused("the sender "+settings.From, "Check Send from: many servers take only the address of the account that signs in", err)
	}
	for _, recipient := range to {
		if err := client.Rcpt(recipient); err != nil {
			return settings.refused("the recipient "+recipient, "Check the address. Some servers send outside the company only after a sign-in, or not at all", err)
		}
	}
	const messageFix = "It may be too large, or of a kind the server blocks: ask your IT team"
	writer, err := client.Data()
	if err != nil {
		return settings.refused("the message", messageFix, err)
	}
	if _, err := writer.Write(message); err != nil {
		writer.Close()
		return settings.lost(err)
	}
	if err := writer.Close(); err != nil {
		return settings.refused("the message", messageFix, err)
	}
	// The server has the message: how it says goodbye changes nothing.
	_ = client.Quit()
	return nil
}

// mailProblem is the reason, for the page and the run log, that a message was
// not sent and what to check; the detail goes to the server log.
func mailProblem(err error) string {
	if errors.Is(err, errNoMailServer) {
		return err.Error()
	}
	var failure *mailFailure
	if errors.As(err, &failure) {
		return failure.plain()
	}
	text := err.Error()
	if index := strings.Index(text, ": "); index > 0 {
		text = text[:index]
	}
	if utf8.RuneCountInString(text) > 160 {
		text = truncateRunes(text, 160)
	}
	return text
}

// notEmailed is what a schedule's last run says when its message was not
// sent: the same words as a failed test, and where the settings are.
func notEmailed(err error) string {
	text := "Not emailed: " + mailProblem(err)
	var failure *mailFailure
	if errors.As(err, &failure) {
		text += ". The settings are in File › Scheduled exports › Email settings"
	}
	return text
}

// writeFileAtomically replaces path with data, readable by this user only,
// through a temporary file so a crash never leaves half a file.
func writeFileAtomically(path string, data []byte) error {
	temp := path + ".tmp"
	if err := os.WriteFile(temp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(temp, path)
}
